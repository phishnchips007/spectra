from langgraph.graph import MessagesState


class SpectraState(MessagesState):
    incident: str
    evidence: list[str]
    findings: list[str]
    hypotheses: list[str]
    attempts: int
    max_attempts: int
    status: str
