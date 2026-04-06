from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from memory_alchemist.config import AlchemistConfig
from memory_alchemist.models import MemoryMetadata, MemoryRecord, MemoryType, RecallHit
from memory_alchemist.scoring import CreditAssigner
from memory_alchemist.storage import SQLiteMetaStore


class CreditAssignerTest(unittest.TestCase):
    def test_credit_assignment_uses_similarity_and_decay(self) -> None:
        store = SQLiteMetaStore(":memory:")
        config = AlchemistConfig(alpha=1.0, decay_lambda=0.1)
        scorer = CreditAssigner(store, config)

        old_time = datetime.now(timezone.utc) - timedelta(hours=2)
        memory = MemoryRecord(
            memory_id="m-1",
            content="Weekly report should start with KPI summary.",
            memory_type=MemoryType.EXPERIENCE,
            metadata=MemoryMetadata(
                task_id="seed",
                call_count=0,
                last_active=old_time,
                conflict_flag=False,
                token_cost=8,
            ),
            score=0.0,
        )
        store.upsert_memory(memory)
        store.record_recall("task-1", [RecallHit(memory_id="m-1", similarity=0.8)])

        settled_at = old_time + timedelta(hours=2)
        updates = scorer.assign(task_id="task-1", signal=1, settled_at=settled_at)

        self.assertIn("m-1", updates)
        self.assertAlmostEqual(updates["m-1"], 0.6, places=3)


if __name__ == "__main__":
    unittest.main()
