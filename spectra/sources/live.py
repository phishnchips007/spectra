"""Read-only evidence from the demo cluster: Kubernetes API, Prometheus, and Postgres.

Configured by SPECTRA_KUBECONFIG, SPECTRA_PROMETHEUS_URL, and SPECTRA_POSTGRES_DSN (see deploy/connect.sh).
Every tool returns data in the same shape as the fixture files.
"""

import os
import time
from datetime import UTC, datetime
from typing import Any

import httpx
import psycopg
from kubernetes import client, config
from kubernetes.client.exceptions import ApiException

from spectra.models import Target, ToolRequest, ToolResult

MAX_EVENTS = 30
LOG_TAIL = 500
METRIC_POINTS = 12

APP_METRICS = {
    "rps": 'sum(rate(payments_requests_total{{app="{app}"}}[1m]))',
    "error_rate": 'sum(rate(payments_requests_total{{app="{app}",status=~"5.."}}[1m])) / sum(rate(payments_requests_total{{app="{app}"}}[1m]))',
    "p95_ms": 'histogram_quantile(0.95, sum by (le) (rate(payments_request_seconds_bucket{{app="{app}"}}[1m]))) * 1000',
    "pool_in_use": 'sum(payments_db_pool_in_use{{app="{app}"}})',
    "pool_idle": 'sum(payments_db_pool_idle{{app="{app}"}})',
    "pool_waiting": 'sum(payments_db_pool_waiting{{app="{app}"}})',
}
REVISION = "deployment.kubernetes.io/revision"
MEMORY = 'max(container_memory_working_set_bytes{{namespace="{namespace}",pod="{pod}",container!="",container!="POD"}})'


def _iso(ts: datetime | None) -> str | None:
    return ts.isoformat() if ts else None


def revision(obj: client.V1ReplicaSet | client.V1Deployment) -> int:
    return int((obj.metadata.annotations or {}).get(REVISION, 0))


def image(obj: client.V1ReplicaSet | client.V1Deployment) -> str:
    return obj.spec.template.spec.containers[0].image.rsplit("/", 1)[-1]


def pod_summary(pod: client.V1Pod) -> dict[str, Any]:
    statuses = pod.status.container_statuses or []
    waiting = next((s.state.waiting.reason for s in statuses if s.state and s.state.waiting), None)
    terminated = next(
        (s.last_state.terminated for s in statuses if s.last_state and s.last_state.terminated),
        None,
    )
    return {
        "name": pod.metadata.name,
        "phase": pod.status.phase,
        "ready": bool(statuses) and all(s.ready for s in statuses),
        "restarts": sum(s.restart_count for s in statuses),
        "waiting_reason": waiting,
        "last_terminated": {
            "reason": terminated.reason,
            "exit_code": terminated.exit_code,
            "finished_at": _iso(terminated.finished_at),
        }
        if terminated
        else None,
    }


def _env(container: client.V1Container) -> dict[str, str]:
    env = {}
    for e in container.env or []:
        if e.value_from and e.value_from.secret_key_ref:
            env[e.name] = (
                f"secret {e.value_from.secret_key_ref.name}/{e.value_from.secret_key_ref.key}"
            )
        else:
            env[e.name] = e.value or ""
    for source in container.env_from or []:
        ref = source.config_map_ref or source.secret_ref
        env[f"envFrom {'configMap' if source.config_map_ref else 'secret'}"] = ref.name
    return env


def template_view(rs: client.V1ReplicaSet) -> dict[str, Any]:
    container = rs.spec.template.spec.containers[0]
    limits = (container.resources.limits or {}) if container.resources else {}
    return {
        "image": image(rs),
        "env": _env(container),
        "args": " ".join((container.command or []) + (container.args or [])),
        "limits": dict(limits),
    }


def _diff(label: str, old: dict, new: dict, missing: str | None) -> list[str]:
    return [
        f"{label}{name}: {old.get(name, missing)} -> {new.get(name, missing)}"
        for name in sorted(old.keys() | new.keys())
        if old.get(name) != new.get(name)
    ]


def template_changes(old: dict[str, Any], new: dict[str, Any]) -> list[str]:
    changes = []
    if old["image"] != new["image"]:
        changes.append(f"image: {old['image']} -> {new['image']}")
    changes += _diff("env ", old["env"], new["env"], "(unset)")
    if old["args"] != new["args"]:
        changes.append(f"command: {old['args']} -> {new['args']}")
    return changes + _diff("limits.", old["limits"], new["limits"], None)


