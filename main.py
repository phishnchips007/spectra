import argparse
import json
from pathlib import Path

from spectra.graph import Context, investigate
from spectra.models import Target
from spectra.reasoner import OpenAIReasoner
from spectra.sources.fixtures import FixtureSource
from spectra.sources.live import LiveSource
from spectra.store import EventLog


def render(state: dict) -> str:
    lines = [
        f"{state['investigation_id']}  status: {state['status']}  recommendation: {state['recommendation']}"
    ]
    if state["escalation_reason"]:
        lines.append(f"escalated: {state['escalation_reason']}")
    lines.append(f"\nsummary: {state['summary']}\n\nfindings:")
    lines += [
        f"  [{f.kind}] {f.statement} ({', '.join(f.evidence_ids)})" for f in state["observations"]
    ]
    lines.append("\nhypotheses:")
    for h in state["hypotheses"]:
        lines.append(f"  [{h.status}] {h.statement} -> {h.recommended_action}")
        lines.append(
            f"      supports: {', '.join(h.supporting_ids) or '-'}  contradicts: {', '.join(h.contradicting_ids) or '-'}"
        )
    if state["missing_evidence"]:
        lines.append(
            "\nmissing evidence:\n" + "\n".join(f"  - {m}" for m in state["missing_evidence"])
        )
    u = state["usage"]
    lines.append(
        f"\nrounds {state['round']} · model calls {u.model_calls} · tool calls {u.tool_calls} · "
        f"tokens {u.total_tokens} · est. ${u.estimated_cost_usd:.4f}"
    )
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description="Investigate a fixture scenario or a live app.")
    what = parser.add_mutually_exclusive_group(required=True)
    what.add_argument("--fixture", help="fixture ID, for example F1")
    what.add_argument(
        "--live", metavar="APP", help="app label in the demo namespace (needs deploy/connect.sh)"
    )
    parser.add_argument("--model", default="gpt-5-mini")
    parser.add_argument("--record", metavar="PATH", help="save the event log as a replay JSON file")
    args = parser.parse_args()

    if args.fixture:
        source = FixtureSource(args.fixture)
        target = Target(**source.scenario["target"])
    else:
        source = LiveSource()
        target = Target(namespace="demo", app=args.live)
    log = EventLog("spectra.db")
    state = investigate(
        target, Context(source=source, reasoner=OpenAIReasoner(args.model), log=log)
    )
    print(render(state))
    if args.record:
        Path(args.record).write_text(json.dumps(log.events(state["investigation_id"]), indent=1))


if __name__ == "__main__":
    main()
