"""VoiceQA caller: a voice patient that phones the front desk and pursues one scenario.

Pipeline (no realtime / speech-to-speech): Deepgram nova-3 STT -> OpenAI LLM -> Deepgram Aura-2 TTS,
Silero VAD + LiveKit's local English turn detector.

Run A (practice): it joins a Gaya test room only (gaya-voice-test-*), talks to Gaya, and records the
call locally. It never dials a phone number: see safety/destination_guard.py.
Started by gaya_voice.voiceqa.practice, which dispatches it with the scenario id as job metadata.

Output, per call, in artifacts/calls/<room>/:
    call.ogg    stereo Opus, left = the front desk (what the caller heard), right = the caller
    call.txt    two-speaker transcript, [m:ss] on the recording's clock
    call.jsonl  the same, one JSON turn per line
    meta.json   scenario, models, duration, why the call ended, TTS characters used
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import time
from pathlib import Path

from dotenv import load_dotenv

# Must run before any livekit import: huggingface_hub fixes its cache folder at import time.
load_dotenv()
os.environ.setdefault("HF_HOME", str(Path(__file__).resolve().parents[5] / ".hf-cache"))

from livekit import rtc
from livekit.agents import (Agent, AgentServer, AgentSession, JobContext, ModelSettings, RunContext,
                            cli, function_tool, room_io)
from livekit.agents.llm import StopResponse
from livekit.agents.voice.recorder_io import RecorderIO
from livekit.plugins import deepgram, openai, silero
from gaya_voice.frontdesk.turn_model import EnglishModel  # English only; see turn_model.py

from ...frontdesk.budget_tts import capped_text
from ...safety.destination_guard import DestinationRefused, check_room
from ...safety.tts_budget import TtsBudget
from ...frontdesk.latency_log import LatencyLog
from .call_log import AGENT, CALLER, CallLog
from .persona import build_caller_instructions
from .scenarios import CallerScenario, get_caller_scenario

log = logging.getLogger("voiceqa.caller")
AGENT_NAME = "voiceqa-caller"
CALLS = Path(__file__).resolve().parents[3] / "artifacts" / "calls"
LLM_MODEL = os.environ.get("CALLER_LLM_MODEL", "gpt-4.1-mini")
WRAP_UP_SECONDS = 15          # before the limit, the caller is told to say goodbye
INTERRUPT_AFTER = 2.0         # seconds into the agent's turn before an interruption test fires
RING_ALLOWANCE = 75.0         # longest wait for the front desk's first word (ringing + pickup + greeting)
AWAY_SECONDS = 12.0           # silence on both sides before "Hello? Are you still there?"

# Reply speed (QA-014). The first practice call measured 2.4-3.9 s of silence before each caller reply.
# Budget per reply = voice-detector silence + end-of-turn wait + model's first word + first audio.
VAD_SILENCE = 0.3             # silence that ends a stretch of speech (Silero default 0.55 s)
ENDPOINT_MIN = 0.2            # shortest end-of-turn wait when the turn model is sure (default 0.5 s)
ENDPOINT_MAX = 0.8            # longest wait when it is unsure (default 3.0 s). Run 2026-12-05: 1.5 s gave a
                              # 1.15 s median end-of-turn wait, the biggest part of a ~3 s reply gap.
# Draft the reply (text only) while the turn is being confirmed. Voice drafts are off: in run 2026-12-05 they
# billed 1147 TTS characters for 469 spoken, with little speed gain.
PREEMPTIVE = {"enabled": True, "preemptive_tts": False}


FAREWELLS = ("bye", "goodbye", "thank", "take care", "have a good", "have a nice")


def said_goodbye(text: str) -> bool:
    low = text.lower()
    return any(w in low for w in FAREWELLS)


def caller_char_cap() -> int:
    cap = int(os.environ.get("CALLER_TTS_CHAR_CAP", "0"))
    if not 0 <= cap <= 20_000:
        raise ValueError("CALLER_TTS_CHAR_CAP must be between 0 and 20000")
    return cap


def parse_metadata(raw: str) -> str:
    """Job metadata is JSON {"scenario": "C08"}. Only a known scenario id is accepted."""
    try:
        sid = json.loads(raw or "{}").get("scenario", "")
    except (json.JSONDecodeError, AttributeError) as e:
        raise ValueError("job metadata must be JSON like {\"scenario\": \"C08\"}") from e
    get_caller_scenario(sid)  # raises KeyError for unknown ids
    return sid


def parse_keyterms(raw: str) -> list[str]:
    """Optional words the caller's speech-to-text should expect (the lab's and agent's names).
    At most 5 short plain phrases; anything else is dropped."""
    try:
        terms = json.loads(raw or "{}").get("keyterms", [])
    except (json.JSONDecodeError, AttributeError):
        return []
    if not isinstance(terms, list):
        return []
    ok = [t.strip() for t in terms if isinstance(t, str) and 0 < len(t.strip()) <= 40
          and all(c.isalnum() or c in " -'" for c in t.strip())]
    return ok[:5]


class Caller(Agent):
    def __init__(self, scenario: CallerScenario, budget: TtsBudget, on_end) -> None:
        super().__init__(instructions=build_caller_instructions(scenario))
        self._budget = budget
        self._on_end = on_end

    @function_tool
    async def end_call(self, ctx: RunContext) -> None:
        """Hang up. Call this only after you have said goodbye."""
        await ctx.wait_for_playout()
        # QA-018: the model once hung up right after asking a question, before the front desk could answer.
        # Only hang up if what we last said was a goodbye; otherwise stay on the line and say nothing more.
        last = next((m.text_content or "" for m in reversed(ctx.session.history.items)
                     if getattr(m, "role", None) == "assistant"), "")
        if not said_goodbye(last):
            log.info("end_call refused: last caller line was not a goodbye: %r", last[:80])
            raise StopResponse()  # stay silent: no extra reply, the front desk answers next
        self._on_end("caller said goodbye")

    def tts_node(self, text, model_settings: ModelSettings):
        return Agent.default.tts_node(
            self, capped_text(text, self._budget, lambda: self._on_end("TTS character cap reached")),
            model_settings)


# load_fnc reports 0 load: on this PC CPU passed LiveKit's 70% limit, so the worker marked itself
# 'at full capacity' and refused the dispatched job (QA-011). These workers only take jobs we send them.
server = AgentServer(port=0, num_idle_processes=1, initialize_process_timeout=30.0,
                     load_fnc=lambda: 0.0)
# port 0: a free port, so it can run beside Gaya's worker; one warm process is enough.


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    room_name = check_room(ctx.room.name)          # Run A: Gaya test rooms only
    scenario = get_caller_scenario(parse_metadata(ctx.job.metadata))
    out = CALLS / room_name
    budget = TtsBudget(cap=caller_char_cap())
    state = {"ended": None, "agent_turns": 0, "interrupted": False, "away": 0, "started": time.time(),
             "log": None, "agent_stopped_at": None}
    out.mkdir(parents=True, exist_ok=True)
    latency = LatencyLog(out, "latency.csv")

    def end(reason: str) -> None:
        if state["ended"]:
            return
        state["ended"] = reason
        log.info("ending call: %s", reason)
        ctx.shutdown(reason)

    session = AgentSession(
        # keyterms: the names it kept mishearing ("Gaia", "Mitocron") and the dropped "I" (QA-017).
        stt=deepgram.STT(model="nova-3", keyterm=parse_keyterms(ctx.job.metadata)),
        llm=openai.LLM(model=LLM_MODEL),
        tts=deepgram.TTS(model=scenario.persona.voice),
        vad=silero.VAD.load(min_silence_duration=VAD_SILENCE),
        turn_handling={"turn_detection": EnglishModel(),
                       "endpointing": {"min_delay": ENDPOINT_MIN, "max_delay": ENDPOINT_MAX},
                       "interruption": {"mode": "vad"},
                       "preemptive_generation": PREEMPTIVE},
        user_away_timeout=AWAY_SECONDS,
    )

    # From the caller's side the "user" is the front desk agent.
    async def _interrupt_if_still_talking() -> None:
        await asyncio.sleep(INTERRUPT_AFTER)
        if session.user_state == "speaking" and not state["interrupted"] and not state["ended"]:
            state["interrupted"] = True
            log.info("interruption test: %s", scenario.interrupt_line)
            session.say(scenario.interrupt_line, allow_interruptions=False)

    def on_user_state(ev) -> None:
        at = getattr(ev, "speech_timestamp", None) or ev.created_at
        if ev.old_state == "speaking":
            state["agent_stopped_at"] = at
        if ev.new_state == "speaking":
            state["agent_turns"] += 1
            if state["log"]:
                state["log"].mark_start(AGENT, at)
            # Interrupt once, on a later turn (not the greeting), if the scenario asks for it.
            if scenario.interrupt_line and state["agent_turns"] >= 3 and not state["interrupted"]:
                asyncio.create_task(_interrupt_if_still_talking())
        elif ev.new_state == "away" and not state["ended"] and state["agent_turns"] > 0:
            # Silence before the front desk's first word is ringing or pickup, not someone gone quiet.
            state["away"] += 1
            if state["away"] >= 2:
                end("front desk silent")
            else:
                session.generate_reply(instructions="The receptionist has gone quiet. Ask if they're still there.")

    def on_agent_state(ev) -> None:
        if ev.new_state != "speaking":
            return
        if state["log"]:
            state["log"].mark_start(CALLER, ev.created_at)
        # The silence the front desk hears before our reply: their speech end -> our first audio.
        if state["agent_stopped_at"] is not None:
            latency.record("reply_gap", ev.created_at - state["agent_stopped_at"])
            state["agent_stopped_at"] = None

    session.on("user_state_changed", on_user_state)
    session.on("agent_state_changed", on_agent_state)
    session.on("metrics_collected", lambda ev: latency.add(ev.metrics))

    caller = Caller(scenario, budget, end)
    await session.start(
        agent=caller, room=ctx.room, record=False,   # record=False: nothing uploaded to LiveKit Cloud
        room_options=room_io.RoomOptions(
            participant_kinds=[rtc.ParticipantKind.PARTICIPANT_KIND_AGENT,
                               rtc.ParticipantKind.PARTICIPANT_KIND_SIP]),
    )

    # Local stereo recording on one clock: channel 0 = what we heard, channel 1 = what we said.
    recorder = RecorderIO(agent_session=session)
    session.input.audio = recorder.record_input(session.input.audio)
    session.output.audio = recorder.record_output(session.output.audio)
    await recorder.start(output_path=out / "call.ogg")
    calllog = CallLog(out, "call", t0=recorder.recording_started_at)
    state["log"] = calllog
    session.on("conversation_item_added", lambda ev: calllog.add_item(ev.item))

    async def _time_limit() -> None:
        # The clock starts when the front desk first speaks, so ringing time is not counted (Run B).
        waited = 0.0
        while state["agent_turns"] == 0 and waited < RING_ALLOWANCE and not state["ended"]:
            await asyncio.sleep(0.5)
            waited += 0.5
        if state["agent_turns"] == 0 and not state["ended"]:
            end("front desk never answered")
            return
        await asyncio.sleep(max(5, scenario.max_seconds - WRAP_UP_SECONDS))
        if not state["ended"]:
            session.generate_reply(instructions="You're out of time. Say a short, polite goodbye now.")
        await asyncio.sleep(WRAP_UP_SECONDS)
        end("time limit")

    limit_task = asyncio.create_task(_time_limit())

    async def _finish() -> None:
        limit_task.cancel()
        await recorder.aclose()
        calllog.close()
        latency.close()
        meta = {
            "scenario": scenario.id, "title": scenario.title, "room": room_name,
            "ended_because": state["ended"] or "room closed",
            "seconds": round(time.time() - state["started"], 1),
            "turns": len(calllog.turns), "interruption_fired": state["interrupted"],
            "caller_tts_chars": int(budget.used), "caller_tts_char_cap": budget.cap,
            "latency_median_s": latency.medians(),
            "tuning": {"vad_silence": VAD_SILENCE, "endpoint_min": ENDPOINT_MIN,
                       "endpoint_max": ENDPOINT_MAX, "preemptive": PREEMPTIVE},
            "models": {"stt": "deepgram nova-3", "llm": LLM_MODEL,
                       "tts": f"deepgram {scenario.persona.voice}", "turn": "livekit EnglishModel (local)"},
        }
        (out / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        print(f"[caller] {scenario.id} done: {meta['ended_because']}, {meta['seconds']} s, "
              f"{meta['turns']} turns, latency {latency.summary()} -> {out}")

    ctx.add_shutdown_callback(_finish)
    # Tell the launcher the recorder is running, so the front desk may now answer.
    await ctx.room.local_participant.set_attributes({"voiceqa": "ready"})


def _preflight() -> None:
    if os.environ.get("GAYA_VOICE_ENABLED", "0").strip() != "1":
        sys.exit('VoiceQA caller is off. For this session run: $env:GAYA_VOICE_ENABLED="1"')
    if caller_char_cap() == 0:
        sys.exit('Caller TTS cap is 0, so the caller would stay silent. Set e.g. $env:CALLER_TTS_CHAR_CAP="2500"')


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] in {"dev", "start", "connect"}:
        _preflight()
    cli.run_app(server)
