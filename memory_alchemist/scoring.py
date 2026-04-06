from __future__ import annotations

from datetime import datetime, timezone

from .config import AlchemistConfig
from .storage import SQLiteMetaStore


class CreditAssigner:
    def __init__(self, store: SQLiteMetaStore, config: AlchemistConfig) -> None:
        self.store = store
        self.config = config

    def assign(self, task_id: str, signal: int, settled_at: datetime | None = None) -> dict[str, float]:
        if signal not in {-1, 0, 1}:
            raise ValueError("signal must be one of {-1, 0, 1}")

        now = settled_at or datetime.now(timezone.utc)
        hits = self.store.get_task_recalls(task_id)
        updates: dict[str, float] = {}

        for hit in hits:
            memory = self.store.get_memory(hit.memory_id)
            if memory is None:
                continue

            delta_hours = max((now - memory.metadata.last_active).total_seconds(), 0.0) / 3600.0
            reward = self.config.alpha * (signal * hit.similarity)
            decay = self.config.decay_lambda * delta_hours
            new_score = memory.score + reward - decay

            self.store.update_memory_score(memory.memory_id, new_score, now)
            updates[memory.memory_id] = new_score

        return updates
