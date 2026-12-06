from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

ToolName = Literal[
    "get_pods",
    "get_pod_logs",
    "get_events",
    "get_rollout_history",
    "get_resource_usage",
    "get_app_metrics",
    "get_db_connections",
]
Action = Literal["rollback", "restart", "capacity_review", "manual_change", "none"]


class Target(BaseModel):
    namespace: str
    app: str
    scenario: str | None = None


class ToolRequest(BaseModel):
    """What the model may ask for. Namespace and app always come from the target."""

    tool: ToolName
    pod: str | None = Field(description="Pod name, or null for the first unhealthy pod")
    previous: bool | None = Field(description="Logs of the previous container run")
    window_minutes: int | None = Field(description="Metrics window, at most 60")


class Evidence(BaseModel):
    id: str
    tool: ToolName
    source: Literal["fixture", "kubernetes", "prometheus", "postgres"]
    subject: str
    observed_at: datetime
    collected_at: datetime
    data: dict[str, Any]
    excerpt: str


class ToolResult(BaseModel):
    status: Literal["ok", "not_found", "error"]
    source: Literal["fixture", "kubernetes", "prometheus", "postgres"] | None = None
    data: dict[str, Any] | None = None
    observed_at: datetime | None = None
    error_message: str | None = None


class CallRecord(BaseModel):
    request: ToolRequest
    status: Literal["ok", "not_found", "error"]
    evidence_id: str | None = None
    error_message: str | None = None


class Finding(BaseModel):
    kind: Literal["symptom", "observation", "mechanism", "contributing_factor"]
    statement: str
    evidence_ids: list[str]


class Hypothesis(BaseModel):
    statement: str
    status: Literal["proposed", "supported", "refuted", "inconclusive"]
    supporting_ids: list[str]
    contradicting_ids: list[str]
    missing_evidence: list[str]
    rationale: str
    recommended_action: Action


class ModelResponse(BaseModel):
    """The only shape the model may return."""

    hypotheses: list[Hypothesis]
    missing_evidence: list[str]
    requested_tools: list[ToolRequest]
    recommend_escalation: bool
    summary: str


class Usage(BaseModel):
    model_calls: int = 0
    tool_calls: int = 0
    input_tokens: int = 0
    cached_input_tokens: int = 0
    output_tokens: int = 0
    estimated_cost_usd: float = 0.0

    @property
    def total_tokens(self) -> int:
        return self.input_tokens + self.output_tokens

    def __add__(self, other: "Usage") -> "Usage":
        return Usage(
            **{name: getattr(self, name) + getattr(other, name) for name in Usage.model_fields}
        )


class Budget(BaseModel):
    rounds: int = 3
    model_calls: int = 4
    tool_calls: int = 20
    input_tokens_per_call: int = 12_000
    total_tokens: int = 60_000
    seconds: float = 180
    cost_usd: float = 0.50
