import json
import sqlite3
import threading
from datetime import UTC, datetime
from typing import Any

DIAGNOSIS_KINDS = ("completed", "escalated", "failed")
# A live stream ends on one of these. A completed diagnosis is followed by a proposal (then a decision and
# verification) or by a closing note, so "completed" alone does not end it.
TERMINAL_KINDS = ("escalated", "failed", "closed", "verified", "fix_failed")
OUTCOME_KINDS = (*DIAGNOSIS_KINDS, "proposed", "closed", "verified", "fix_failed")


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
        """Newest first: target and model from the start event, then the latest outcome of each stage."""
        with self.lock:
            started = self.db.execute(
                "SELECT investigation_id, at, payload FROM events WHERE kind = 'started' ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
            ids = [row[0] for row in started]
            if not ids:
                return []
            outcomes = self.db.execute(
                f"SELECT investigation_id, kind, payload FROM events WHERE kind IN ({','.join('?' * len(OUTCOME_KINDS))}) "
                f"AND investigation_id IN ({','.join('?' * len(ids))}) ORDER BY id",
                (*OUTCOME_KINDS, *ids),
            ).fetchall()
        latest: dict[str, dict[str, tuple[str, dict]]] = {}
        for investigation_id, kind, payload in outcomes:
            stage = "diagnosis" if kind in DIAGNOSIS_KINDS else "fix"
            latest.setdefault(investigation_id, {})[stage] = (kind, json.loads(payload))
        history = []
        for investigation_id, at, payload in started:
            start = json.loads(payload)
            diagnosis_kind, diagnosis = latest.get(investigation_id, {}).get(
                "diagnosis", ("running", {})
            )
            fix_kind, fix = latest.get(investigation_id, {}).get("fix", (None, {}))
            history.append(
                {
                    "id": investigation_id,
                    "started_at": at,
                    "target": start["target"],
                    "model": start["model"],
                    "status": diagnosis_kind,
                    "recommendation": diagnosis.get("recommendation", "none"),
                    "cost_usd": diagnosis.get("usage", {}).get("estimated_cost_usd"),
                    "fix": fix.get("status") if fix_kind == "verified" else fix_kind,
                }
            )
        return history
