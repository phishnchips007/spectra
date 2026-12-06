"""HTTP API for the web UI. Run: uv run --env-file .env uvicorn spectra.api:app --host 127.0.0.1 --port 8000

Environment:
  SPECTRA_PASSCODE           required for anything that costs money or touches the cluster
  SPECTRA_KUBECONFIG, SPECTRA_PROMETHEUS_URL, SPECTRA_POSTGRES_DSN   live mode (read-only, see deploy/connect.sh)
  SPECTRA_FAULTS_ENABLED=true, SPECTRA_REGISTRY, SPECTRA_OPERATOR_KUBECONFIG   the "Break it" button
  SPECTRA_REMEDIATION_ENABLED=true, SPECTRA_REMEDIATOR_KUBECONFIG, SPECTRA_APP_URL   approved fixes and verification
  SPECTRA_VERIFY_SECONDS (default 180)   how long recovery is watched after a fix
"""

import asyncio
import hmac
import json
import os
import re
import threading
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from kubernetes import client, config
from pydantic import BaseModel, model_validator

from spectra.graph import Context, investigate, new_investigation_id
from spectra.models import Target
from spectra.reasoner import OpenAIReasoner
from spectra.remediation import Proposal, execute, propose, refusal
from spectra.sources.fixtures import FIXTURES_DIR, FixtureSource
from spectra.sources.live import LiveSource
from spectra.store import TERMINAL_KINDS, EventLog
from spectra.verify import LiveSampler, watch

NAMESPACE = "demo"
FAULT_TAGS = {"L1": "2.1.0", "L2": "2.2.0", "reset": "2.0.3"}
APP_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")
WEB_DIST = Path(__file__).resolve().parents[1] / "web" / "dist"

log = EventLog(os.environ.get("SPECTRA_DB", "spectra.db"))
running = (
    threading.Lock()
)  # one investigation or fix at a time keeps spend and cluster changes predictable
VERIFY_INTERVAL_S = 15
app = FastAPI(title="Spectra")


def live_enabled() -> bool:
    return "SPECTRA_KUBECONFIG" in os.environ


def require_passcode(x_spectra_passcode: str = Header(default="")) -> None:
    expected = os.environ.get("SPECTRA_PASSCODE", "")
    if not expected or not hmac.compare_digest(x_spectra_passcode.encode(), expected.encode()):
        raise HTTPException(401, "a valid passcode is required")


class StartRequest(BaseModel):
    app: str | None = None
    fixture: str | None = None

    @model_validator(mode="after")
    def one_target(self) -> "StartRequest":
        if (self.app is None) == (self.fixture is None):
            raise ValueError("give exactly one of app or fixture")
        if self.app is not None and not APP_NAME.match(self.app):
            raise ValueError("invalid app name")
        if self.fixture is not None and not (FIXTURES_DIR / f"{self.fixture}.json").is_file():
            raise ValueError("unknown fixture")
        return self


@app.get("/api/health")
def health() -> dict:
    return {
        "live": live_enabled(),
        "faults": os.environ.get("SPECTRA_FAULTS_ENABLED") == "true",
        "fixtures": sorted(p.stem for p in FIXTURES_DIR.glob("F*.json")),
    }


@app.get("/api/services")
def services() -> list[dict]:
    if not live_enabled():
        raise HTTPException(503, "live mode is not configured")
    config.load_kube_config(os.environ["SPECTRA_KUBECONFIG"])
    deployments = client.AppsV1Api().list_namespaced_deployment(NAMESPACE).items
    return [
        {
            "name": d.metadata.name,
            "version": d.spec.template.spec.containers[0].image.rsplit(":", 1)[-1],
            "desired": d.spec.replicas or 0,
            "ready": d.status.ready_replicas or 0,
            "updating": (d.status.updated_replicas or 0) < (d.spec.replicas or 0),
        }
        for d in sorted(deployments, key=lambda d: d.metadata.name)
    ]


@app.post("/api/faults/{scenario}", dependencies=[Depends(require_passcode)])
def inject_fault(scenario: Literal["L1", "L2", "reset"]) -> dict:
    if os.environ.get("SPECTRA_FAULTS_ENABLED") != "true":
        raise HTTPException(403, "fault injection is disabled outside the demo environment")
    tag = FAULT_TAGS[scenario]
    api = client.AppsV1Api(
        config.new_client_from_config(os.environ.get("SPECTRA_OPERATOR_KUBECONFIG"))
    )
    image = f"{os.environ['SPECTRA_REGISTRY']}/spectra/payments-api:{tag}"
    api.patch_namespaced_deployment(
        "payments-api",
        NAMESPACE,
        {
            "metadata": {"annotations": {"kubernetes.io/change-cause": f"ship payments-api {tag}"}},
            "spec": {
                "template": {"spec": {"containers": [{"name": "payments-api", "image": image}]}}
            },
        },
    )
    return {"scenario": scenario, "version": tag}


