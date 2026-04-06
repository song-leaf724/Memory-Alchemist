from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone

from .config import AlchemistConfig
from .dispatcher import ActionDispatcher
from .evaluator import OutcomeEvaluator, RuleBasedOutcomeEvaluator
from .models import MemoryMetadata, MemoryRecord, MemoryType, RecallHit
from .scoring import CreditAssigner
from .storage import InMemoryVectorEngine, SQLiteMetaStore, VectorEngine, estimate_token_cost
from .workers import HeuristicSynthesisClient, Janitor, SynthesisClient, SynthesisWorker


class MemoryAlchemistPlugin:
    def __init__(
        self,
        db_path: str,
        config: AlchemistConfig | None = None,
        vector_engine: VectorEngine | None = None,
        outcome_evaluator: OutcomeEvaluator | None = None,
        synthesis_client: SynthesisClient | None = None,
    ) -> None:
        self.config = config or AlchemistConfig()
        self.store = SQLiteMetaStore(db_path=db_path)
        self.vector_engine = vector_engine or InMemoryVectorEngine()
        self.outcome_evaluator = outcome_evaluator or RuleBasedOutcomeEvaluator()
        self.synthesis_client = synthesis_client or HeuristicSynthesisClient()

        self.credit_assigner = CreditAssigner(self.store, self.config)
        self.dispatcher = ActionDispatcher(self.store, self.config)
        self.synthesis_worker = SynthesisWorker(self.store, self.vector_engine, self.synthesis_client, self.config)
        self.janitor = Janitor(self.store, self.vector_engine)

        self._running = False
        self._tasks: list[asyncio.Task[None]] = []

    async def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._tasks = [
            asyncio.create_task(self._dispatch_loop(), name="memory-alchemist-dispatch"),
            asyncio.create_task(self._synthesis_loop(), name="memory-alchemist-synthesis"),
            asyncio.create_task(self._janitor_loop(), name="memory-alchemist-janitor"),
        ]

    async def stop(self) -> None:
        if not self._running:
            return
        self._running = False
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks.clear()

    def ingest_memory(
        self,
        content: str,
        memory_type: MemoryType,
        task_id: str | None = None,
        score: float = 0.0,
        memory_id: str | None = None,
    ) -> MemoryRecord:
        now = datetime.now(timezone.utc)
        record = MemoryRecord(
            memory_id=memory_id or str(uuid.uuid4()),
            content=content,
            memory_type=memory_type,
            metadata=MemoryMetadata(
                task_id=task_id,
                call_count=0,
                last_active=now,
                conflict_flag=False,
                token_cost=estimate_token_cost(content),
            ),
            score=score,
            core_flag=False,
        )
        self.store.upsert_memory(record)
        self.vector_engine.upsert(record.memory_id, record.content)
        return record

    def recall(self, task_id: str, query: str, top_k: int = 5) -> list[MemoryRecord]:
        pool_size = max(top_k * self.config.recall_pool_multiplier, top_k)
        candidate_hits = self.vector_engine.search(query, top_k=pool_size)

        scored: list[tuple[float, RecallHit, MemoryRecord]] = []
        for hit in candidate_hits:
            memory = self.store.get_memory(hit.memory_id)
            if memory is None:
                continue
            rank_score = (
                self.config.similarity_weight * hit.similarity
                + self.config.importance_weight * self.store.normalize_score(memory.score)
            )
            scored.append((rank_score, hit, memory))

        scored.sort(key=lambda x: x[0], reverse=True)
        selected = scored[:top_k]
        self.store.record_recall(task_id, [item[1] for item in selected])
        return [item[2] for item in selected]

    def settle_task(self, task_id: str, transcript: str, explicit_signal: int | None = None) -> tuple[int, dict[str, float]]:
        signal = self.outcome_evaluator.evaluate(transcript=transcript, explicit_signal=explicit_signal)
        score_updates = self.credit_assigner.assign(task_id=task_id, signal=signal)

        self.dispatcher.dispatch()
        self.synthesis_worker.run_once()
        self.janitor.run_once()
        return signal, score_updates

    def mark_conflict(self, memory_id: str, conflict_flag: bool = True) -> None:
        self.store.mark_conflict(memory_id, conflict_flag)

    async def _dispatch_loop(self) -> None:
        while self._running:
            self.dispatcher.dispatch()
            await asyncio.sleep(self.config.dispatch_interval_seconds)

    async def _synthesis_loop(self) -> None:
        while self._running:
            self.synthesis_worker.run_once()
            await asyncio.sleep(self.config.synthesis_interval_seconds)

    async def _janitor_loop(self) -> None:
        while self._running:
            self.janitor.run_once()
            await asyncio.sleep(self.config.janitor_interval_seconds)
