from __future__ import annotations

from ..plugin import MemoryAlchemistPlugin


class OpenClawMemoryAdapter:
    """
    Replace the methods below with OpenClaw's actual plugin callback signatures.
    This file is the integration shim for your runtime.
    """

    def __init__(self, plugin: MemoryAlchemistPlugin) -> None:
        self.plugin = plugin

    def before_rag(self, task_id: str, query: str, top_k: int = 5) -> list[str]:
        memories = self.plugin.recall(task_id=task_id, query=query, top_k=top_k)
        return [memory.content for memory in memories]

    def after_dialogue(self, task_id: str, transcript: str, explicit_signal: int | None = None) -> tuple[int, dict[str, float]]:
        return self.plugin.settle_task(task_id=task_id, transcript=transcript, explicit_signal=explicit_signal)
