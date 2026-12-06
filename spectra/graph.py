import hashlib
import operator
import time
import uuid
from dataclasses import dataclass, field
from typing import Annotated, Literal, TypedDict

from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from spectra import analysis, policy, tools
from spectra.context import build_messages
from spectra.models import (
    Action,
    Budget,
    CallRecord,
    Evidence,
    Finding,
    Hypothesis,
    Target,
    ToolRequest,
    Usage,
)
from spectra.reasoner import Reasoner
from spectra.store import EventLog


class State(TypedDict):
    investigation_id: str
    target: Target
    evidence: Annotated[list[Evidence], operator.add]
    calls: Annotated[list[CallRecord], operator.add]
    observations: list[Finding]
    hypotheses: list[Hypothesis]
    pending_requests: list[ToolRequest]
    missing_evidence: list[str]
    summary: str
    seen_evidence: int
    usage: Usage
    round: int
    status: Literal["running", "completed", "escalated"]
    escalation_reason: str | None
    recommendation: Action


@dataclass(frozen=True)
class Context:
    """Read-only for nodes: no model output can change these."""

    source: tools.Source
    reasoner: Reasoner
    log: EventLog
    budget: Budget = field(default_factory=Budget)
    started: float = field(default_factory=time.monotonic)


def collect(state: State, runtime: Runtime[Context]) -> dict:
    ctx = runtime.context
    room = ctx.budget.tool_calls - state["usage"].tool_calls
    evidence, calls = tools.collect(
        ctx.source, state["target"], state["pending_requests"][:room], len(state["evidence"]) + 1
    )
    by_id = {e.id: e for e in evidence}
    for call in calls:
        item = by_id.get(call.evidence_id)
        ctx.log.record(
            state["investigation_id"],
            "collect",
            "tool_call",
            {**call.model_dump(), "evidence": item.model_dump(mode="json") if item else None},
        )
    return {
        "evidence": evidence,
        "calls": calls,
        "round": state["round"] + 1,
        "usage": state["usage"] + Usage(tool_calls=len(calls)),
        "pending_requests": [],
    }


def analyze(state: State, runtime: Runtime[Context]) -> dict:
    observations = analysis.analyze(state["evidence"])
    runtime.context.log.record(
        state["investigation_id"],
        "analyze",
        "findings",
        {"findings": [f.model_dump() for f in observations]},
    )
    return {"observations": observations}


def reason(state: State, runtime: Runtime[Context]) -> dict:
    ctx = runtime.context
    spent = policy.exhausted(ctx.budget, state["usage"], time.monotonic() - ctx.started)
    if spent:
        return {"escalation_reason": spent}

    evidence = state["evidence"]
    messages = build_messages(
        state["target"],
        state["round"],
        evidence,
        {e.id for e in evidence[state["seen_evidence"] :]},
        state["observations"],
        state["calls"],
        state["hypotheses"],
        ctx.budget.input_tokens_per_call,
    )
    prompt = "\n".join(text for _, text in messages)
    result = ctx.reasoner(messages, ctx.budget.model_calls - state["usage"].model_calls)
    usage = state["usage"] + result.usage
    ctx.log.record(
        state["investigation_id"],
        "reason",
        "model_call",
        {
            "model": ctx.reasoner.model,
            "prompt_sha256": hashlib.sha256(prompt.encode()).hexdigest(),
            "prompt_chars": len(prompt),
            "usage": result.usage.model_dump(),
            "error": result.error,
        },
    )
    if result.response is None:
        return {"usage": usage, "escalation_reason": result.error}

    response = result.response
    hypotheses = policy.apply_support_rule(response.hypotheses, evidence)
    asked = {tools.request_key(c.request) for c in state["calls"]}
    pending = list(
        {
            tools.request_key(r): r
            for r in response.requested_tools
            if tools.request_key(r) not in asked
        }.values()
    )
    ctx.log.record(
        state["investigation_id"],
        "reason",
        "hypotheses",
        {
            "hypotheses": [h.model_dump() for h in hypotheses],
            "downgraded": [
                h.statement
                for h, c in zip(response.hypotheses, hypotheses, strict=True)
                if h.status != c.status
            ],
            "requested": [r.model_dump() for r in pending],
            "summary": response.summary,
        },
    )
    return {
        "usage": usage,
        "hypotheses": hypotheses,
        "pending_requests": pending,
        "missing_evidence": response.missing_evidence,
        "summary": response.summary,
        "seen_evidence": len(evidence),
        "escalation_reason": "model recommended escalation"
        if response.recommend_escalation
        else None,
    }


def _supported(state: State) -> list[Hypothesis]:
    return [h for h in state["hypotheses"] if h.status == "supported"]


def after_reason(
    state: State, runtime: Runtime[Context]
) -> Literal["collect", "report", "escalate"]:
    budget = runtime.context.budget
    if state["escalation_reason"]:
        return "escalate"
    if (
        state["pending_requests"]
        and state["round"] < budget.rounds
        and state["usage"].tool_calls < budget.tool_calls
    ):
        return "collect"
    return "report" if len(_supported(state)) == 1 else "escalate"


def _totals(state: State) -> dict:
    return {"rounds": state["round"], "usage": state["usage"].model_dump()}


def report(state: State, runtime: Runtime[Context]) -> dict:
    action = _supported(state)[0].recommended_action
    runtime.context.log.record(
        state["investigation_id"],
        "report",
        "completed",
        {"recommendation": action, **_totals(state)},
    )
    return {"status": "completed", "recommendation": action}


def escalate(state: State, runtime: Runtime[Context]) -> dict:
    if state["escalation_reason"]:
        reason_ = state["escalation_reason"]
    elif len(_supported(state)) > 1:
        reason_ = "more than one root cause marked supported"
    elif state["pending_requests"]:
        reason_ = "budget spent while more evidence was requested"
    else:
        reason_ = "no hypothesis met the support rule"
    runtime.context.log.record(
        state["investigation_id"],
        "escalate",
        "escalated",
        {"reason": reason_, "missing_evidence": state["missing_evidence"], **_totals(state)},
    )
    return {"status": "escalated", "escalation_reason": reason_, "recommendation": "none"}


def build_graph():
    builder = StateGraph(State, context_schema=Context)
    for node in (collect, analyze, reason, report, escalate):
        builder.add_node(node.__name__, node)
    builder.add_edge(START, "collect")
    builder.add_edge("collect", "analyze")
    builder.add_edge("analyze", "reason")
    builder.add_conditional_edges("reason", after_reason)
    builder.add_edge("report", END)
    builder.add_edge("escalate", END)
    return builder.compile()


def new_investigation_id() -> str:
    return f"inv-{uuid.uuid4().hex[:8]}"


def investigate(target: Target, context: Context, investigation_id: str | None = None) -> State:
    investigation_id = investigation_id or new_investigation_id()
    context.log.record(
        investigation_id,
        "start",
        "started",
        {
            "target": target.model_dump(),
            "model": context.reasoner.model,
            "budget": context.budget.model_dump(),
        },
    )
    initial: State = {
        "investigation_id": investigation_id,
        "target": target,
        "evidence": [],
        "calls": [],
        "observations": [],
        "hypotheses": [],
        "pending_requests": tools.BASELINE,
        "missing_evidence": [],
        "summary": "",
        "seen_evidence": 0,
        "usage": Usage(),
        "round": 0,
        "status": "running",
        "escalation_reason": None,
        "recommendation": "none",
    }
    return build_graph().invoke(initial, context=context)
