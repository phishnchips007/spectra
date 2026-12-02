from .state import SpectraState


def investigate_node(state: SpectraState) -> dict:
    incident = state["incident"]

    evidence = f"Investigation started for: {incident}"

    return {
        "evidence": state["evidence"] + [evidence],
        "attempts": state["attempts"] + 1,
        "status": "investigating",
    }


def report_node(state: SpectraState) -> dict:
    return {"findings": ["Initial investigation completed"], "status": "completed"}
