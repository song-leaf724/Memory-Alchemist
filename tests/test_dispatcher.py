from __future__ import annotations

import unittest
from datetime import datetime, timezone

from memory_alchemist.config import AlchemistConfig
from memory_alchemist.dispatcher import ActionDispatcher
from memory_alchemist.models import MemoryMetadata, MemoryRecord, MemoryType
from memory_alchemist.storage import SQLiteMetaStore


class DispatcherTest(unittest.TestCase):
    def test_dispatches_forget_compress_keep(self) -> None:
        store = SQLiteMetaStore(":memory:")
        config = AlchemistConfig(
            forget_score_threshold=0.0,
            core_score_threshold=5.0,
            core_min_calls=2,
            compress_score_threshold=3.0,
            compress_cost_threshold=20,
            merge_similarity_threshold=0.99,
        )
        dispatcher = ActionDispatcher(store, config)
        now = datetime.now(timezone.utc)

        store.upsert_memory(
            MemoryRecord(
                memory_id="forget-1",
                content="old wrong guidance",
                memory_type=MemoryType.FAILURE,
                metadata=MemoryMetadata(last_active=now, token_cost=3),
                score=-1.0,
            )
        )
        store.upsert_memory(
            MemoryRecord(
                memory_id="compress-1",
                content=" ".join(["long"] * 40),
                memory_type=MemoryType.EXPERIENCE,
                metadata=MemoryMetadata(last_active=now, token_cost=40),
                score=4.0,
            )
        )
        store.upsert_memory(
            MemoryRecord(
                memory_id="keep-1",
                content="high value stable memory",
                memory_type=MemoryType.FACT,
                metadata=MemoryMetadata(last_active=now, call_count=3, token_cost=5),
                score=6.0,
            )
        )

        dispatcher.dispatch()
        actions = store.list_actions(status="pending")
        action_map = {(action.action.value, tuple(action.memory_ids)) for action in actions}

        self.assertIn(("forget", ("forget-1",)), action_map)
        self.assertIn(("compress", ("compress-1",)), action_map)
        self.assertIn(("keep", ("keep-1",)), action_map)
        self.assertTrue(store.get_memory("keep-1").core_flag)


if __name__ == "__main__":
    unittest.main()
