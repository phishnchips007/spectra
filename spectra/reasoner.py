from dataclasses import dataclass
from typing import Protocol

import openai
from langchain_openai import ChatOpenAI

from spectra.models import ModelResponse, Usage

# USD per 1M tokens: (input, cached input, output). Check https://openai.com/api/pricing before trusting costs.
PRICES = {
    "gpt-5-mini": (0.25, 0.025, 2.00),
    "gpt-5-nano": (0.05, 0.005, 0.40),
    "gpt-5.4-mini": (0.75, 0.075, 4.50),
}


@dataclass
class ReasonResult:
    response: ModelResponse | None
    usage: Usage
    error: str | None = None


class Reasoner(Protocol):
    model: str

    def __call__(self, messages: list[tuple[str, str]], max_calls: int) -> ReasonResult: ...


def cost(model: str, input_tokens: int, cached_tokens: int, output_tokens: int) -> float:
    price_in, price_cached, price_out = PRICES[model]
    return (
        (input_tokens - cached_tokens) * price_in
        + cached_tokens * price_cached
        + output_tokens * price_out
    ) / 1_000_000


class OpenAIReasoner:
    """One structured call, plus one repair attempt if the output fails validation."""

    def __init__(self, model: str = "gpt-5-mini", reasoning_effort: str = "low"):
        if model not in PRICES:
            raise ValueError(f"no price configured for {model}")
        self.model = model
        self.llm = ChatOpenAI(
            model=model, reasoning_effort=reasoning_effort
        ).with_structured_output(ModelResponse, method="json_schema", strict=True, include_raw=True)

    def __call__(self, messages: list[tuple[str, str]], max_calls: int) -> ReasonResult:
        usage = Usage()
        error = "no model call allowed"
        for _ in range(min(2, max_calls)):
            try:
                out = self.llm.invoke(messages)
            except openai.APIError as exc:
                return ReasonResult(None, usage, f"OpenAI error: {exc}")
            meta = out["raw"].usage_metadata or {}
            cached = (meta.get("input_token_details") or {}).get("cache_read", 0)
            usage += Usage(
                model_calls=1,
                input_tokens=meta.get("input_tokens", 0),
                cached_input_tokens=cached,
                output_tokens=meta.get("output_tokens", 0),
                estimated_cost_usd=cost(
                    self.model, meta.get("input_tokens", 0), cached, meta.get("output_tokens", 0)
                ),
            )
            if out["parsed"] is not None:
                return ReasonResult(out["parsed"], usage)
            error = str(out["parsing_error"] or "no structured output returned")
            messages = [
                *messages,
                ("assistant", str(out["raw"].content)),
                (
                    "user",
                    f"That output failed validation: {error}. Return output matching the schema.",
                ),
            ]
        return ReasonResult(None, usage, f"invalid model output: {error}")
