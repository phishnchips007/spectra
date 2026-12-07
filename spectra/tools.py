import json
import re
from collections import Counter
from datetime import UTC, datetime
from typing import Any, Protocol

from spectra.models import CallRecord, Evidence, Target, ToolRequest, ToolResult


def request(tool: str, pod=None, previous=None, window_minutes=None) -> ToolRequest:
    """A ToolRequest with unused arguments left empty (the model schema requires every field)."""
    return ToolRequest(tool=tool, pod=pod, previous=previous, window_minutes=window_minutes)


BASELINE = [
    request("get_pods"),
    request("get_events"),
    request("get_pod_logs", previous=True),
    request("get_resource_usage", window_minutes=30),
    request("get_app_metrics", window_minutes=30),
    request("get_rollout_history"),
]
# The arguments each tool actually uses; anything else is ignored when spotting repeat requests.
TOOL_ARGS = {
    "get_pods": (),
    "get_pod_logs": ("pod", "previous"),
    "get_events": (),
    "get_rollout_history": (),
    "get_resource_usage": ("pod", "window_minutes"),
    "get_app_metrics": ("window_minutes",),
    "get_db_connections": (),
}

TOOL_DESCRIPTIONS = {
    "get_pods": "pods with phase, container states, restart counts, last termination reason and exit code",
    "get_pod_logs": "filtered log lines of a pod (previous=true for the crashed run)",
    "get_events": "Kubernetes events, newest first",
    "get_rollout_history": "deployment revisions with time, image, and what changed between revisions",
    "get_resource_usage": "memory working set over time plus requests and limits",
    "get_app_metrics": "request rate, error rate, p95 latency, DB pool in use, idle, waiting",
    "get_db_connections": "Postgres connections by state and application, oldest idle-in-transaction age, max_connections",
}

MAX_WINDOW_MINUTES = 60
MAX_LOG_LINES = 40
MAX_EXCERPT_CHARS = 2_000

_REDACTIONS = [
    (re.compile(r"\b\d{12}\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com"), "[registry]"),
    (re.compile(r"(\b[a-z][a-z0-9+.-]*://)[^:\s/@]+:[^@\s]+@", re.I), r"\1[REDACTED]@"),
    (
        re.compile(r"\b(password|passwd|secret|token|api[_-]?key)(\s*[=:]\s*)\S+", re.I),
        r"\1\2[REDACTED]",
    ),
    (re.compile(r"\bbearer\s+[\w.~+/=-]+", re.I), "Bearer [REDACTED]"),
    (re.compile(r"\b(sk-[\w-]{20,}|AKIA[0-9A-Z]{16})\b"), "[REDACTED]"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[EMAIL]"),
]
_INTERESTING = re.compile(r"ERROR|WARN|FATAL|Exception|Traceback|panic", re.I)


class Source(Protocol):
    def fetch(self, target: Target, request: ToolRequest) -> ToolResult: ...


def sanitize(value: Any) -> Any:
    if isinstance(value, str):
        for pattern, replacement in _REDACTIONS:
            value = pattern.sub(replacement, value)
        return value
    if isinstance(value, dict):
        return {key: sanitize(item) for key, item in value.items()}
    if isinstance(value, list):
        return [sanitize(item) for item in value]
    return value


def filter_logs(lines: list[str]) -> list[str]:
    """Errors and warnings plus the line before each, deduplicated with counts, capped."""
    keep = [
        line
        for i, line in enumerate(lines)
        if _INTERESTING.search(line) or (i + 1 < len(lines) and _INTERESTING.search(lines[i + 1]))
    ] or lines[-MAX_LOG_LINES:]
    counts = Counter(keep)
    unique = dict.fromkeys(keep)
    return [line if counts[line] == 1 else f"{line}  (x{counts[line]})" for line in unique][
        :MAX_LOG_LINES
    ]


def excerpt(tool: str, data: dict[str, Any]) -> str:
    if tool == "get_pod_logs":
        lines = filter_logs(data["lines"])
        return "\n".join(lines) if lines else "(the container wrote no log lines)"
    text = json.dumps(data, separators=(",", ":"))
    return text if len(text) <= MAX_EXCERPT_CHARS else text[:MAX_EXCERPT_CHARS] + "...[truncated]"


def request_key(request: ToolRequest) -> tuple:
    return (request.tool, *(getattr(request, arg) for arg in TOOL_ARGS[request.tool]))


def clamp(request: ToolRequest) -> ToolRequest:
    if request.window_minutes is None:
        return request
    window = min(max(request.window_minutes, 1), MAX_WINDOW_MINUTES)
    return request.model_copy(update={"window_minutes": window})


def collect(
    source: Source, target: Target, requests: list[ToolRequest], first_id: int
) -> tuple[list[Evidence], list[CallRecord]]:
    evidence: list[Evidence] = []
    calls: list[CallRecord] = []
    for request in map(clamp, requests):
        result = source.fetch(target, request)
        if result.status != "ok":
            calls.append(
                CallRecord(
                    request=request, status=result.status, error_message=result.error_message
                )
            )
            continue
        data = sanitize(result.data)
        item = Evidence(
            id=f"E{first_id + len(evidence)}",
            tool=request.tool,
            source=result.source,
            subject=f"{target.namespace}/{data.get('pod') or data.get('deployment') or target.app}",
            observed_at=result.observed_at,
            collected_at=datetime.now(UTC),
            data=data,
            excerpt=excerpt(request.tool, data),
        )
        evidence.append(item)
        calls.append(CallRecord(request=request, status="ok", evidence_id=item.id))
    return evidence, calls
