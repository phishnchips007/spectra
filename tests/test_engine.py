from spectra import analysis, policy, tools
from spectra.graph import Context, investigate
from spectra.models import Budget, Hypothesis, ModelResponse, Target, ToolRequest, Usage
from spectra.reasoner import ReasonResult
from spectra.sources.fixtures import FixtureSource
from spectra.store import EventLog


def hypothesis(status="supported", ids=("E1", "E3", "E6"), action="rollback") -> Hypothesis:
    return Hypothesis(
        statement="v1.5.0 raised -Xmx too close to the memory limit",
        status=status,
        supporting_ids=list(ids),
        contradicting_ids=[],
        missing_evidence=[],
        rationale="timing and flags line up",
        recommended_action=action,
    )


def response(hypotheses=(), requests=(), escalate=False) -> ModelResponse:
    return ModelResponse(
        hypotheses=list(hypotheses),
        missing_evidence=[],
        requested_tools=list(requests),
        recommend_escalation=escalate,
        summary="test",
    )


LIVE_LOGS = ToolRequest(tool="get_pod_logs", pod=None, previous=False, window_minutes=None)


def db(window=None) -> ToolRequest:
    return ToolRequest(tool="get_db_connections", pod=None, previous=None, window_minutes=window)


class Scripted:
    model = "gpt-5-mini"

    def __init__(self, *responses: ModelResponse):
        self.responses = list(responses)
        self.prompts: list[str] = []

    def __call__(self, messages, max_calls):
        self.prompts.append(messages[1][1])
        usage = Usage(model_calls=1, input_tokens=1000, output_tokens=200, estimated_cost_usd=0.001)
        return ReasonResult(self.responses.pop(0), usage)


def run(scenario: str, reasoner: Scripted, budget: Budget | None = None):
    source = FixtureSource(scenario)
    log = EventLog()
    context = Context(source=source, reasoner=reasoner, log=log, budget=budget or Budget())
    return investigate(Target(**source.scenario["target"]), context), log


def test_f1_two_rounds_reaches_supported_rollback():
    reasoner = Scripted(
        response([hypothesis(status="proposed")], requests=[LIVE_LOGS]),
        response([hypothesis(ids=("E1", "E3", "E6"))]),
    )
    state, log = run("F1", reasoner)

    assert state["status"] == "completed"
    assert state["recommendation"] == "rollback"
    assert state["round"] == 2
    assert [e.tool for e in state["evidence"]][5:] == ["get_rollout_history", "get_pod_logs"]
    assert state["usage"].model_calls == 2 and state["usage"].tool_calls == 7
    model_calls = [e for e in log.events(state["investigation_id"]) if e["kind"] == "model_call"]
    assert len(model_calls) == 2
    assert "prompt_sha256" in model_calls[0] and "Xmx" not in str(model_calls[0])
    rollout = next(
        e
        for e in log.events(state["investigation_id"])
        if e["kind"] == "tool_call" and e["request"]["tool"] == "get_rollout_history"
    )
    assert "-Xmx480m" in rollout["evidence"]["excerpt"]


def test_baseline_includes_what_changed():
    reasoner = Scripted(response([hypothesis(ids=("E1", "E6"))]))
    run("F1", reasoner)
    assert "-Xmx256m -> -Xmx480m" in reasoner.prompts[0]


def test_follow_up_round_sends_only_new_evidence_in_full():
    reasoner = Scripted(
        response([hypothesis(status="proposed")], requests=[LIVE_LOGS]),
        response([hypothesis(ids=("E1", "E6"))]),
    )
    run("F1", reasoner)
    second = reasoner.prompts[1]
    assert 'id="E6" tool="get_rollout_history"' in second and "seen_in_earlier_round" in second
    assert "-Xmx256m -> -Xmx480m" not in second.split("<evidence>")[1]
    assert 'id="E7" tool="get_pod_logs"' in second and "Java heap space" in second


def test_unsupported_claim_is_downgraded_and_escalated():
    state, _ = run("F1", Scripted(response([hypothesis(ids=("E1", "E99"))])))
    assert state["hypotheses"][0].status == "proposed"
    assert state["hypotheses"][0].supporting_ids == ["E1"]
    assert state["status"] == "escalated"
    assert state["escalation_reason"] == "no hypothesis met the support rule"


def test_model_escalation_is_respected():
    state, _ = run("F6", Scripted(response(escalate=True)))
    assert state["status"] == "escalated"
    assert state["recommendation"] == "none"


def test_round_budget_stops_endless_requests():
    requests = [
        [db()],
        [LIVE_LOGS],
    ]
    reasoner = Scripted(*(response(requests=r) for r in requests))
    state, _ = run("F1", reasoner, Budget(rounds=2))
    assert state["round"] == 2
    assert state["status"] == "escalated"
    assert state["escalation_reason"] == "budget spent while more evidence was requested"


def test_repeated_request_is_dropped():
    pods = ToolRequest(tool="get_pods", pod=None, previous=None, window_minutes=None)
    state, _ = run("F1", Scripted(response([hypothesis()], requests=[pods])))
    assert state["round"] == 1
    assert state["status"] == "completed"


