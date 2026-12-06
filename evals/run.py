"""Run fixture scenarios against a real model and grade them. Costs money: run only with approval.

uv run --env-file .env python -m evals.run --models gpt-5-mini --runs 3 --baseline
"""

import argparse
import json
import time
from datetime import UTC, datetime
from pathlib import Path

from spectra import policy, tools
from spectra.graph import Context, investigate
from spectra.models import Evidence, Hypothesis, Target, ToolRequest, Usage
from spectra.reasoner import OpenAIReasoner, ReasonResult
from spectra.sources.fixtures import FixtureSource
from spectra.store import EventLog

SCENARIOS = ["F1", "F2", "F3", "F4", "F5", "F6", "F7"]
RESULTS = Path(__file__).parent / "results"


def grade(
    status: str, action: str, hypotheses: list[Hypothesis], evidence: list[Evidence], expect: dict
) -> dict:
    tool_of = {e.id: e.tool for e in evidence}
    supported = [h for h in hypotheses if h.status == "supported"]
    cited_tools = {tool_of.get(i) for h in supported for i in h.supporting_ids}
    checks = {
        "status": status == expect["status"],
        "action": action in expect["actions"] if expect["actions"] else action == "none",
        "cites": set(expect["must_cite_tools"]) <= cited_tools,
        "ids_valid": all(
            i in tool_of for h in hypotheses for i in h.supporting_ids + h.contradicting_ids
        ),
    }
    checks["unsupported_claims"] = sum(
        1
        for h, c in zip(supported, policy.apply_support_rule(supported, evidence), strict=True)
        if c.status != h.status
    )
    checks["pass"] = checks["status"] and checks["action"] and checks["cites"]
    return checks


def run_spectra(scenario: str, reasoner: OpenAIReasoner, log: EventLog) -> dict:
    source = FixtureSource(scenario)
    started = time.monotonic()
    state = investigate(
        Target(**source.scenario["target"]), Context(source=source, reasoner=reasoner, log=log)
    )
    return {
        **grade(
            state["status"],
            state["recommendation"],
            state["hypotheses"],
            state["evidence"],
            source.scenario["expect"],
        ),
        "rounds": state["round"],
        "seconds": round(time.monotonic() - started, 1),
        "usage": state["usage"].model_dump(),
        "investigation_id": state["investigation_id"],
    }


def run_baseline(scenario: str, reasoner: OpenAIReasoner) -> dict:
    """Naive comparison: every tool's raw output in one prompt, one call, no harness checks."""
    source = FixtureSource(scenario)
    target = Target(**source.scenario["target"])
    requests = [
        ToolRequest(tool=name, pod=None, previous=None, window_minutes=None)
        for name in source.scenario["tools"]
    ]
    evidence, _ = tools.collect(source, target, requests, 1)
    raw = "\n".join(f"{e.id} {e.tool}: {json.dumps(e.data)}" for e in evidence)
    messages = [
        (
            "system",
            "You are an SRE. Diagnose the incident and recommend an action. Cite evidence IDs.",
        ),
        ("user", f"App {target.app} in namespace {target.namespace} is unhealthy.\n{raw}"),
    ]
    started = time.monotonic()
    result: ReasonResult = reasoner(messages, 1)
    response = result.response
    hypotheses = response.hypotheses if response else []
    supported = [h for h in hypotheses if h.status == "supported"]
    status = (
        "escalated"
        if not response or response.recommend_escalation or not supported
        else "completed"
    )
    action = supported[0].recommended_action if status == "completed" else "none"
    return {
        **grade(status, action, hypotheses, evidence, source.scenario["expect"]),
        "rounds": 1,
        "seconds": round(time.monotonic() - started, 1),
        "usage": result.usage.model_dump(),
    }


def summarize(rows: list[dict]) -> str:
    lines = [
        "| system | model | scenario | passed | unsupported claims | avg tokens | avg cost | avg s |",
        "|---|---|---|---|---|---|---|---|",
    ]
    keys = sorted({(r["system"], r["model"], r["scenario"]) for r in rows})
    for system, model, scenario in keys:
        group = [
            r for r in rows if (r["system"], r["model"], r["scenario"]) == (system, model, scenario)
        ]
        usage = [Usage(**r["usage"]) for r in group]
        n = len(group)
        lines.append(
            f"| {system} | {model} | {scenario} | {sum(r['pass'] for r in group)}/{n} | "
            f"{sum(r['unsupported_claims'] for r in group)} | {sum(u.total_tokens for u in usage) // n} | "
            f"${sum(u.estimated_cost_usd for u in usage) / n:.4f} | {sum(r['seconds'] for r in group) / n:.1f} |"
        )
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--models", nargs="+", default=["gpt-5-mini"])
    parser.add_argument("--scenarios", nargs="+", default=SCENARIOS)
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--baseline", action="store_true")
    args = parser.parse_args()

    log = EventLog("spectra.db")
    rows = []
    for model in args.models:
        reasoner = OpenAIReasoner(model)
        for scenario in args.scenarios:
            for run in range(args.runs):
                row = {"system": "spectra", "model": model, "scenario": scenario, "run": run}
                rows.append({**row, **run_spectra(scenario, reasoner, log)})
                print(
                    f"{model} {scenario} run {run + 1}: {'pass' if rows[-1]['pass'] else 'FAIL'}",
                    flush=True,
                )
                if args.baseline:
                    rows.append({**row, "system": "baseline", **run_baseline(scenario, reasoner)})

    RESULTS.mkdir(exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    (RESULTS / f"{stamp}.json").write_text(json.dumps(rows, indent=1))
    table = summarize(rows)
    (RESULTS / f"{stamp}.md").write_text(table + "\n")
    print("\n" + table)


if __name__ == "__main__":
    main()