def _run(investigation_id: str, target: Target, request: StartRequest) -> None:
    try:
        source = FixtureSource(request.fixture) if request.fixture else LiveSource()
        state = investigate(
            target, Context(source=source, reasoner=OpenAIReasoner(), log=log), investigation_id
        )
        proposal = propose(state["target"], state["status"], state["hypotheses"])
        if proposal:
            log.record(investigation_id, "remediation", "proposed", proposal.model_dump())
        elif state["status"] == "completed":
            reason = (
                "Practice incidents recommend a fix but never run one."
                if target.scenario
                else "The recommended action is not one Spectra is allowed to run."
            )
            log.record(investigation_id, "remediation", "closed", {"reason": reason})
    except Exception as exc:  # surfaced to the UI as a failed investigation, never swallowed
        log.record(investigation_id, "api", "failed", {"error": f"{type(exc).__name__}: {exc}"})
        raise
    finally:
        running.release()


@app.post("/api/investigations", status_code=202, dependencies=[Depends(require_passcode)])
def start(request: StartRequest) -> dict:
    if request.app and not live_enabled():
        raise HTTPException(503, "live mode is not configured")
    if not running.acquire(blocking=False):
        raise HTTPException(409, "an investigation is already running")
    if request.fixture:
        target = Target(**FixtureSource(request.fixture).scenario["target"])
    else:
        target = Target(namespace=NAMESPACE, app=request.app)
    investigation_id = new_investigation_id()
    threading.Thread(target=_run, args=(investigation_id, target, request), daemon=True).start()
    return {"id": investigation_id}


class ApprovalRequest(BaseModel):
    decision: Literal["approve", "reject"]


def _remediate(investigation_id: str, proposal: Proposal) -> None:
    try:
        sampler = LiveSampler(Target(namespace=proposal.namespace, app=proposal.deployment))
        baseline = sampler.ledger()
        writer = client.AppsV1Api(
            config.new_client_from_config(os.environ["SPECTRA_REMEDIATOR_KUBECONFIG"])
        )
        log.record(investigation_id, "remediation", "executed", execute(writer, proposal))
        if not sampler.wait_for_rollout():
            log.record(
                investigation_id,
                "verify",
                "verified",
                {"status": "not_recovered", "checks": [], "reason": "the rollout did not finish"},
            )
            return
        result = watch(
            sampler,
            baseline,
            window_s=float(os.environ.get("SPECTRA_VERIFY_SECONDS", "180")),
            interval_s=VERIFY_INTERVAL_S,
            on_sample=lambda sample, partial: log.record(
                investigation_id,
                "verify",
                "verification",
                {"sample": sample.model_dump(mode="json"), **partial.model_dump()},
            ),
        )
        log.record(investigation_id, "verify", "verified", result.model_dump())
    except Exception as exc:  # surfaced to the UI as a failed fix, never swallowed
        log.record(
            investigation_id, "remediation", "fix_failed", {"error": f"{type(exc).__name__}: {exc}"}
        )
        raise
    finally:
        running.release()


@app.post(
    "/api/investigations/{investigation_id}/approval",
    dependencies=[Depends(require_passcode)],
)
def approve(investigation_id: str, request: ApprovalRequest) -> dict:
    events = log.events(investigation_id)
    kinds = [e["kind"] for e in events]
    if "proposed" not in kinds:
        raise HTTPException(404, "there is no proposed fix to decide on")
    if "approval" in kinds:
        raise HTTPException(409, "this fix was already decided")
    proposed = next(e for e in events if e["kind"] == "proposed")
    proposal = Proposal(**{k: proposed[k] for k in Proposal.model_fields})
    if request.decision == "reject":
        log.record(investigation_id, "approval", "approval", {"decision": "reject", "by": "owner"})
        log.record(
            investigation_id,
            "remediation",
            "closed",
            {"reason": "An engineer rejected the fix. Nothing in the cluster was changed."},
        )
        return {"decision": "reject"}
    blocked = refusal(proposal)
    if blocked:
        raise HTTPException(403, blocked)
    if not running.acquire(blocking=False):
        raise HTTPException(409, "another investigation or fix is running")
    log.record(investigation_id, "approval", "approval", {"decision": "approve", "by": "owner"})
    threading.Thread(target=_remediate, args=(investigation_id, proposal), daemon=True).start()
    return {"decision": "approve"}


@app.get("/api/investigations")
def history() -> list[dict]:
    return log.investigations()


@app.get("/api/investigations/{investigation_id}/events")
async def stream(investigation_id: str, request: Request) -> StreamingResponse:
    """Server-Sent Events: every event so far, then new ones as they are written, until the run ends."""
    if not re.fullmatch(r"inv-[0-9a-f]{8}", investigation_id):
        raise HTTPException(404, "unknown investigation")

    async def events():
        seq = 0
        while not await request.is_disconnected():
            batch = log.events(investigation_id, after=seq)
            for event in batch:
                seq = event["seq"]
                yield f"data: {json.dumps(event)}\n\n"
                if event["kind"] in TERMINAL_KINDS:
                    return
            await asyncio.sleep(0.5)

    return StreamingResponse(
        events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"}
    )


if WEB_DIST.is_dir():
    app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="web")
