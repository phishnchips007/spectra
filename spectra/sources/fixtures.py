import json
from datetime import datetime
from pathlib import Path

from spectra.models import Target, ToolRequest, ToolResult

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "fixtures"


class FixtureSource:
    """Answers tool calls from a recorded scenario file. Arguments beyond the tool name are ignored."""

    def __init__(self, scenario_id: str):
        self.scenario = json.loads((FIXTURES_DIR / f"{scenario_id}.json").read_text())

    @property
    def target(self) -> Target:
        return Target(**self.scenario["target"])

    def fetch(self, target: Target, request: ToolRequest) -> ToolResult:
        recorded = self.scenario["tools"].get(request.tool)
        if recorded is None:
            return ToolResult(status="not_found", error_message=f"no {request.tool} data")
        return ToolResult(
            status="ok",
            source="fixture",
            data=recorded["data"],
            observed_at=datetime.fromisoformat(recorded["observed_at"]),
        )
