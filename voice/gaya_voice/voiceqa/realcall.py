"""Run B: the VoiceQA caller phones the challenge test line (+1-805-439-8008) over a LiveKit SIP trunk.

Plan only (free, prints what would happen):
    .\\.venv\\Scripts\\python.exe -m gaya_voice.voiceqa.realcall --scenario C01
Real calls (costs phone minutes plus Deepgram and OpenAI; Owner starts this himself):
    $env:GAYA_VOICE_ENABLED="1"; $env:VOICEQA_REAL_CALLS="1"; $env:CALLER_TTS_CHAR_CAP="2500"
    .\\.venv\\Scripts\\python.exe -m gaya_voice.voiceqa.realcall --scenario C01,C02 --confirm --listen   (--listen: hear it live)

Needs in .env: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, DEEPGRAM_API_KEY, OPENAI_API_KEY and
LIVEKIT_SIP_OUTBOUND_TRUNK_ID (the outbound trunk set up in LiveKit Cloud, which carries our caller number).

What it does, per scenario: starts the caller's worker, makes a room voiceqa-call-<id>-<time>, sends the
caller in (it starts recording), then dials the line into the room. The office's agent answers, the
caller pursues its scenario and hangs up. Then the room is deleted, which ends the phone call.
The only number it can dial is fixed in safety/destination_guard.py.
Results: artifacts/calls/<room>/ (call.ogg, call.txt, call.jsonl, latency.csv, meta.json).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
from datetime import datetime

from dotenv import load_dotenv

from ..config import load_settings
from ..safety.destination_guard import check_phone, check_room
from . import practice
from .caller.scenarios import CallerScenario, get_caller_scenario

TARGET = "+18054398008"            # the challenge line; check_phone refuses anything else
SIP_IDENTITY = "clinic-line"
RING_SECONDS = 40
PAUSE_BETWEEN_CALLS = 20           # be gentle with the line between calls
NEEDED_KEYS = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "DEEPGRAM_API_KEY", "OPENAI_API_KEY",
               "LIVEKIT_SIP_OUTBOUND_TRUNK_ID"]
COST_NOTE = ("estimate, unverified: phone minutes on your SIP provider (about 2-3 minutes per call) plus "
             "Deepgram STT and Aura-2 TTS and gpt-4.1-mini for the caller")


def room_for(sid: str, now: datetime | None = None) -> str:
    now = now or datetime.now()
    return check_room(f"voiceqa-call-{sid.lower()}-{now:%Y%m%d-%H%M%S}")


def plan(scenarios: list[CallerScenario]) -> None:
    print("PLAN ONLY. Nothing is dialled and nothing is spent. Add --confirm to run.\n")
    print(f"Number: {check_phone(TARGET)} (the challenge line; the only number the guard allows)")
    for s in scenarios:
        print(f"  {s.id}  {s.title}  (caller: {s.persona.name}, limit {s.max_seconds} s)")
    print(f"\n{len(scenarios)} call(s), one at a time, {PAUSE_BETWEEN_CALLS} s apart.")
    print(f"Cost: {COST_NOTE}.")
    print("Needs: GAYA_VOICE_ENABLED=1, VOICEQA_REAL_CALLS=1, CALLER_TTS_CHAR_CAP>0, and LIVEKIT_SIP_OUTBOUND_TRUNK_ID in .env.")


def preflight() -> None:
    load_dotenv()
    problems = []
    if os.environ.get("GAYA_VOICE_ENABLED", "0").strip() != "1":
        problems.append('GAYA_VOICE_ENABLED is not 1    -> $env:GAYA_VOICE_ENABLED="1"')
    if os.environ.get("VOICEQA_REAL_CALLS", "0").strip() != "1":
        problems.append('VOICEQA_REAL_CALLS is not 1    -> $env:VOICEQA_REAL_CALLS="1"')
    if int(os.environ.get("CALLER_TTS_CHAR_CAP", "0")) == 0:
        problems.append('CALLER_TTS_CHAR_CAP is 0       -> $env:CALLER_TTS_CHAR_CAP="2500"')
    missing = [k for k in NEEDED_KEYS if not os.environ.get(k, "").strip()]
    if missing:
        problems.append("missing in .env: " + ", ".join(missing))
    if problems:
        sys.exit("Not dialling:\n  " + "\n  ".join(problems))


async def one_call(s: CallerScenario, hear: bool = False) -> "practice.Path":
    from google.protobuf.duration_pb2 import Duration
    from livekit import api

    number = check_phone(TARGET)
    room = room_for(s.id)
    out = practice.CALLS / room
    out.mkdir(parents=True, exist_ok=True)
    print(f"\n[realcall] {s.id} {s.title} -> {number} via room {room}")
    async with api.LiveKitAPI() as lk:
        await lk.room.create_room(api.CreateRoomRequest(name=room, empty_timeout=30, max_participants=4))
        stop = asyncio.Event()
        ear = None
        try:
            await lk.agent_dispatch.create_dispatch(api.CreateAgentDispatchRequest(
                agent_name=practice.CALLER_NAME, room=room, metadata=json.dumps({"scenario": s.id})))
            caller_id = await practice._wait_ready(lk, room)   # recording before the line rings
            if hear:
                from .listen import listen
                ear = asyncio.create_task(listen(room, stop))
            print("[realcall] caller ready and recording; dialling")
            try:
                await lk.sip.create_sip_participant(api.CreateSIPParticipantRequest(
                    sip_trunk_id=os.environ["LIVEKIT_SIP_OUTBOUND_TRUNK_ID"].strip(),
                    sip_call_to=number, room_name=room,
                    participant_identity=SIP_IDENTITY, participant_name="Clinic line",
                    wait_until_answered=True,
                    ringing_timeout=Duration(seconds=RING_SECONDS),
                    max_call_duration=Duration(seconds=s.max_seconds + 30)))
            except api.TwirpError as e:
                print(f"[realcall] call not connected: {e.message}")
                (out / "dial_error.txt").write_text(f"{datetime.now():%Y-%m-%d %H:%M:%S} {e.message}\n",
                                                    encoding="utf-8")
                return out
            print("[realcall] answered; call in progress")
            deadline = time.time() + s.max_seconds + 45
            while time.time() < deadline:
                await asyncio.sleep(2)
                try:
                    parts = (await lk.room.list_participants(api.ListParticipantsRequest(room=room))).participants
                except api.TwirpError:
                    break
                ids = {p.identity for p in parts}
                if caller_id not in ids:
                    break
                if SIP_IDENTITY not in ids:
                    print("[realcall] the line hung up")
                    break
            else:
                print("[realcall] time limit passed; hanging up")
        finally:
            stop.set()
            if ear:
                await asyncio.gather(ear, return_exceptions=True)
            try:
                await lk.room.delete_room(api.DeleteRoomRequest(room=room))   # ends the phone call too
            except api.TwirpError:
                pass
    await asyncio.sleep(3)   # let the caller write meta.json
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="VoiceQA Run B: call the challenge line.")
    ap.add_argument("--scenario", required=True, help="caller scenario id(s), e.g. C01 or C01,C02")
    ap.add_argument("--confirm", action="store_true", help="actually dial (spends money)")
    ap.add_argument("--listen", action="store_true", help="play the call live on this PC's speakers")
    args = ap.parse_args(argv)
    scenarios = [get_caller_scenario(i) for i in practice.parse_ids(args.scenario)]
    if not args.confirm:
        plan(scenarios)
        return 0
    preflight()
    limit = load_settings().max_calls_per_run
    if len(scenarios) > limit:
        sys.exit(f"{len(scenarios)} calls asked, VOICE_MAX_CALLS_PER_RUN allows {limit}")

    logs_dir = practice.CALLS / f"workers-{datetime.now():%Y%m%d-%H%M%S}"
    logs_dir.mkdir(parents=True, exist_ok=True)
    log = logs_dir / "caller-worker.log"
    procs = [practice.start_worker("gaya_voice.voiceqa.caller.agent", log, {})]
    try:
        print(f"[realcall] starting the caller's worker (log in {logs_dir}) ...")
        practice.wait_registered([log], procs)
        for i, s in enumerate(scenarios):
            if i:
                time.sleep(PAUSE_BETWEEN_CALLS)
            practice.summarise(asyncio.run(one_call(s, hear=args.listen)))
    finally:
        practice.stop_workers(procs)
        print("[realcall] worker stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
