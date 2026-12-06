import json

import pytest
from fastapi.testclient import TestClient

from spectra import api
from spectra.models import ModelResponse, Usage
from spectra.reasoner import ReasonResult
from spectra.store import EventLog


class Escalates:
    model = "gpt-5-mini"

    def __init__(self, *_):
        pass

    def __call__(self, messages, max_calls):
        response = ModelResponse(
            hypotheses=[],
            missing_evidence=["metrics"],
            requested_tools=[],
            recommend_escalation=True,
            summary="not enough evidence",
        )
        return ReasonResult(
            response,
            Usage(model_calls=1, input_tokens=900, output_tokens=100, estimated_cost_usd=0.001),
        )


@pytest.fixture
def http(monkeypatch):
    monkeypatch.setenv("SPECTRA_PASSCODE", "correct-horse")
    monkeypatch.setattr(api, "log", EventLog())
    monkeypatch.setattr(api, "OpenAIReasoner", Escalates)
    return TestClient(api.app)


def test_actions_need_the_passcode(http):
    assert http.post("/api/investigations", json={"fixture": "F6"}).status_code == 401
    wrong = {"X-Spectra-Passcode": "nope"}
    assert (
        http.post("/api/investigations", json={"fixture": "F6"}, headers=wrong).status_code == 401
    )
    assert http.post("/api/faults/L1", headers=wrong).status_code == 401


def test_faults_are_disabled_by_default(http):
    response = http.post("/api/faults/L1", headers={"X-Spectra-Passcode": "correct-horse"})
    assert response.status_code == 403


def test_start_rejects_bad_targets(http):
    headers = {"X-Spectra-Passcode": "correct-horse"}
    assert (
        http.post("/api/investigations", json={"fixture": "../etc"}, headers=headers).status_code
        == 422
    )
    assert (
        http.post("/api/investigations", json={"app": "Bad Name"}, headers=headers).status_code
        == 422
    )
    assert http.post("/api/investigations", json={}, headers=headers).status_code == 422


def test_investigation_streams_to_the_end_and_lands_in_history(http):
    started = http.post(
        "/api/investigations",
        json={"fixture": "F6"},
        headers={"X-Spectra-Passcode": "correct-horse"},
    )
    assert started.status_code == 202
    investigation_id = started.json()["id"]

    with http.stream("GET", f"/api/investigations/{investigation_id}/events") as response:
        kinds = [
            json.loads(line[6:])["kind"]
            for line in response.iter_lines()
            if line.startswith("data: ")
        ]
    assert kinds[0] == "started" and kinds[-1] == "escalated"

    (entry,) = http.get("/api/investigations").json()
    assert entry["id"] == investigation_id and entry["status"] == "escalated"
    assert entry["target"]["scenario"] == "F6"


def test_only_one_investigation_at_a_time(http):
    assert api.running.acquire(blocking=False)
    try:
        response = http.post(
            "/api/investigations",
            json={"fixture": "F6"},
            headers={"X-Spectra-Passcode": "correct-horse"},
        )
        assert response.status_code == 409
    finally:
        api.running.release()
