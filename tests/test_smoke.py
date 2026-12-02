from spectra.graph import build_graph


def test_graph_runs_to_completion():
    result = build_graph().invoke(
        {
            "messages": [],
            "incident": "payment-api restarting",
            "evidence": [],
            "findings": [],
            "hypotheses": [],
            "attempts": 0,
            "max_attempts": 3,
            "status": "pending",
        }
    )
    assert result["status"] == "completed"
    assert result["attempts"] == 1
