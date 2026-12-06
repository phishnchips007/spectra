"""Deterministic analyzers: evidence in, findings out. No model, no hypotheses."""

import re
from collections.abc import Callable

from spectra.models import Evidence, Finding

LOG_PATTERNS = [
    (
        r"OutOfMemoryError: Java heap space",
        "observation",
        "JVM reported 'Java heap space': the heap reached its -Xmx limit",
    ),
    (
        r"environment variable \S+ is not set|KeyError",
        "observation",
        "Application failed on a missing configuration value",
    ),
    (
        r"QueuePool limit|timed out waiting for (a )?connection|pool exhausted",
        "observation",
        "Requests timed out waiting for a database connection from the pool",
    ),
    (
        r"too many clients",
        "observation",
        "Postgres refused new connections: max_connections reached",
    ),
]
HIGH_ERROR_RATE = 0.01


def _clock(iso: str | None) -> str:
    """Readable time of day from an ISO timestamp: 2026-12-06T06:24:09+00:00 becomes 06:24:09 UTC."""
    return f"{iso[11:19]} UTC" if iso and len(iso) >= 19 else str(iso)


NEAR_LIMIT = 0.9
IDLE_IN_TRANSACTION_ALERT = 10


def _pods(e: Evidence) -> list[Finding]:
    found: list[Finding] = []
    for pod in e.data["pods"]:
        if pod["waiting_reason"]:
            found.append(
                Finding(
                    kind="symptom",
                    statement=f"{pod['name']}: waiting reason {pod['waiting_reason']}, {pod['restarts']} restarts",
                    evidence_ids=[e.id],
                )
            )
        last = pod["last_terminated"]
        if not last:
            continue
        found.append(
            Finding(
                kind="observation",
                statement=f"{pod['name']}: last termination {last['reason']}, exit code {last['exit_code']}",
                evidence_ids=[e.id],
            )
        )
        if last["reason"] == "OOMKilled" or last["exit_code"] == 137:
            found.append(
                Finding(
                    kind="mechanism",
                    statement="The kernel killed the container (SIGKILL) for exceeding its memory limit",
                    evidence_ids=[e.id],
                )
            )
    not_ready = [p["name"] for p in e.data["pods"] if not p["ready"]]
    if not_ready:
        found.append(
            Finding(
                kind="symptom",
                statement=f"{len(not_ready)} of {len(e.data['pods'])} pods not ready",
                evidence_ids=[e.id],
            )
        )
    return found


def _logs(e: Evidence) -> list[Finding]:
    text = "\n".join(e.data["lines"])
    return [
        Finding(kind=kind, statement=statement, evidence_ids=[e.id])
        for pattern, kind, statement in LOG_PATTERNS
        if re.search(pattern, text, re.I)
    ]


def _events(e: Evidence) -> list[Finding]:
    return [
        Finding(
            kind="contributing_factor",
            statement=f"{_clock(ev['time'])}: {ev['object']} {ev['reason']}: {ev['message']}",
            evidence_ids=[e.id],
        )
        for ev in e.data["events"]
        if ev["reason"] in {"ScalingReplicaSet", "SuccessfulRescale"}
    ]


def _resource_usage(e: Evidence) -> list[Finding]:
    peak = max((s["mib"] for s in e.data["samples"]), default=None)
    limit = e.data["limit_mib"]
    if peak is None or not limit or peak < NEAR_LIMIT * limit:
        return []
    return [
        Finding(
            kind="observation",
            statement=f"Highest sampled memory {peak}Mi of {limit}Mi limit ({peak / limit:.0%}); samples can miss the true peak",
            evidence_ids=[e.id],
        )
    ]


def _app_metrics(e: Evidence) -> list[Finding]:
    samples = e.data["samples"]
    found: list[Finding] = []
    worst = max(samples, key=lambda s: s["error_rate"])
    if worst["error_rate"] > HIGH_ERROR_RATE:
        found.append(
            Finding(
                kind="symptom",
                statement=f"Error rate up to {worst['error_rate']:.0%}"
                + (f" (p95 {worst['p95_ms']} ms)" if worst.get("p95_ms") is not None else "")
                + f" at {_clock(worst['t'])}",
                evidence_ids=[e.id],
            )
        )
    rates = [s["rps"] for s in samples]
    found.append(
        Finding(
            kind="observation",
            statement=f"Request rate {min(rates)}-{max(rates)} rps from {_clock(samples[0]['t'])} to {_clock(samples[-1]['t'])}",
            evidence_ids=[e.id],
        )
    )
    first, peak = samples[0], max(samples, key=lambda s: s["pool_in_use"])
    if peak["pool_in_use"] >= max(2 * first["pool_in_use"], 5):
        found.append(
            Finding(
                kind="observation",
                statement=f"DB pool in use rose from {first['pool_in_use']} at {_clock(first['t'])} to {peak['pool_in_use']} at {_clock(peak['t'])}",
                evidence_ids=[e.id],
            )
        )
    waiting = max(s["pool_waiting"] for s in samples)
    if waiting:
        found.append(
            Finding(
                kind="observation",
                statement=f"Up to {waiting} requests waiting for a DB pool connection",
                evidence_ids=[e.id],
            )
        )
    return found


def _rollout_history(e: Evidence) -> list[Finding]:
    revisions = e.data["revisions"]
    if not revisions:
        return []
    latest = revisions[-1]
    changes = "; ".join(latest["changes"]) or "no recorded changes"
    return [
        Finding(
            kind="contributing_factor",
            statement=f"Latest revision {latest['revision']} ({latest['image']}) rolled out at {_clock(latest['time'])}: {changes}",
            evidence_ids=[e.id],
        )
    ]


def _db_connections(e: Evidence) -> list[Finding]:
    d = e.data
    total = sum(d["by_state"].values())
    found: list[Finding] = []
    stuck = d["by_state"].get("idle in transaction", 0)
    if stuck >= IDLE_IN_TRANSACTION_ALERT:
        found.append(
            Finding(
                kind="observation",
                statement=f"{stuck} connections idle in transaction, oldest {d['oldest_idle_in_transaction_seconds']} s",
                evidence_ids=[e.id],
            )
        )
    if total >= NEAR_LIMIT * d["max_connections"]:
        found.append(
            Finding(
                kind="mechanism",
                statement=f"Postgres connections at {total} of max_connections {d['max_connections']}",
                evidence_ids=[e.id],
            )
        )
    return found


ANALYZERS: dict[str, Callable[[Evidence], list[Finding]]] = {
    "get_pods": _pods,
    "get_pod_logs": _logs,
    "get_events": _events,
    "get_resource_usage": _resource_usage,
    "get_app_metrics": _app_metrics,
    "get_db_connections": _db_connections,
    "get_rollout_history": _rollout_history,
}


def analyze(evidence: list[Evidence]) -> list[Finding]:
    findings = [f for e in evidence if e.tool in ANALYZERS for f in ANALYZERS[e.tool](e)]
    return list({(f.kind, f.statement): f for f in findings}.values())
