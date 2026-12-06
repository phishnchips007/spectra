import json
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from spectra import api
from spectra.models import Hypothesis, ModelResponse, Target, Usage
from spectra.reasoner import ReasonResult
from spectra.remediation import propose, refusal
from spectra.sources.fixtures import FixtureSource
from spectra.store import EventLog
from spectra.verify import Sample, evaluate

PASSCODE = {"X-Spectra-Passcode": "correct-horse"}


def sample(**overrides) -> Sample:
    healthy = dict(
        at=datetime.now(UTC),
        ready=2,
        desired=2,
        restarts=0,
        crashing=False,
        error_rate=0.002,
        p95_ms=120,
        db_connections=6,
        db_max=100,
        memory_share=0.45,
        functional_ok=True,
        ledger="abc",
    )
    return Sample(**{**healthy, **overrides})


def test_healthy_window_is_recovered():
    result = evaluate([sample(), sample()], baseline_ledger="abc")
    assert result.status == "recovered"
    assert all(c.passed for c in result.checks)


def test_growing_connections_are_not_recovered():
    result = evaluate([sample(db_connections=6), sample(db_connections=30)], baseline_ledger="abc")
    assert result.status == "not_recovered"
    connections = next(c for c in result.checks if c.name == "Database connections")
    assert connections.passed is False and connections.measured == "30 of 100, was 6"


def test_changed_ledger_or_new_restarts_fail():
    assert (
        evaluate([sample(), sample(ledger="tampered")], baseline_ledger="abc").status
        == "not_recovered"
    )
    assert (
        evaluate([sample(restarts=0), sample(restarts=2)], baseline_ledger="abc").status
        == "not_recovered"
    )


def test_missing_metrics_are_inconclusive_not_a_pass():
    result = evaluate([sample(error_rate=None, p95_ms=None)], baseline_ledger="abc")
    assert result.status == "inconclusive"
    assert next(c for c in result.checks if c.name == "Error rate").measured == "no data"


def hypothesis(action="rollback") -> Hypothesis:
    return Hypothesis(
        statement="v2.1.0 leaks a connection on every failed payment",
        status="supported",
        supporting_ids=["E5", "E6"],
        contradicting_ids=[],
        missing_evidence=[],
        rationale="pool fills only after the release",
        recommended_action=action,
    )


def test_fixtures_and_non_allowlisted_actions_get_no_proposal():
    live = Target(namespace="demo", app="payments-api")
    assert propose(live, "completed", [hypothesis()]).action == "rollback"
    assert (
        propose(
            Target(namespace="demo", app="payments-api", scenario="F4"), "completed", [hypothesis()]
        )
        is None
    )
    assert propose(live, "escalated", [hypothesis()]) is None
    assert propose(live, "completed", [hypothesis("capacity_review")]) is None


def test_refused_unless_enabled_and_allowlisted(monkeypatch):
    proposal = propose(Target(namespace="demo", app="payments-api"), "completed", [hypothesis()])
    monkeypatch.delenv("SPECTRA_REMEDIATION_ENABLED", raising=False)
    assert refusal(proposal) == "remediation is disabled outside the demo environment"
    monkeypatch.setenv("SPECTRA_REMEDIATION_ENABLED", "true")
    assert refusal(proposal) is None
    assert "allowlist" in refusal(proposal.model_copy(update={"namespace": "prod"}))


class Supports:
    model = "gpt-5-mini"

    def __init__(self, *_):
        pass

    def __call__(self, messages, max_calls):
        response = ModelResponse(
            hypotheses=[hypothesis()],
            missing_evidence=[],
            requested_tools=[],
            recommend_escalation=False,
            summary="leak",
        )
        return ReasonResult(
            response,
            Usage(model_calls=1, input_tokens=900, output_tokens=100, estimated_cost_usd=0.001),
        )


class FakeSampler:
    def __init__(self, target):
        pass

    def ledger(self):
        return "abc"

    def wait_for_rollout(self):
        return True

    def __call__(self):
        return sample()


@pytest.fixture
def live(monkeypatch):
    """A 'live' payments-api backed by the F4 recording, with the cluster writer replaced by a spy."""
    monkeypatch.setenv("SPECTRA_PASSCODE", "correct-horse")
    monkeypatch.setenv("SPECTRA_KUBECONFIG", "unused")
    monkeypatch.setenv("SPECTRA_REMEDIATOR_KUBECONFIG", "unused")
    monkeypatch.setenv("SPECTRA_VERIFY_SECONDS", "0")
    monkeypatch.setattr(api, "log", EventLog())
    monkeypatch.setattr(api, "OpenAIReasoner", Supports)
    monkeypatch.setattr(api, "LiveSource", lambda: FixtureSource("F4"))
    monkeypatch.setattr(api, "LiveSampler", FakeSampler)
    monkeypatch.setattr(api.config, "new_client_from_config", lambda *_: None)
    executed = []
    monkeypatch.setattr(
        api, "execute", lambda writer, proposal: executed.append(proposal) or {"to_revision": 14}
    )
    http = TestClient(api.app)
    investigation_id = http.post(
        "/api/investigations", json={"app": "payments-api"}, headers=PASSCODE
    ).json()["id"]
    kinds = stream_kinds(http, investigation_id)
    assert kinds[-1] == "proposed"
    return http, investigation_id, executed


def stream_kinds(http, investigation_id, until=("proposed",)):
    kinds = []
    with http.stream("GET", f"/api/investigations/{investigation_id}/events") as response:
        for line in response.iter_lines():
            if line.startswith("data: "):
                kinds.append(json.loads(line[6:])["kind"])
                if kinds[-1] in until:
                    break
    return kinds


def test_rejection_changes_nothing(live):
    http, investigation_id, executed = live
    assert (
        http.post(
            f"/api/investigations/{investigation_id}/approval",
            json={"decision": "reject"},
            headers=PASSCODE,
        ).status_code
        == 200
    )
    assert executed == []
    assert stream_kinds(http, investigation_id, until=("closed",))[-1] == "closed"
    assert (
        http.post(
            f"/api/investigations/{investigation_id}/approval",
            json={"decision": "approve"},
            headers=PASSCODE,
        ).status_code
        == 409
    )


def test_approval_is_refused_while_remediation_is_disabled(live, monkeypatch):
    http, investigation_id, executed = live
    monkeypatch.delenv("SPECTRA_REMEDIATION_ENABLED", raising=False)
    response = http.post(
        f"/api/investigations/{investigation_id}/approval",
        json={"decision": "approve"},
        headers=PASSCODE,
    )
    assert response.status_code == 403
    assert executed == []


def test_approved_fix_runs_once_and_is_verified(live, monkeypatch):
    http, investigation_id, executed = live
    monkeypatch.setenv("SPECTRA_REMEDIATION_ENABLED", "true")
    response = http.post(
        f"/api/investigations/{investigation_id}/approval",
        json={"decision": "approve"},
        headers=PASSCODE,
    )
    assert response.status_code == 200
    kinds = stream_kinds(http, investigation_id, until=("verified", "failed"))
    assert kinds[-3:] == ["executed", "verification", "verified"]
    assert len(executed) == 1 and executed[0].action == "rollback"
    (entry,) = http.get("/api/investigations").json()
    assert entry["status"] == "completed" and entry["fix"] == "recovered"


def test_approval_needs_the_passcode(live):
    http, investigation_id, _ = live
    assert (
        http.post(
            f"/api/investigations/{investigation_id}/approval", json={"decision": "approve"}
        ).status_code
        == 401
    )
