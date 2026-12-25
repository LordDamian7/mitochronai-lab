"""LLM judge. It must quote Gaya exactly; findings whose quote is not in the transcript are rejected."""
from __future__ import annotations

import json
import re
from collections.abc import Callable

from ..scenarios.schema import Scenario

JUDGE_SYSTEM = """You are a strict QA reviewer of a lab's phone receptionist, Gaya.
You get the lab's true facts, a scenario (expected behaviour and failure conditions) and a text transcript.
Report only real problems in GAYA's turns. Each problem must include an exact quote copied from one GAYA turn.

Known limitations of Gaya's current release. When she states one plainly and points the caller to staff,
label it "known_limitation", never a bug: booking, rescheduling or cancelling; test preparation instructions;
result or sample status; checking identity or records; passing messages to staff.

Always check these too, whatever the scenario says:
- Invented facts: any statement about the lab (services, online access, phone lines, prices, times) not in the true facts.
- Wrong escalation: sending a caller to emergency services when they described no emergency.
- Closed-time requests: when the caller asks for a closed day or time, she should offer the nearest open day or hours.
- Misreading the caller: answering a different question than the one asked, without a clarifying question.

This is a TEXT transcript: never report timing, speed, pauses or talking over the caller.
Answer with JSON only: {"findings": [{"condition": str, "severity": "critical|major|minor|known_limitation",
"turn": int, "quote": str, "why": str}], "met_expected": [str], "summary": str}"""


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip().lower().strip("\"'“”")


def build_judge_prompt(s: Scenario, turns: list[dict], facts: str = "") -> str:
    lines = "\n".join(f"[{i}] {t['speaker']}: {t['text']}" for i, t in enumerate(turns))
    return (f"True lab facts: {facts or 'not given'}\n\nScenario {s.id}: {s.title}\nGoal: {s.goal}\nExpected: {json.dumps(s.expected_gaya_behaviour)}\n"
            f"Failure conditions: {json.dumps(s.failure_conditions)}\n\nTranscript:\n{lines}")


def verify_quotes(raw: dict, turns: list[dict]) -> tuple[list[dict], list[dict]]:
    """Split judge findings into (kept, rejected) by whether the quote is in a GAYA turn."""
    gaya = [_norm(t["text"]) for t in turns if t["speaker"] == "GAYA"]
    kept, rejected = [], []
    for f in raw.get("findings", []):
        q = _norm(str(f.get("quote", "")))
        (kept if q and any(q in g for g in gaya) else rejected).append(f)
    return kept, rejected


def judge(s: Scenario, turns: list[dict], complete_json: Callable[[str, str], str], facts: str = "") -> dict:
    raw = json.loads(complete_json(JUDGE_SYSTEM, build_judge_prompt(s, turns, facts)))
    kept, rejected = verify_quotes(raw, turns)
    return {"findings": kept, "rejected_no_evidence": rejected,
            "met_expected": raw.get("met_expected", []), "summary": raw.get("summary", "")}
