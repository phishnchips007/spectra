"""Recovery is measured, not assumed. After a fix, sample the live system over a window and score it.

`evaluate` is pure: samples in, a verdict with one measured value and threshold per check out.
`LiveSampler` takes the samples from Kubernetes, Prometheus, Postgres and the app itself.
"""

import os
import time
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Literal

import httpx
import psycopg
from kubernetes import client
from pydantic import BaseModel

from spectra.models import Target, ToolRequest
from spectra.sources.live import LiveSource

ERROR_RATE_LIMIT = 0.01
P95_LIMIT_MS = 1000
CONNECTION_SHARE_LIMIT = 0.5
CONNECTION_GROWTH_ALLOWED = 2
MEMORY_SHARE_LIMIT = 0.8
LEDGER_CHECKSUM = "SELECT md5(string_agg(id || ':' || account || ':' || amount, ',' ORDER BY id)) FROM ledger_entries WHERE id <= 1000"


class Sample(BaseModel):
    at: datetime
    ready: int | None = None
    desired: int | None = None
    restarts: int | None = None
    crashing: bool | None = None
    error_rate: float | None = None
    p95_ms: float | None = None
    db_connections: int | None = None
    db_max: int | None = None
    memory_share: float | None = None
    functional_ok: bool | None = None
    ledger: str | None = None


class Check(BaseModel):
    name: str
    passed: bool | None
    measured: str
    threshold: str


class Verification(BaseModel):
    status: Literal["recovered", "not_recovered", "inconclusive"]
    checks: list[Check]


def _check(name: str, threshold: str, measured: str | None, passed: bool | None) -> Check:
    return Check(
        name=name,
        passed=passed if measured is not None else None,
        measured=measured or "no data",
        threshold=threshold,
    )


def evaluate(samples: list[Sample], baseline_ledger: str | None) -> Verification:
    first, last = samples[0], samples[-1]
    shares = [s.memory_share for s in samples if s.memory_share is not None]
    checks = [
        _check(
            "Pod health",
            "all ready, no new restarts",
            None
            if last.ready is None or first.restarts is None
            else f"{last.ready} of {last.desired} ready, {last.restarts - first.restarts} new restarts",
            last.ready is not None
            and last.ready == last.desired
            and last.restarts == first.restarts,
        ),
        _check(
            "Error rate",
            f"below {ERROR_RATE_LIMIT:.0%}",
            None if last.error_rate is None else f"{last.error_rate:.2%}",
            last.error_rate is not None and last.error_rate < ERROR_RATE_LIMIT,
        ),
        _check(
            "Latency",
            f"p95 below {P95_LIMIT_MS} ms",
            None if last.p95_ms is None else f"{last.p95_ms:.0f} ms",
            last.p95_ms is not None and last.p95_ms < P95_LIMIT_MS,
        ),
        _check(
            "Database connections",
            f"below {CONNECTION_SHARE_LIMIT:.0%} of max and not growing",
            None
            if last.db_connections is None or not last.db_max
            else f"{last.db_connections} of {last.db_max}, was {first.db_connections}",
            last.db_connections is not None
            and bool(last.db_max)
            and last.db_connections < CONNECTION_SHARE_LIMIT * last.db_max
            and first.db_connections is not None
            and last.db_connections <= first.db_connections + CONNECTION_GROWTH_ALLOWED,
        ),
        _check(
            "Memory",
            f"peak below {MEMORY_SHARE_LIMIT:.0%} of the limit",
            f"peak {max(shares):.0%} of the limit" if shares else None,
            bool(shares) and max(shares) < MEMORY_SHARE_LIMIT,
        ),
        _check(
            "Functional request",
            "create then read a payment",
            None
            if last.functional_ok is None
            else ("succeeded" if last.functional_ok else "failed"),
            bool(last.functional_ok),
        ),
        _check(
            "Data integrity",
            "seeded ledger rows unchanged",
            None
            if last.ledger is None or baseline_ledger is None
            else ("unchanged" if last.ledger == baseline_ledger else "changed"),
            last.ledger is not None and last.ledger == baseline_ledger,
        ),
        _check(
            "Regression",
            "no OOMKilled or CrashLoopBackOff",
            None
            if any(s.crashing is None for s in samples)
            else ("none seen" if not any(s.crashing for s in samples) else "seen"),
            not any(s.crashing for s in samples),
        ),
    ]
    if any(c.passed is False for c in checks):
        status = "not_recovered"
    elif any(c.passed is None for c in checks):
        status = "inconclusive"
    else:
        status = "recovered"
    return Verification(status=status, checks=checks)


