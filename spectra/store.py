import json
import sqlite3
import threading
from datetime import UTC, datetime
from typing import Any

FINAL_KINDS = ("completed", "escalated", "failed")


class EventLog:
    """Append-only record of every tool call, model call, and decision. Safe to share across threads."""

    def __init__(self, path: str = ":memory:"):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.lock = threading.Lock()
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS events ("
            "id INTEGER PRIMARY KEY, investigation_id TEXT NOT NULL, at TEXT NOT NULL,"
            "node TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL)"
        )

    def record(self, investigation_id: str, node: str, kind: str, payload: dict[str, Any]) -> None:
        row = (
            investigation_id,
            datetime.now(UTC).isoformat(),
            node,
            kind,
            json.dumps(payload, default=str),
        )
        with self.lock, self.db:
            self.db.execute(
                "INSERT INTO events (investigation_id, at, node, kind, payload) VALUES (?, ?, ?, ?, ?)",
                row,
            )

    def events(self, investigation_id: str, after: int = 0) -> list[dict[str, Any]]:
        """Events in order. Each carries its row `seq`, so a reader can ask only for newer ones."""
        with self.lock:
            rows = self.db.execute(
                "SELECT id, at, node, kind, payload FROM events WHERE investigation_id = ? AND id > ? ORDER BY id",
                (investigation_id, after),
            ).fetchall()
        return [
            {"seq": seq, "at": at, "node": node, "kind": kind, **json.loads(payload)}
            for seq, at, node, kind, payload in rows
        ]

    def investigations(self, limit: int = 50) -> list[dict[str, Any]]:
        """Newest first: target and model from the start event, outcome from the final event if any."""
        with self.lock:
            rows = self.db.execute(
                "SELECT s.investigation_id, s.at, s.payload, f.kind, f.payload FROM events s "
                "LEFT JOIN events f ON f.investigation_id = s.investigation_id AND f.kind IN (?, ?, ?) "
                "WHERE s.kind = 'started' ORDER BY s.id DESC LIMIT ?",
                (*FINAL_KINDS, limit),
            ).fetchall()
        history = []
        for investigation_id, at, started, final_kind, final in rows:
            start, end = json.loads(started), json.loads(final) if final else {}
            history.append(
                {
                    "id": investigation_id,
                    "started_at": at,
                    "target": start["target"],
                    "model": start["model"],
                    "status": final_kind or "running",
                    "recommendation": end.get("recommendation", "none"),
                    "cost_usd": end.get("usage", {}).get("estimated_cost_usd"),
                }
            )
        return history
