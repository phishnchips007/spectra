"""Rules the model cannot bend: the support rule and the budget."""

from spectra.models import Budget, Evidence, Hypothesis, Usage

MIN_SUPPORTING_TOOLS = 2


def _is_empty(e: Evidence) -> bool:
    """Absence of data, for example a container that wrote no log lines. Never counts as support."""
    return e.tool == "get_pod_logs" and not e.data["lines"]


def support_problem(h: Hypothesis, by_id: dict[str, Evidence]) -> str | None:
    """Why a 'supported' hypothesis fails the support rule, or None if it passes."""
    if any(i not in by_id for i in h.supporting_ids + h.contradicting_ids):
        return "cites evidence that does not exist"
    tools = {by_id[i].tool for i in h.supporting_ids if not _is_empty(by_id[i])}
    if len(tools) < MIN_SUPPORTING_TOOLS:
        return "needs non-empty evidence from two different tools"
    if h.recommended_action == "rollback" and "get_rollout_history" not in tools:
        return "recommends rollback without citing the change in rollout history"
    return None


def apply_support_rule(hypotheses: list[Hypothesis], evidence: list[Evidence]) -> list[Hypothesis]:
    """Drop unknown evidence IDs and downgrade 'supported' hypotheses that fail the support rule."""
    by_id = {e.id: e for e in evidence}
    return [
        h.model_copy(
            update={
                "status": "proposed"
                if h.status == "supported" and support_problem(h, by_id)
                else h.status,
                "supporting_ids": [i for i in h.supporting_ids if i in by_id],
                "contradicting_ids": [i for i in h.contradicting_ids if i in by_id],
            }
        )
        for h in hypotheses
    ]


def exhausted(budget: Budget, usage: Usage, elapsed_seconds: float) -> str | None:
    """The first spent limit, or None. Checked before every model call."""
    if usage.model_calls >= budget.model_calls:
        return f"model call budget spent ({budget.model_calls})"
    if usage.total_tokens >= budget.total_tokens:
        return f"token budget spent ({budget.total_tokens})"
    if usage.estimated_cost_usd >= budget.cost_usd:
        return f"cost budget spent (${budget.cost_usd:.2f})"
    if elapsed_seconds >= budget.seconds:
        return f"time budget spent ({budget.seconds:.0f} s)"
    return None
