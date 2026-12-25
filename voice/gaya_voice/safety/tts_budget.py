"""Text-to-speech credit cap for one session. Provider: Cartesia (Owner, 2026-12-03,
switched back from ElevenLabs). Owner approves the cap before each session.

Every piece of text is charged *before* it is sent to text-to-speech. If it
would go over the cap, it is refused and the call should end politely.
The estimate is deliberately pessimistic: 1 credit per character, until the
real rate for the chosen model is confirmed on ElevenLabs' pricing page.
"""
from __future__ import annotations

from dataclasses import dataclass, field

CREDITS_PER_CHAR = 1.0  # worst case; lower only after checking the live pricing page


class BudgetExhausted(RuntimeError):
    pass


@dataclass
class TtsBudget:
    cap: int
    used: float = field(default=0.0)

    def __post_init__(self) -> None:
        if not isinstance(self.cap, int) or self.cap < 0:
            raise ValueError("cap must be a whole number of credits, 0 or more")

    def cost(self, text: str) -> float:
        return len(text) * CREDITS_PER_CHAR

    def charge(self, text: str) -> float:
        """Reserve credits for `text`; raise BudgetExhausted if it would pass the cap."""
        c = self.cost(text)
        if self.used + c > self.cap:
            raise BudgetExhausted(
                f"TTS cap reached: {self.used:.0f} used, {c:.0f} needed, cap {self.cap}"
            )
        self.used += c
        return c

    @property
    def remaining(self) -> float:
        return self.cap - self.used
