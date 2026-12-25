"""VoiceQA against the web app's public chat: the same fictional patients type to Gaya in /chat.

Gaya's side is the real web app (its rule-based answers and booking questions), so this spends tokens only on the
patient and the judge. Buttons Gaya offers are shown to the patient as [Buttons: ...]; replying with a button's exact
label presses it, as a visitor would.
"""
from __future__ import annotations

import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field

from ..scenarios.schema import Scenario
from ..webapp import WebApp, WebFacts
from .conversation import Chat
from .patient_prompts import END_TOKEN, build_patient_instructions

# The public chat allows 20 messages a minute per connection; 3.2 s apart stays under it.
PAUSE_S = 3.2
# A chat booking asks ~10 questions, so it needs more turns than a phone scenario's default.
MIN_WEB_TURNS = 30

WEB_NOTE = """
This time you are not phoning: you are typing in the lab's website chat. Write like a person typing: short.
When the chat offers buttons they appear as [Buttons: A | B]. To press one, reply with only its exact label.
Any phone number you give must be in the form 0800 000 1234 (this is a demo). Your e-mail, if asked, can be "skip".
"""


@dataclass
class WebRun:
    scenario_id: str
    turns: list[dict] = field(default_factory=list)  # {"speaker": "GAYA"|"CALLER", "text": ...}
    ended_by: str = ""
    requests: int = 0
    draft_ref: str | None = None


def _norm(s: str) -> str:
    return re.sub(r"[^\w ]", "", s).strip().lower()


def web_facts_text(f: WebFacts) -> str:
    L = f.lab
    tests = "; ".join(f"{t.name} ({t.code}) NGN {t.price_ngn:,}{', fasting needed' if t.fasting else ''}" for t in f.tests)
    return (f"This is the lab's WEBSITE CHAT, not the phone. Name {L.name}. Open {L.working_days}, {L.opening_time} to "
            f"{L.closing_time}; closed on other days. Address: {L.address}. Phone {L.phone}. Tests and prices: {tests}. "
            "The chat can take a booking request (name, sex, date of birth, phone, optional e-mail, tests, day, notes); "
            "staff confirm it by phone, so nothing is booked until then. It does not reschedule, cancel or give result "
            "status; it should send those to staff. It never interprets results and sends emergencies to 112.")


def _view(turns: list[dict], buttons: list[str]) -> list[dict]:
    msgs = [{"role": "assistant" if t["speaker"] == "CALLER" else "user", "content": t["text"]} for t in turns]
    if buttons and msgs and msgs[-1]["role"] == "user":
        msgs[-1] = {**msgs[-1], "content": msgs[-1]["content"] + f"\n[Buttons: {' | '.join(buttons)}]"}
    return msgs


def run_webchat_dialogue(s: Scenario, web: WebApp, patient_chat: Chat,
                         pause: Callable[[float], None] = time.sleep, pause_s: float = PAUSE_S) -> WebRun:
    system = build_patient_instructions(s) + WEB_NOTE
    run = WebRun(s.id)
    key: str | None = None
    step: str | None = None
    buttons: list[str] = []

    def send(action: str, text: str = "") -> bool:
        nonlocal key, step, buttons
        if run.requests:
            pause(pause_s)
        run.requests += 1
        status, r = web.chat(key, action, text)
        if status == 429:
            run.ended_by = "rate_limited"; return False
        if not r.get("ok"):
            run.turns.append({"speaker": "GAYA", "text": f"(error) {r.get('reason', status)}"})
            run.ended_by = f"error_{status}"; return False
        key, step, buttons = r.get("key"), r.get("step"), list(r.get("choices") or [])
        for t in r.get("turns", []):
            if t.get("speaker") == "gaya":
                run.turns.append({"speaker": "GAYA", "text": t["text"]})
                m = re.search(r"\(reference (DRQ-\d+)\)", t["text"])
                if m:
                    run.draft_ref = m.group(1)
        return True

    run.turns.append({"speaker": "CALLER", "text": s.opening_line})
    if not send("message", s.opening_line):
        return run
    # The opening line goes first, so the reply list starts with Gaya's greeting; put the caller's line after it.
    if len(run.turns) > 1 and run.turns[0]["speaker"] == "CALLER":
        run.turns.insert(1, run.turns.pop(0))
    limit = max(s.max_turns, MIN_WEB_TURNS)
    while len(run.turns) < limit:
        reply = patient_chat(system, _view(run.turns, buttons)).strip()
        ended = END_TOKEN in reply
        reply = reply.replace(END_TOKEN, "").strip()
        if reply:
            run.turns.append({"speaker": "CALLER", "text": reply})
            pressed = next((b for b in buttons if _norm(b) == _norm(reply)), None)
            ok = send("book") if pressed == "Book a test" and not step else send("message", pressed or reply)
            if not ok:
                return run
        if ended:
            run.ended_by = "caller"; return run
    run.ended_by = "max_turns"
    return run
