"""Gaya's phone front desk, Milestone 2: talk to her through your mic in console mode.

Run (PowerShell, from the voice folder). The two settings are your yes for this session:
    $env:GAYA_VOICE_ENABLED="1"; $env:GAYA_TTS_CREDIT_CAP="1500"
    .\\.venv\\Scripts\\python.exe -m gaya_voice.frontdesk.agent console
"""
from __future__ import annotations

import logging
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv

# Must run before any livekit import: huggingface_hub fixes its cache folder at import time.
# Models live on F: (C: is nearly full): F:/gaya-voice/.hf-cache, unless HF_HOME says otherwise.
load_dotenv()
os.environ.setdefault("HF_HOME", str(Path(__file__).resolve().parents[4] / ".hf-cache"))

from livekit import rtc
from livekit.agents import Agent, AgentServer, AgentSession, JobContext, ModelSettings, cli, room_io
from livekit.plugins import cartesia, deepgram, openai, silero
from gaya_voice.frontdesk.turn_model import EnglishModel  # English only; see turn_model.py

from ..config import load_settings
from ..lab_info import LabInfo, load_lab
from ..safety.bug_mode import bug_mode_enabled
from ..safety.tts_budget import TtsBudget
from .budget_tts import capped_text
from .latency_log import LatencyLog
from .prompts import build_instructions, greeting
from .transcript_log import TranscriptLog
from ..webapp import WebApp, call_payload, lab_from_web_or_file

log = logging.getLogger("gaya.frontdesk")
ARTIFACTS = Path(__file__).resolve().parents[2] / "artifacts" / "latency"
TRANSCRIPTS = Path(__file__).resolve().parents[2] / "artifacts" / "transcripts"
# Optional: fastest, fast, normal, slow, slowest. Unset = Cartesia default.
TTS_SPEED = os.environ.get("GAYA_TTS_SPEED") or None
LLM_MODEL = os.environ.get("GAYA_LLM_MODEL", "gpt-4.1-mini")
# Empty (default): LiveKit sends Gaya every new room (console, dev).
# "gaya-frontdesk": only rooms she is explicitly dispatched to (VoiceQA practice calls).
AGENT_NAME = os.environ.get("GAYA_AGENT_NAME", "")
# Callers she answers. Console/dev: people, phone (SIP) callers and agents. Named dispatch (VoiceQA practice):
# only the caller bot (agent) or SIP, never the launcher's silent observer, which is a standard participant.
_K = rtc.ParticipantKind
CALLER_KINDS = ([_K.PARTICIPANT_KIND_AGENT, _K.PARTICIPANT_KIND_SIP] if AGENT_NAME else
                [_K.PARTICIPANT_KIND_STANDARD, _K.PARTICIPANT_KIND_SIP, _K.PARTICIPANT_KIND_AGENT])


class GayaFrontDesk(Agent):
    def __init__(self, lab: LabInfo, budget: TtsBudget, planted_bugs: bool = False) -> None:
        super().__init__(instructions=build_instructions(lab, planted_bugs))
        self._lab = lab
        self._budget = budget
        self._stopped = False

    async def on_enter(self) -> None:
        self.session.say(greeting(self._lab))

    def _on_exhausted(self) -> None:
        if self._stopped:
            return
        self._stopped = True
        log.warning("Text-to-speech credit cap reached (%s used of %s). Ending the session.",
                    f"{self._budget.used:.0f}", self._budget.cap)
        self.session.shutdown(drain=False)

    def tts_node(self, text, model_settings: ModelSettings):
        return Agent.default.tts_node(self, capped_text(text, self._budget, self._on_exhausted),
                                      model_settings)


# load_fnc reports 0 load: on this PC CPU passed LiveKit's 70% limit, so the worker marked itself
# 'at full capacity' and refused the dispatched job (QA-011). These workers only take jobs we send them.
server = AgentServer(port=0, num_idle_processes=1, initialize_process_timeout=30.0,
                     load_fnc=lambda: 0.0)
# port 0: a free port, so it can run beside the VoiceQA caller's worker; one warm process is enough.


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    settings = load_settings()
    web = WebApp.from_env()
    lab, lab_source = lab_from_web_or_file(web, load_lab)
    log.info("Lab facts from %s", lab_source)
    started = datetime.now(timezone.utc)
    budget = TtsBudget(cap=settings.tts_credit_cap)
    latency = LatencyLog(ARTIFACTS)
    transcript = TranscriptLog(TRANSCRIPTS)
    planted = bug_mode_enabled()

    session = AgentSession(
        stt=deepgram.STT(model="nova-3"),
        llm=openai.LLM(model=LLM_MODEL),
        tts=cartesia.TTS(speed=TTS_SPEED),
        vad=silero.VAD.load(),
        turn_handling={"turn_detection": EnglishModel()},
    )
    session.on("metrics_collected", lambda ev: latency.add(ev.metrics))
    session.on("conversation_item_added", lambda ev: transcript.add_item(ev.item))

    async def _report() -> None:
        latency.close()
        transcript.close()
        sent = "not sent (MCL_BASE_URL not set)"
        if web is not None and transcript.turns:
            try:
                r = web.send_call(call_payload(f"gv-{ctx.room.name}-{transcript.path.stem}", started, transcript.turns))
                sent = f"sent to the web app as {r.get('id')}{' (already there)' if r.get('duplicate') else ''}"
            except Exception as e:  # noqa: BLE001 (the call is over; report and keep the local copy)
                sent = f"NOT sent: {e}. The local transcript is kept."
                log.warning("Call transcript not sent: %s", e)
        log.info("Session ended. Credits used: %.0f of %d. Latency: %s. CSV: %s",
                 budget.used, budget.cap, latency.summary(), latency.path)
        print(f"\n[Gaya] credits used {budget.used:.0f} of {budget.cap} | {latency.summary()}\n"
              f"[Gaya] latency CSV: {latency.path}\n"
              f"[Gaya] transcript: {transcript.path}\n"
              f"[Gaya] call log: {sent}")

    ctx.add_shutdown_callback(_report)
    # record=False: nothing is uploaded to LiveKit Cloud's recording/observability.
    await session.start(agent=GayaFrontDesk(lab, budget, planted), room=ctx.room, record=False,
                        room_options=room_io.RoomOptions(participant_kinds=CALLER_KINDS))


def _preflight() -> None:
    s = load_settings()
    if not s.voice_enabled:
        sys.exit('Gaya Voice is off. For this session run: $env:GAYA_VOICE_ENABLED="1"')
    if s.tts_credit_cap == 0:
        sys.exit('Credit cap is 0, so Gaya would stay silent. Set your approved cap, e.g. $env:GAYA_TTS_CREDIT_CAP="1500"')
    print(f"[Gaya] voice on, credit cap {s.tts_credit_cap}, model {LLM_MODEL}")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] in {"console", "dev", "start", "connect"}:
        _preflight()
    cli.run_app(server)
