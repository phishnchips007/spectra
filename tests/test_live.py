from datetime import UTC, datetime

from kubernetes import client

from spectra.sources.live import pod_summary, rollout_revisions


def replicaset(revision: int, image: str, env: dict[str, str], memory: str) -> client.V1ReplicaSet:
    container = client.V1Container(
        name="payments-api",
        image=f"123.dkr.ecr.us-east-1.amazonaws.com/spectra/{image}",
        env=[client.V1EnvVar(name=k, value=v) for k, v in env.items()],
        resources=client.V1ResourceRequirements(limits={"memory": memory}),
    )
    return client.V1ReplicaSet(
        metadata=client.V1ObjectMeta(
            annotations={"deployment.kubernetes.io/revision": str(revision)},
            creation_timestamp=datetime(2026, 12, 6, 13, revision, tzinfo=UTC),
        ),
        spec=client.V1ReplicaSetSpec(
            selector=client.V1LabelSelector(),
            template=client.V1PodTemplateSpec(spec=client.V1PodSpec(containers=[container])),
        ),
    )


def test_rollout_revisions_diff_consecutive_templates():
    revisions = rollout_revisions(
        [
            replicaset(2, "payments-api:2.1.0", {"POOL_SIZE": "20"}, "256Mi"),
            replicaset(1, "payments-api:2.0.3", {"POOL_SIZE": "10"}, "256Mi"),
        ]
    )
    assert [r["revision"] for r in revisions] == [1, 2]
    assert revisions[0]["changes"] == []
    assert revisions[1]["changes"] == [
        "image: payments-api:2.0.3 -> payments-api:2.1.0",
        "env POOL_SIZE: 10 -> 20",
    ]


def test_pod_summary_reads_oom_kill():
    status = client.V1ContainerStatus(
        name="payments-api",
        image="x",
        image_id="x",
        ready=False,
        restart_count=4,
        state=client.V1ContainerState(
            waiting=client.V1ContainerStateWaiting(reason="CrashLoopBackOff")
        ),
        last_state=client.V1ContainerState(
            terminated=client.V1ContainerStateTerminated(exit_code=137, reason="OOMKilled")
        ),
    )
    pod = client.V1Pod(
        metadata=client.V1ObjectMeta(name="payments-api-1"),
        status=client.V1PodStatus(phase="Running", container_statuses=[status]),
    )
    summary = pod_summary(pod)
    assert summary["waiting_reason"] == "CrashLoopBackOff"
    assert summary["last_terminated"]["exit_code"] == 137
    assert summary["restarts"] == 4 and not summary["ready"]