def watch(
    collect: Callable[[], Sample],
    baseline_ledger: str | None,
    window_s: float,
    interval_s: float,
    on_sample: Callable[[Sample, Verification], None],
) -> Verification:
    """Sample until the window closes; the verdict comes from the whole window, not one lucky reading."""
    samples: list[Sample] = []
    deadline = time.monotonic() + window_s
    while True:
        samples.append(collect())
        result = evaluate(samples, baseline_ledger)
        on_sample(samples[-1], result)
        if time.monotonic() >= deadline:
            return result
        time.sleep(interval_s)


class LiveSampler:
    """Reads the system after a fix. Read-only: the reader identity plus one synthetic payment through the app."""

    def __init__(self, target: Target):
        self.target = target
        self.source = LiveSource()
        self.apps = client.AppsV1Api(self.source.core.api_client)
        self.app_url = os.environ["SPECTRA_APP_URL"]
        self.started = time.monotonic()

    def ledger(self) -> str | None:
        try:
            with psycopg.connect(self.source.postgres_dsn, connect_timeout=5) as conn:
                return conn.execute(LEDGER_CHECKSUM).fetchone()[0]
        except psycopg.Error:
            return None

    def wait_for_rollout(self, timeout_s: float = 300) -> bool:
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            d = self.apps.read_namespaced_deployment(self.target.app, self.target.namespace)
            want = d.spec.replicas or 0
            s = d.status
            if (
                (s.updated_replicas or 0) == want
                and (s.ready_replicas or 0) == want
                and (s.replicas or 0) == want
            ):
                self.started = time.monotonic()
                return True
            time.sleep(5)
        return False

    def _functional(self) -> bool:
        try:
            created = httpx.post(
                f"{self.app_url}/payments", json={"amount": "1.00", "currency": "USD"}, timeout=10
            )
            created.raise_for_status()
            read = httpx.get(f"{self.app_url}/payments/{created.json()['id']}", timeout=10)
            return read.status_code == 200 and read.json()["amount"] == "1.00"
        except (httpx.HTTPError, KeyError, ValueError):
            return False

    def __call__(self) -> Sample:
        t, ns = self.target, self.target.namespace
        sample = Sample(
            at=datetime.now(UTC), functional_ok=self._functional(), ledger=self.ledger()
        )
        d = self.apps.read_namespaced_deployment(t.app, ns)
        sample.ready, sample.desired = d.status.ready_replicas or 0, d.spec.replicas or 0
        pods = self.source.fetch(
            t, ToolRequest(tool="get_pods", pod=None, previous=None, window_minutes=None)
        )
        if pods.status == "ok":
            listed = pods.data["pods"]
            sample.restarts = sum(p["restarts"] for p in listed)
            sample.crashing = any(
                p["waiting_reason"] == "CrashLoopBackOff"
                or (p["last_terminated"] or {}).get("reason") == "OOMKilled"
                for p in listed
            )
        metrics = self.source.fetch(
            t, ToolRequest(tool="get_app_metrics", pod=None, previous=None, window_minutes=2)
        )
        if metrics.status == "ok" and metrics.data["samples"]:
            latest = metrics.data["samples"][-1]
            sample.error_rate, sample.p95_ms = latest["error_rate"], latest["p95_ms"]
        db = self.source.fetch(
            t, ToolRequest(tool="get_db_connections", pod=None, previous=None, window_minutes=None)
        )
        if db.status == "ok":
            sample.db_connections = sum(db.data["by_state"].values())
            sample.db_max = db.data["max_connections"]
        minutes = max(1, int((time.monotonic() - self.started) / 60) + 1)
        memory = self.source.fetch(
            t,
            ToolRequest(tool="get_resource_usage", pod=None, previous=None, window_minutes=minutes),
        )
        if memory.status == "ok" and memory.data["limit_mib"] and memory.data["samples"]:
            sample.memory_share = (
                max(s["mib"] for s in memory.data["samples"]) / memory.data["limit_mib"]
            )
        return sample