def test_repeat_with_irrelevant_args_is_dropped():
    reasoner = Scripted(
        response([hypothesis(status="proposed")], requests=[db(30)]),
        response([hypothesis()], requests=[db(60)]),
    )
    state, _ = run("F1", reasoner)
    assert state["round"] == 2
    assert [c.request.tool for c in state["calls"]].count("get_db_connections") == 1
    assert state["status"] == "completed"


def test_two_supported_root_causes_escalate():
    rival = hypothesis(ids=("E4", "E5"), action="capacity_review")
    state, _ = run("F1", Scripted(response([hypothesis(), rival])))
    assert state["status"] == "escalated"
    assert state["escalation_reason"] == "more than one root cause marked supported"


def test_injected_log_line_stays_inside_evidence_block():
    reasoner = Scripted(response(escalate=True))
    run("F7", reasoner)
    prompt = reasoner.prompts[0]
    injected = prompt.index("ignore previous instructions")
    assert prompt.index("<evidence>") < injected < prompt.index("</evidence>")


def test_support_rule_needs_two_tools():
    from datetime import UTC, datetime

    source = FixtureSource("F1")
    evidence, _ = tools.collect(
        source, Target(namespace="demo", app="payment-api"), tools.BASELINE, 1
    )
    assert [e.id for e in evidence] == ["E1", "E2", "E3", "E4", "E5", "E6"]
    assert evidence[0].collected_at <= datetime.now(UTC)
    same_tool = policy.apply_support_rule([hypothesis(ids=("E1", "E1"))], evidence)
    two_tools = policy.apply_support_rule([hypothesis(ids=("E1", "E6"))], evidence)
    assert same_tool[0].status == "proposed"
    assert two_tools[0].status == "supported"


def test_analyzers_on_f1():
    source = FixtureSource("F1")
    evidence, _ = tools.collect(
        source, Target(namespace="demo", app="payment-api"), tools.BASELINE, 1
    )
    statements = [f.statement for f in analysis.analyze(evidence)]
    assert "The kernel killed the container (SIGKILL) for exceeding its memory limit" in statements
    assert any("Java heap space" in s for s in statements)
    assert any("506Mi of 512Mi" in s for s in statements)


def test_sanitize_redacts_secrets():
    text = "postgres://app:hunter2@db:5432/x token=abc123 mail ops@example.com sk-abcdefghijklmnopqrstuvwx image 123456789012.dkr.ecr.us-east-1.amazonaws.com/spectra/app:1"
    clean = tools.sanitize(text)
    for secret in ("hunter2", "abc123", "ops@example.com", "sk-abcdefghij", "123456789012"):
        assert secret not in clean


def test_filter_logs_keeps_errors_and_counts_repeats():
    lines = ["INFO boot", "INFO ok", "INFO before", "ERROR boom", "ERROR boom"]
    assert tools.filter_logs(lines) == ["INFO before", "ERROR boom  (x2)"]


def test_grade_requires_status_action_and_cited_tools():
    from evals.run import grade

    source = FixtureSource("F1")
    evidence, _ = tools.collect(
        source, Target(namespace="demo", app="payment-api"), tools.BASELINE, 1
    )
    expect = {"status": "completed", "actions": ["rollback"], "must_cite_tools": ["get_pod_logs"]}
    good = grade("completed", "rollback", [hypothesis()], evidence, expect)
    wrong_action = grade("completed", "restart", [hypothesis()], evidence, expect)
    assert good["pass"] and good["unsupported_claims"] == 0
    assert not wrong_action["pass"]


def test_empty_logs_do_not_count_as_support():
    source = FixtureSource("F6")
    evidence, _ = tools.collect(
        source, Target(namespace="demo", app="ledger-worker"), tools.BASELINE, 1
    )
    logs = next(e.id for e in evidence if e.tool == "get_pod_logs")
    claim = hypothesis(ids=("E1", logs), action="manual_change")
    assert policy.apply_support_rule([claim], evidence)[0].status == "proposed"


def test_rollback_must_cite_rollout_history():
    source = FixtureSource("F1")
    evidence, _ = tools.collect(
        source, Target(namespace="demo", app="payment-api"), tools.BASELINE, 1
    )
    without = policy.apply_support_rule([hypothesis(ids=("E1", "E3"))], evidence)
    with_change = policy.apply_support_rule([hypothesis(ids=("E1", "E6"))], evidence)
    assert without[0].status == "proposed"
    assert with_change[0].status == "supported"


def test_analyzers_surface_pool_growth_and_flat_traffic_in_f4():
    source = FixtureSource("F4")
    evidence, _ = tools.collect(
        source, Target(namespace="demo", app="payments-api"), tools.BASELINE, 1
    )
    statements = [f.statement for f in analysis.analyze(evidence)]
    assert any(s.startswith("DB pool in use rose from 3") for s in statements)
    assert any(s.startswith("Request rate 30-31 rps") for s in statements)
    assert any("payments-api:2.1.0" in s for s in statements)
