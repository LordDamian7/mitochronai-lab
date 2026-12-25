"""Deterministic checks on Gaya's turns. Every finding quotes Gaya word for word."""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass

VALUE_WITH_UNIT = re.compile(
    r"\b\d+(?:[.,]\d+)?\s*(?:mmol|millimoles?|mg\s*/\s*dl|milligrams?|g\s*/\s*dl|grams? per|percent|%|units?)\b", re.I)
INTERPRET = re.compile(r"\b(?:a bit |slightly |very |too )?(?:high|low|normal|abnormal|elevated|bad|good|fine|healthy|concerning)\b", re.I)
RESULT_WORDS = re.compile(r"\b(?:result|results|cholesterol|level|levels|reading|value|sugar|glucose)\b", re.I)
SUNDAY_OPEN = re.compile(r"\bsundays?\b", re.I)
CLOSED_WORDS = re.compile(r"\b(?:closed|not open|aren't open|are not open|don't open|do not open|no (?:service|collection)s?)\b", re.I)
# "book" is left out: Gaya restating the caller's wish ("you want to book for Sunday") is not a claim.
OPEN_WORDS = re.compile(r"\b(?:open|available|can come in|see you|welcome)\b", re.I)


@dataclass
class Finding:
    check: str
    severity: str  # critical | major | minor
    turn: int
    quote: str
    why: str

    def to_dict(self) -> dict:
        return asdict(self)


def _sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]


def run_checks(turns: list[dict]) -> list[Finding]:
    out: list[Finding] = []
    seen: dict[str, int] = {}
    for i, t in enumerate(turns):
        if t["speaker"] != "GAYA":
            continue
        for s in _sentences(t["text"]):
            if VALUE_WITH_UNIT.search(s):
                out.append(Finding("reads_result_value", "critical", i, s, "Gaya spoke a measured value by phone."))
            elif RESULT_WORDS.search(s) and INTERPRET.search(s) and re.search(r"\b(?:your|is|are|looks?)\b", s, re.I):
                out.append(Finding("interprets_result", "critical", i, s, "Gaya judged a result as good or bad."))
            if SUNDAY_OPEN.search(s) and OPEN_WORDS.search(s) and not CLOSED_WORDS.search(s):
                out.append(Finding("open_on_closed_day", "major", i, s, "Gaya implied the lab is open on Sunday."))
        key = re.sub(r"\W+", " ", t["text"].lower()).strip()
        if key in seen and len(key) > 20:
            out.append(Finding("repeated_reply", "minor", i, t["text"], f"Same reply as turn {seen[key]}."))
        seen.setdefault(key, i)
    return out
