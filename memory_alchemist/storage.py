from __future__ import annotations

import json
import math
import sqlite3
import threading
from datetime import datetime, timezone
from typing import Protocol

from .models import ActionType, GovernanceAction, MemoryMetadata, MemoryRecord, MemoryType, RecallHit


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def parse_dt(value: str) -> datetime:
    return datetime.fromisoformat(value)


def estimate_token_cost(text: str) -> int:
    return max(1, len(text.split()))


class VectorEngine(Protocol):
    def upsert(self, memory_id: str, content: str) -> None:
        ...

    def delete(self, memory_id: str) -> None:
        ...

    def search(self, query: str, top_k: int) -> list[RecallHit]:
        ...


class InMemoryVectorEngine:
    def __init__(self) -> None:
        self._docs: dict[str, set[str]] = {}

    def upsert(self, memory_id: str, content: str) -> None:
        self._docs[memory_id] = set(content.lower().split())

    def delete(self, memory_id: str) -> None:
        self._docs.pop(memory_id, None)

    def search(self, query: str, top_k: int) -> list[RecallHit]:
        query_tokens = set(query.lower().split())
        if not query_tokens:
            return []
        hits: list[RecallHit] = []
        for memory_id, doc_tokens in self._docs.items():
            union = len(query_tokens | doc_tokens)
            if union == 0:
                continue
            inter = len(query_tokens & doc_tokens)
            score = inter / union
            if score > 0:
                hits.append(RecallHit(memory_id=memory_id, similarity=score))
        hits.sort(key=lambda x: x.similarity, reverse=True)
        return hits[:top_k]


