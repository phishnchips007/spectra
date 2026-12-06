"""Allowlisted fixes. Spectra proposes; a person approves; this module runs exactly what was approved.

Gates, all checked by code before anything changes:
  1. SPECTRA_REMEDIATION_ENABLED=true
  2. the namespace is on the remediation allowlist
  3. the proposal came from a supported hypothesis on a live target (fixtures only recommend)
  4. an engineer approved this exact proposal
The executor runs with its own identity (SPECTRA_REMEDIATOR_KUBECONFIG), which can patch deployments in the
demo namespace and nothing else.
"""

import os
from datetime import UTC, datetime
from typing import Literal

from kubernetes import client
from pydantic import BaseModel

from spectra.models import Hypothesis, Target

ALLOWED_NAMESPACES = {"demo"}
REVISION = "deployment.kubernetes.io/revision"


class Proposal(BaseModel):
    action: Literal["rollback", "restart"]
    namespace: str
    deployment: str
    hypothesis: str
    evidence_ids: list[str]
    why: str


WHY = {
    "rollback": "The supported cause is a change in the latest release, so reverting that release removes the cause itself instead of easing the symptoms.",
    "restart": "Restarting clears a bad runtime state. It is a mitigation, not a fix: if the cause is in the code or config, it will come back.",
}


def propose(target: Target, status: str, hypotheses: list[Hypothesis]) -> Proposal | None:
    """A proposal only for a supported root cause on a live target whose recommended action is allowlisted."""
    supported = [h for h in hypotheses if h.status == "supported"]
    if target.scenario or status != "completed" or len(supported) != 1:
        return None
    h = supported[0]
    if h.recommended_action not in WHY:
        return None
    return Proposal(
        action=h.recommended_action,
        namespace=target.namespace,
        deployment=target.app,
        hypothesis=h.statement,
        evidence_ids=h.supporting_ids,
        why=WHY[h.recommended_action],
    )


def refusal(proposal: Proposal) -> str | None:
    """Why this proposal may not run, or None when every gate is open."""
    if os.environ.get("SPECTRA_REMEDIATION_ENABLED") != "true":
        return "remediation is disabled outside the demo environment"
    if proposal.namespace not in ALLOWED_NAMESPACES:
        return f"namespace {proposal.namespace} is not on the remediation allowlist"
    return None


def _revision(obj) -> int:
    return int((obj.metadata.annotations or {}).get(REVISION, 0))


def rollback(apps: client.AppsV1Api, namespace: str, deployment: str) -> dict:
    """What `kubectl rollout undo` does: put the previous revision's pod template back."""
    current = apps.read_namespaced_deployment(deployment, namespace)
    selector = ",".join(f"{k}={v}" for k, v in current.spec.selector.match_labels.items())
    replicasets = apps.list_namespaced_replica_set(namespace, label_selector=selector).items
    older = [rs for rs in replicasets if _revision(rs) < _revision(current)]
    if not older:
        raise RuntimeError(f"{deployment} has no earlier revision to roll back to")
    previous = max(older, key=_revision)
    template = client.ApiClient().sanitize_for_serialization(previous.spec.template)
    template["metadata"]["labels"].pop("pod-template-hash", None)
    image = previous.spec.template.spec.containers[0].image.rsplit("/", 1)[-1]
    apps.patch_namespaced_deployment(
        deployment,
        namespace,
        [
            {"op": "replace", "path": "/spec/template", "value": template},
            {
                "op": "add",
                "path": "/metadata/annotations/kubernetes.io~1change-cause",
                "value": f"spectra rollback to revision {_revision(previous)} ({image})",
            },
        ],
    )
    return {
        "from_revision": _revision(current),
        "to_revision": _revision(previous),
        "from_image": current.spec.template.spec.containers[0].image.rsplit("/", 1)[-1],
        "to_image": image,
    }


def restart(apps: client.AppsV1Api, namespace: str, deployment: str) -> dict:
    now = datetime.now(UTC).isoformat()
    apps.patch_namespaced_deployment(
        deployment,
        namespace,
        {
            "spec": {
                "template": {
                    "metadata": {"annotations": {"kubectl.kubernetes.io/restartedAt": now}}
                }
            }
        },
    )
    return {"restarted_at": now}


def execute(apps: client.AppsV1Api, proposal: Proposal) -> dict:
    blocked = refusal(proposal)
    if blocked:
        raise PermissionError(blocked)
    action = rollback if proposal.action == "rollback" else restart
    return action(apps, proposal.namespace, proposal.deployment)