def rollout_revisions(replicasets: list[client.V1ReplicaSet]) -> list[dict[str, Any]]:
    revisions, previous = [], None
    for rs in sorted(replicasets, key=revision):
        view = template_view(rs)
        revisions.append(
            {
                "revision": revision(rs),
                "time": _iso(rs.metadata.creation_timestamp),
                "image": view["image"],
                "change_cause": (rs.metadata.annotations or {}).get("kubernetes.io/change-cause"),
                "changes": template_changes(previous, view) if previous else [],
            }
        )
        previous = view
    return revisions


class LiveSource:
    def __init__(self):
        config.load_kube_config(os.environ["SPECTRA_KUBECONFIG"])
        self.core = client.CoreV1Api()
        self.apps = client.AppsV1Api()
        self.prometheus = httpx.Client(base_url=os.environ["SPECTRA_PROMETHEUS_URL"], timeout=10)
        self.postgres_dsn = os.environ["SPECTRA_POSTGRES_DSN"]

    def fetch(self, target: Target, request: ToolRequest) -> ToolResult:
        try:
            return getattr(self, request.tool)(target, request)
        except ApiException as exc:
            status = "not_found" if exc.status == 404 else "error"
            return ToolResult(
                status=status, error_message=f"Kubernetes API {exc.status}: {exc.reason}"
            )
        except (httpx.HTTPError, psycopg.Error) as exc:
            return ToolResult(status="error", error_message=f"{type(exc).__name__}: {exc}")

    def _ok(self, source: str, data: dict[str, Any]) -> ToolResult:
        return ToolResult(status="ok", source=source, data=data, observed_at=datetime.now(UTC))

    def _pods(self, target: Target) -> list[client.V1Pod]:
        return self.core.list_namespaced_pod(
            target.namespace, label_selector=f"app={target.app}"
        ).items

    def _pick_pod(self, target: Target, name: str | None) -> client.V1Pod | None:
        pods = self._pods(target)
        if name:
            return next((p for p in pods if p.metadata.name == name), None)

        def worst(p: client.V1Pod) -> tuple[bool, int]:
            summary = pod_summary(p)
            return not summary["ready"], summary["restarts"]

        return max(pods, key=worst, default=None)

    def get_pods(self, target: Target, _: ToolRequest) -> ToolResult:
        pods = self._pods(target)
        if not pods:
            return ToolResult(status="not_found", error_message=f"no pods with app={target.app}")
        return self._ok("kubernetes", {"pods": [pod_summary(p) for p in pods]})

    def get_pod_logs(self, target: Target, request: ToolRequest) -> ToolResult:
        pod = self._pick_pod(target, request.pod)
        if pod is None:
            return ToolResult(status="not_found", error_message="no matching pod")
        previous = bool(request.previous) and pod_summary(pod)["restarts"] > 0
        text = self.core.read_namespaced_pod_log(
            pod.metadata.name, target.namespace, previous=previous, tail_lines=LOG_TAIL
        )
        return self._ok(
            "kubernetes",
            {"pod": pod.metadata.name, "previous": previous, "lines": text.splitlines()},
        )

    def get_events(self, target: Target, _: ToolRequest) -> ToolResult:
        def when(e: client.CoreV1Event) -> datetime:
            return e.last_timestamp or e.event_time or e.metadata.creation_timestamp

        events = [
            e
            for e in self.core.list_namespaced_event(target.namespace).items
            if e.involved_object.name.startswith(target.app)
        ]
        events.sort(key=when, reverse=True)
        return self._ok(
            "kubernetes",
            {
                "events": [
                    {
                        "time": _iso(when(e)),
                        "type": e.type,
                        "reason": e.reason,
                        "object": f"{e.involved_object.kind.lower()}/{e.involved_object.name}",
                        "message": e.message,
                    }
                    for e in events[:MAX_EVENTS]
                ]
            },
        )

    def get_rollout_history(self, target: Target, _: ToolRequest) -> ToolResult:
        replicasets = self.apps.list_namespaced_replica_set(
            target.namespace, label_selector=f"app={target.app}"
        ).items
        if not replicasets:
            return ToolResult(status="not_found", error_message=f"no ReplicaSets for {target.app}")
        return self._ok(
            "kubernetes", {"deployment": target.app, "revisions": rollout_revisions(replicasets)}
        )

    def _range(
        self, query: str, minutes: int, end: float | None = None
    ) -> list[tuple[float, float]]:
        end = end or time.time()
        response = self.prometheus.get(
            "/api/v1/query_range",
            params={
                "query": query,
                "start": end - minutes * 60,
                "end": end,
                "step": max(minutes * 60 // METRIC_POINTS, 15),
            },
        )
        response.raise_for_status()
        result = response.json()["data"]["result"]
        return [(float(t), float(v)) for t, v in result[0]["values"]] if result else []

    def get_resource_usage(self, target: Target, request: ToolRequest) -> ToolResult:
        pod = self._pick_pod(target, request.pod)
        if pod is None:
            return ToolResult(status="not_found", error_message="no matching pod")
        name = pod.metadata.name
        series = self._range(
            MEMORY.format(namespace=target.namespace, pod=name), request.window_minutes or 30
        )
        if not series:
            return ToolResult(status="not_found", error_message=f"no memory series for {name}")
        resources = pod.spec.containers[0].resources

        def mib(quantity: str | None) -> int | None:
            return (
                int(quantity.removesuffix("Mi")) if quantity and quantity.endswith("Mi") else None
            )

        return self._ok(
            "prometheus",
            {
                "pod": name,
                "limit_mib": mib((resources.limits or {}).get("memory")),
                "request_mib": mib((resources.requests or {}).get("memory")),
                "samples": [
                    {"t": datetime.fromtimestamp(t, UTC).isoformat(), "mib": round(v / 2**20)}
                    for t, v in series
                ],
            },
        )

    def get_app_metrics(self, target: Target, request: ToolRequest) -> ToolResult:
        minutes = request.window_minutes or 30
        end = time.time()  # one end time for every query, so the series share timestamps
        series = {
            name: dict(self._range(q.format(app=target.app), minutes, end))
            for name, q in APP_METRICS.items()
        }
        stamps = sorted(series["rps"])
        if not stamps:
            return ToolResult(
                status="not_found", error_message=f"no request metrics for {target.app}"
            )

        def value(name: str, t: float, digits: int) -> float:
            v = series[name].get(t, 0.0)
            return 0.0 if v != v else round(v, digits)  # a missing count means none happened

        def p95(t: float) -> int | None:
            v = series["p95_ms"].get(t)
            return None if v is None or v != v else round(v)  # no latency data is not zero latency

        samples = [
            {
                "t": datetime.fromtimestamp(t, UTC).isoformat(),
                "rps": value("rps", t, 1),
                "error_rate": value("error_rate", t, 3),
                "p95_ms": p95(t),
                "pool_in_use": int(value("pool_in_use", t, 0)),
                "pool_idle": int(value("pool_idle", t, 0)),
                "pool_waiting": int(value("pool_waiting", t, 0)),
            }
            for t in stamps
        ]
        return self._ok("prometheus", {"window_minutes": minutes, "samples": samples})

    def get_db_connections(self, target: Target, _: ToolRequest) -> ToolResult:
        others = "backend_type = 'client backend' AND pid <> pg_backend_pid()"
        with psycopg.connect(self.postgres_dsn, connect_timeout=5) as conn:
            by_state = dict(
                conn.execute(
                    f"SELECT coalesce(state, 'unknown'), count(*) FROM pg_stat_activity WHERE {others} GROUP BY 1"
                ).fetchall()
            )
            by_app = dict(
                conn.execute(
                    f"SELECT coalesce(nullif(application_name, ''), usename), count(*) FROM pg_stat_activity WHERE {others} GROUP BY 1"
                ).fetchall()
            )
            oldest = conn.execute(
                "SELECT coalesce(extract(epoch FROM max(now() - state_change))::int, 0) FROM pg_stat_activity WHERE state = 'idle in transaction'"
            ).fetchone()[0]
            max_connections = int(conn.execute("SHOW max_connections").fetchone()[0])
            database = conn.info.dbname
        return self._ok(
            "postgres",
            {
                "database": database,
                "max_connections": max_connections,
                "by_state": by_state,
                "by_application": by_app,
                "oldest_idle_in_transaction_seconds": oldest,
            },
        )