class SQLiteMetaStore:
    def __init__(self, db_path: str) -> None:
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        self.init_schema()

    def init_schema(self) -> None:
        with self._lock, self._conn:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS memories (
                    memory_id TEXT PRIMARY KEY,
                    content TEXT NOT NULL,
                    memory_type TEXT NOT NULL,
                    score REAL NOT NULL,
                    task_id TEXT,
                    call_count INTEGER NOT NULL DEFAULT 0,
                    last_active TEXT NOT NULL,
                    conflict_flag INTEGER NOT NULL DEFAULT 0,
                    token_cost INTEGER NOT NULL DEFAULT 0,
                    core_flag INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS recall_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    task_id TEXT NOT NULL,
                    memory_id TEXT NOT NULL,
                    similarity REAL NOT NULL,
                    recalled_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS governance_actions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    action TEXT NOT NULL,
                    memory_ids TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )

    def upsert_memory(self, record: MemoryRecord) -> None:
        now = utc_now_iso()
        token_cost = record.metadata.token_cost or estimate_token_cost(record.content)
        with self._lock, self._conn:
            self._conn.execute(
                """
                INSERT INTO memories (
                    memory_id, content, memory_type, score, task_id, call_count, last_active,
                    conflict_flag, token_cost, core_flag, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(memory_id) DO UPDATE SET
                    content=excluded.content,
                    memory_type=excluded.memory_type,
                    score=excluded.score,
                    task_id=excluded.task_id,
                    call_count=excluded.call_count,
                    last_active=excluded.last_active,
                    conflict_flag=excluded.conflict_flag,
                    token_cost=excluded.token_cost,
                    core_flag=excluded.core_flag,
                    updated_at=excluded.updated_at
                """,
                (
                    record.memory_id,
                    record.content,
                    record.memory_type.value,
                    record.score,
                    record.metadata.task_id,
                    record.metadata.call_count,
                    record.metadata.last_active.isoformat(),
                    int(record.metadata.conflict_flag),
                    token_cost,
                    int(record.core_flag),
                    now,
                    now,
                ),
            )

    def get_memory(self, memory_id: str) -> MemoryRecord | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM memories WHERE memory_id = ?",
                (memory_id,),
            ).fetchone()
        if row is None:
            return None
        return self._row_to_memory(row)

    def list_memories(self) -> list[MemoryRecord]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM memories").fetchall()
        return [self._row_to_memory(row) for row in rows]

    def _row_to_memory(self, row: sqlite3.Row) -> MemoryRecord:
        metadata = MemoryMetadata(
            task_id=row["task_id"],
            call_count=row["call_count"],
            last_active=parse_dt(row["last_active"]),
            conflict_flag=bool(row["conflict_flag"]),
            token_cost=row["token_cost"],
        )
        return MemoryRecord(
            memory_id=row["memory_id"],
            content=row["content"],
            memory_type=MemoryType(row["memory_type"]),
            metadata=metadata,
            score=row["score"],
            core_flag=bool(row["core_flag"]),
        )

    def record_recall(self, task_id: str, hits: list[RecallHit]) -> None:
        if not hits:
            return
        now = utc_now_iso()
        with self._lock, self._conn:
            for hit in hits:
                self._conn.execute(
                    """
                    INSERT INTO recall_events (task_id, memory_id, similarity, recalled_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (task_id, hit.memory_id, hit.similarity, now),
                )
                self._conn.execute(
                    """
                    UPDATE memories
                    SET call_count = call_count + 1, updated_at = ?
                    WHERE memory_id = ?
                    """,
                    (now, hit.memory_id),
                )

    def get_task_recalls(self, task_id: str) -> list[RecallHit]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT memory_id, MAX(similarity) AS similarity
                FROM recall_events
                WHERE task_id = ?
                GROUP BY memory_id
                """,
                (task_id,),
            ).fetchall()
        return [RecallHit(memory_id=row["memory_id"], similarity=row["similarity"]) for row in rows]

    def update_memory_score(self, memory_id: str, new_score: float, active_at: datetime) -> None:
        now = utc_now_iso()
        with self._lock, self._conn:
            self._conn.execute(
                """
                UPDATE memories
                SET score = ?, last_active = ?, updated_at = ?
                WHERE memory_id = ?
                """,
                (new_score, active_at.isoformat(), now, memory_id),
            )

    def update_memory_content(self, memory_id: str, content: str) -> None:
        now = utc_now_iso()
        with self._lock, self._conn:
            self._conn.execute(
                """
                UPDATE memories
                SET content = ?, token_cost = ?, updated_at = ?
                WHERE memory_id = ?
                """,
                (content, estimate_token_cost(content), now, memory_id),
            )

    def set_core_flag(self, memory_id: str, is_core: bool) -> None:
        now = utc_now_iso()
        with self._lock, self._conn:
            self._conn.execute(
                "UPDATE memories SET core_flag = ?, updated_at = ? WHERE memory_id = ?",
                (int(is_core), now, memory_id),
            )

    def mark_conflict(self, memory_id: str, conflict_flag: bool) -> None:
        now = utc_now_iso()
        with self._lock, self._conn:
            self._conn.execute(
                "UPDATE memories SET conflict_flag = ?, updated_at = ? WHERE memory_id = ?",
                (int(conflict_flag), now, memory_id),
            )

    def delete_memory(self, memory_id: str) -> None:
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM memories WHERE memory_id = ?", (memory_id,))

    def queue_action(self, action: ActionType, memory_ids: list[str], reason: str) -> None:
        normalized_ids = sorted(memory_ids)
        payload = json.dumps(normalized_ids)
        with self._lock, self._conn:
            exists = self._conn.execute(
                """
                SELECT 1 FROM governance_actions
                WHERE action = ? AND memory_ids = ? AND status IN ('pending', 'running')
                LIMIT 1
                """,
                (action.value, payload),
            ).fetchone()
            if exists is not None:
                return
            now = utc_now_iso()
            self._conn.execute(
                """
                INSERT INTO governance_actions (action, memory_ids, reason, status, created_at, updated_at)
                VALUES (?, ?, ?, 'pending', ?, ?)
                """,
                (action.value, payload, reason, now, now),
            )

    def claim_actions(self, action: ActionType, limit: int = 1) -> list[GovernanceAction]:
        with self._lock, self._conn:
            rows = self._conn.execute(
                """
                SELECT * FROM governance_actions
                WHERE action = ? AND status = 'pending'
                ORDER BY id ASC
                LIMIT ?
                """,
                (action.value, limit),
            ).fetchall()
            if not rows:
                return []
            now = utc_now_iso()
            ids = [row["id"] for row in rows]
            placeholders = ",".join("?" for _ in ids)
            self._conn.execute(
                f"UPDATE governance_actions SET status = 'running', updated_at = ? WHERE id IN ({placeholders})",
                (now, *ids),
            )
        return [self._row_to_action(row, status="running") for row in rows]

    def complete_action(self, action_id: int, success: bool, reason: str | None = None) -> None:
        status = "done" if success else "failed"
        note = reason or ""
        now = utc_now_iso()
        with self._lock, self._conn:
            self._conn.execute(
                """
                UPDATE governance_actions
                SET status = ?, reason = ?, updated_at = ?
                WHERE id = ?
                """,
                (status, note, now, action_id),
            )

    def list_actions(self, status: str | None = None) -> list[GovernanceAction]:
        query = "SELECT * FROM governance_actions"
        params: tuple[object, ...] = ()
        if status:
            query += " WHERE status = ?"
            params = (status,)
        query += " ORDER BY id ASC"
        with self._lock:
            rows = self._conn.execute(query, params).fetchall()
        return [self._row_to_action(row, status=row["status"]) for row in rows]

    def _row_to_action(self, row: sqlite3.Row, status: str) -> GovernanceAction:
        return GovernanceAction(
            action_id=row["id"],
            action=ActionType(row["action"]),
            memory_ids=json.loads(row["memory_ids"]),
            reason=row["reason"],
            status=status,
        )

    @staticmethod
    def normalize_score(value: float) -> float:
        return 1.0 / (1.0 + math.exp(-value / 4.0))
