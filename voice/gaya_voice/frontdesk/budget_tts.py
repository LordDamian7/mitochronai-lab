"""Puts the text-to-speech credit cap in front of the voice: each piece of text is
charged before it is spoken. When the cap is reached, the text stops and
`on_exhausted` is called once (the agent then ends the session)."""
from __future__ import annotations

from collections.abc import AsyncIterable, AsyncIterator, Callable

from ..safety.tts_budget import BudgetExhausted, TtsBudget


async def capped_text(text: AsyncIterable[str], budget: TtsBudget,
                      on_exhausted: Callable[[], None]) -> AsyncIterator[str]:
    async for chunk in text:
        try:
            budget.charge(chunk)
        except BudgetExhausted:
            on_exhausted()
            return
        yield chunk
