from langgraph.graph import END, START, StateGraph

from .nodes import investigate_node, report_node
from .state import SpectraState


def build_graph():
    builder = StateGraph(SpectraState)

    builder.add_node("investigate", investigate_node)
    builder.add_node("report", report_node)

    builder.add_edge(START, "investigate")
    builder.add_edge("investigate", "report")
    builder.add_edge("report", END)

    return builder.compile()
