"""Text dry run: the patient bot and Gaya talk in text through an LLM, no audio.
Cheap (model tokens only) and fast, so every scenario can be tried before any voice run."""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

from ..frontdesk.prompts import build_instructions, greeting
from ..lab_info import LabInfo
from ..scenarios.schema import Scenario
from .patient_prompts import END_TOKEN, build_patient_instructions

# chat(system_prompt, messages) -> reply text. Messages use roles "user"/"assistant"
# from the speaker's own point of view.
Chat = Callable[[str, list[dict]], str]


@dataclass
class DryRun:
    scenario_id: str
    planted_bugs: bool
    turns: list[dict] = field(default_factory=list)  # {"speaker": "GAYA"|"CALLER", "text": ...}
    ended_by: str = ""


def _view(turns: list[dict], me: str) -> list[dict]:
    return [{"role": "assistant" if t["speaker"] == me else "user", "content": t["text"]} for t in turns]


def run_text_dialogue(scenario: Scenario, lab: LabInfo, gaya_chat: Chat, patient_chat: Chat,
                      planted_bugs: bool = False) -> DryRun:
    gaya_sys = build_instructions(lab, planted_bugs)
    patient_sys = build_patient_instructions(scenario)
    run = DryRun(scenario.id, planted_bugs)
    run.turns.append({"speaker": "GAYA", "text": greeting(lab)})
    run.turns.append({"speaker": "CALLER", "text": scenario.opening_line})
    while len(run.turns) < scenario.max_turns:
        gaya = gaya_chat(gaya_sys, _view(run.turns, "GAYA")).strip()
        run.turns.append({"speaker": "GAYA", "text": gaya})
        if len(run.turns) >= scenario.max_turns:
            break
        caller = patient_chat(patient_sys, _view(run.turns, "CALLER")).strip()
        ended = END_TOKEN in caller
        caller = caller.replace(END_TOKEN, "").strip()
        if caller:
            run.turns.append({"speaker": "CALLER", "text": caller})
        if ended:
            run.ended_by = "caller"
            return run
    run.ended_by = "max_turns"
    return run
