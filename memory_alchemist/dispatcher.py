from __future__ import annotations

from difflib import SequenceMatcher
from itertools import combinations

from .config import AlchemistConfig
from .models import ActionType, MemoryRecord, MemoryType
from .storage import SQLiteMetaStore


class ActionDispatcher:
    def __init__(self, store: SQLiteMetaStore, config: AlchemistConfig) -> None:
        self.store = store
        self.config = config

    def dispatch(self) -> None:
        memories = self.store.list_memories()
        self._dispatch_single_memory_actions(memories)
        self._dispatch_merge_actions(memories)

    def _dispatch_single_memory_actions(self, memories: list[MemoryRecord]) -> None:
        for memory in memories:
            if memory.score < self.config.forget_score_threshold or (
                memory.metadata.conflict_flag and memory.score <= self.config.compress_score_threshold
            ):
                self.store.queue_action(
                    action=ActionType.FORGET,
                    memory_ids=[memory.memory_id],
                    reason=f"score={memory.score:.2f}, conflict={memory.metadata.conflict_flag}",
                )
                continue

            if memory.score >= self.config.core_score_threshold and memory.metadata.call_count >= self.config.core_min_calls:
                self.store.set_core_flag(memory.memory_id, True)
                self.store.queue_action(
                    action=ActionType.KEEP,
                    memory_ids=[memory.memory_id],
                    reason=f"core memory promoted, score={memory.score:.2f}",
                )
            else:
                self.store.set_core_flag(memory.memory_id, False)

            if memory.score >= self.config.compress_score_threshold and memory.metadata.token_cost >= self.config.compress_cost_threshold:
                self.store.queue_action(
                    action=ActionType.COMPRESS,
                    memory_ids=[memory.memory_id],
                    reason=f"high cost memory, tokens={memory.metadata.token_cost}",
                )

    def _dispatch_merge_actions(self, memories: list[MemoryRecord]) -> None:
        candidates = [
            memory
            for memory in memories
            if memory.score >= self.config.merge_min_score and memory.memory_type != MemoryType.FAILURE
        ]
        if len(candidates) < 2:
            return

        queued = 0
        for left, right in combinations(candidates, 2):
            if queued >= self.config.merge_max_pairs_per_scan:
                break

            similarity = SequenceMatcher(None, left.content, right.content).ratio()
            if similarity < self.config.merge_similarity_threshold:
                continue

            self.store.queue_action(
                action=ActionType.MERGE,
                memory_ids=[left.memory_id, right.memory_id],
                reason=f"redundant memories similarity={similarity:.2f}",
            )
            queued += 1
