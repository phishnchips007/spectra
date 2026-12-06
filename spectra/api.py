"""HTTP API for the web UI. Run: uv run --env-file .env uvicorn spectra.api:app --port 8000

Environment:
  SPECTRA_PASSCODE           required for anything that costs money or touches the cluster
  SPECTRA_KUBECONFIG, SPECTRA_PROMETHEUS_URL, SPECTRA_POSTGRES_DSN   live mode (read-only, see deploy/connect.sh)
  SPECTRA_FAULTS_ENABLED=true, SPECTRA_REGISTRY, SPECTRA_OPERATOR_KUBECONFIG   the "Break it" button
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
from spectra.sources.fixtures import FIXTURES_DIR, FixtureSource
from spectra.sources.live import LiveSource
from spectra.store import FINAL_KINDS, EventLog

NAMESPACE = "demo"
FAULT_TAGS = {"L1": "2.1.0", "L2": "2.2.0", "reset": "2.0.3"}
APP_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")
WEB_DIST = Path(__file__).resolve().parents[1] / "web" / "dist"

log = EventLog(os.environ.get("SPECTRA_DB", "spectra.db"))
running = threading.Lock()  # one investigation at a time keeps model spend predictable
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
        investigate(
            target, Context(source=source, reasoner=OpenAIReasoner(), log=log), investigation_id
        )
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
                if event["kind"] in FINAL_KINDS:
                    return
            await asyncio.sleep(0.5)

    return StreamingResponse(
        events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"}
    )


if WEB_DIST.is_dir():
    app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="web")
