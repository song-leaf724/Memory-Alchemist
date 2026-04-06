from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Protocol

from .config import AlchemistConfig
from .models import ActionType, MemoryMetadata, MemoryRecord, MemoryType
from .storage import SQLiteMetaStore, VectorEngine, estimate_token_cost


class SynthesisClient(Protocol):
    def summarize(self, text: str) -> str:
        ...

    def merge(self, texts: list[str]) -> str:
        ...


class HeuristicSynthesisClient:
    def summarize(self, text: str) -> str:
        words = text.split()
        if len(words) <= 80:
            return text
        return " ".join(words[:80]) + " ..."

    def merge(self, texts: list[str]) -> str:
        snippets = []
        seen = set()
        for text in texts:
            sentence = text.strip().split(".")[0].strip()
            if not sentence:
                continue
            normalized = sentence.lower()
            if normalized in seen:
                continue
            seen.add(normalized)
            snippets.append(sentence)
        if not snippets:
            return "Merged memory."
        return "Merged insight: " + "; ".join(snippets) + "."


class SynthesisWorker:
    def __init__(
        self,
        store: SQLiteMetaStore,
        vector_engine: VectorEngine,
        synth_client: SynthesisClient,
        config: AlchemistConfig,
    ) -> None:
        self.store = store
        self.vector_engine = vector_engine
        self.synth_client = synth_client
        self.config = config

    def run_once(self) -> None:
        self._process_compress()
        self._process_merge()

    def _process_compress(self) -> None:
        actions = self.store.claim_actions(ActionType.COMPRESS, limit=5)
        for action in actions:
            if action.action_id is None:
                continue
            try:
                memory_id = action.memory_ids[0]
                memory = self.store.get_memory(memory_id)
                if memory is None:
                    self.store.complete_action(action.action_id, success=True, reason="memory missing")
                    continue

                compressed = self.synth_client.summarize(memory.content)
                self.store.update_memory_content(memory_id, compressed)
                self.vector_engine.upsert(memory_id, compressed)
                self.store.complete_action(action.action_id, success=True, reason="compressed")
            except Exception as exc:
                self.store.complete_action(action.action_id, success=False, reason=f"compress failed: {exc}")

    def _process_merge(self) -> None:
        actions = self.store.claim_actions(ActionType.MERGE, limit=3)
        for action in actions:
            if action.action_id is None:
                continue
            try:
                records = [self.store.get_memory(memory_id) for memory_id in action.memory_ids]
                records = [record for record in records if record is not None]
                if len(records) < 2:
                    self.store.complete_action(action.action_id, success=True, reason="insufficient memories")
                    continue

                merged_text = self.synth_client.merge([record.content for record in records])
                merged_score = sum(record.score for record in records) / len(records) + self.config.merge_score_bonus

                now = datetime.now(timezone.utc)
                merged_record = MemoryRecord(
                    memory_id=str(uuid.uuid4()),
                    content=merged_text,
                    memory_type=records[0].memory_type,
                    metadata=MemoryMetadata(
                        task_id=records[0].metadata.task_id,
                        call_count=0,
                        last_active=now,
                        conflict_flag=False,
                        token_cost=estimate_token_cost(merged_text),
                    ),
                    score=merged_score,
                    core_flag=False,
                )
                self.store.upsert_memory(merged_record)
                self.vector_engine.upsert(merged_record.memory_id, merged_record.content)

                for record in records:
                    self.store.delete_memory(record.memory_id)
                    self.vector_engine.delete(record.memory_id)

                self.store.complete_action(action.action_id, success=True, reason="merged")
            except Exception as exc:
                self.store.complete_action(action.action_id, success=False, reason=f"merge failed: {exc}")


class Janitor:
    def __init__(self, store: SQLiteMetaStore, vector_engine: VectorEngine) -> None:
        self.store = store
        self.vector_engine = vector_engine

    def run_once(self) -> None:
        actions = self.store.claim_actions(ActionType.FORGET, limit=20)
        for action in actions:
            if action.action_id is None:
                continue
            try:
                for memory_id in action.memory_ids:
                    self.store.delete_memory(memory_id)
                    self.vector_engine.delete(memory_id)
                self.store.complete_action(action.action_id, success=True, reason="deleted")
            except Exception as exc:
                self.store.complete_action(action.action_id, success=False, reason=f"forget failed: {exc}")
