import json
import sqlite3
from datetime import UTC, datetime
from typing import Any


class EventLog:
    """Append-only record of every tool call, model call, and decision."""

    def __init__(self, path: str = ":memory:"):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS events ("
            "id INTEGER PRIMARY KEY, investigation_id TEXT NOT NULL, at TEXT NOT NULL,"
            "node TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL)"
        )

    def record(self, investigation_id: str, node: str, kind: str, payload: dict[str, Any]) -> None:
        with self.db:
            self.db.execute(
                "INSERT INTO events (investigation_id, at, node, kind, payload) VALUES (?, ?, ?, ?, ?)",
                (
                    investigation_id,
                    datetime.now(UTC).isoformat(),
                    node,
                    kind,
                    json.dumps(payload, default=str),
                ),
            )

    def events(self, investigation_id: str) -> list[dict[str, Any]]:
        rows = self.db.execute(
            "SELECT at, node, kind, payload FROM events WHERE investigation_id = ? ORDER BY id",
            (investigation_id,),
        )
        return [
            {"at": at, "node": node, "kind": kind, **json.loads(payload)}
            for at, node, kind, payload in rows
        ]
