from __future__ import annotations

import unittest

from memory_alchemist.config import AlchemistConfig
from memory_alchemist.models import MemoryType
from memory_alchemist.plugin import MemoryAlchemistPlugin


class PluginFlowTest(unittest.TestCase):
    def test_recall_settle_and_forget(self) -> None:
        plugin = MemoryAlchemistPlugin(
            db_path=":memory:",
            config=AlchemistConfig(forget_score_threshold=0.0, decay_lambda=0.0, alpha=1.0),
        )

        memory = plugin.ingest_memory(
            content="Weekly report template includes KPI, blockers, and next actions.",
            memory_type=MemoryType.EXPERIENCE,
            task_id="seed",
            score=0.0,
            memory_id="r-1",
        )
        recalled = plugin.recall(task_id="task-1", query="weekly report with KPI", top_k=1)
        self.assertEqual(len(recalled), 1)
        self.assertEqual(recalled[0].memory_id, memory.memory_id)

        signal, updates = plugin.settle_task(
            task_id="task-1",
            transcript="Great, this works perfectly.",
        )
        self.assertEqual(signal, 1)
        self.assertIn("r-1", updates)
        self.assertGreater(plugin.store.get_memory("r-1").score, 0)

        plugin.store.update_memory_score("r-1", -2.0, plugin.store.get_memory("r-1").metadata.last_active)
        plugin.dispatcher.dispatch()
        plugin.janitor.run_once()
        self.assertIsNone(plugin.store.get_memory("r-1"))


if __name__ == "__main__":
    unittest.main()
