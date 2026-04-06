from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class MemoryType(str, Enum):
    FACT = "fact"
    PREFERENCE = "preference"
    EXPERIENCE = "experience"
    FAILURE = "failure"


class ActionType(str, Enum):
    KEEP = "keep"
    COMPRESS = "compress"
    MERGE = "merge"
    FORGET = "forget"


@dataclass(slots=True)
class MemoryMetadata:
    task_id: str | None = None
    call_count: int = 0
    last_active: datetime = field(default_factory=utc_now)
    conflict_flag: bool = False
    token_cost: int = 0


@dataclass(slots=True)
class MemoryRecord:
    memory_id: str
    content: str
    memory_type: MemoryType
    metadata: MemoryMetadata
    score: float = 0.0
    core_flag: bool = False


@dataclass(slots=True)
class RecallHit:
    memory_id: str
    similarity: float


@dataclass(slots=True)
class GovernanceAction:
    action_id: int | None
    action: ActionType
    memory_ids: list[str]
    reason: str
    status: str = "pending"
