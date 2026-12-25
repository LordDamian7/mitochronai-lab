"""Practice call: the VoiceQA caller phones Gaya inside a LiveKit test room. No phone line is used.

Plan only (free, prints what would happen):
    .\\.venv\\Scripts\\python.exe -m gaya_voice.voiceqa.practice --scenario C08
Run it (spends Deepgram, OpenAI and Cartesia credits; Owner starts this himself):
    $env:GAYA_VOICE_ENABLED="1"; $env:GAYA_TTS_CREDIT_CAP="1500"; $env:CALLER_TTS_CHAR_CAP="2500"
    .\\.venv\\Scripts\\python.exe -m gaya_voice.voiceqa.practice --scenario C08 --confirm

What it does: starts Gaya's worker and the caller's worker, makes a room gaya-voice-test-<id>-<time>,
sends the caller in first (it starts recording), then sends Gaya in to answer. It waits for the caller
to hang up (or the time limit), deletes the room and stops both workers.
Results: artifacts/calls/<room>/ (call.ogg, call.txt, call.jsonl, meta.json, worker logs).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv

from ..config import load_settings
from ..safety.destination_guard import check_room
from .caller.scenarios import CallerScenario, get_caller_scenario

ROOT = Path(__file__).resolve().parents[2]
CALLS = ROOT / "artifacts" / "calls"
GAYA_NAME, CALLER_NAME, OBSERVER = "gaya-frontdesk", "voiceqa-caller", "voiceqa-observer"
NEEDED_KEYS = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET",
               "DEEPGRAM_API_KEY", "OPENAI_API_KEY", "CARTESIA_API_KEY"]
REGISTER_TIMEOUT = 180  # both workers load models at once; took ~60 s on this PC (QA-012)
READY_TIMEOUT = 45
# Rough estimate for one 2-minute practice call, both sides together. NOT checked against live pricing pages.
COST_NOTE = ("estimate, unverified: about $0.05-0.10 per 2-minute call: Deepgram STT x2 and Aura-2 TTS, gpt-4.1-mini x2, "
             "plus Gaya's Cartesia characters (counted against GAYA_TTS_CREDIT_CAP)")


def room_for(sid: str, now: datetime | None = None) -> str:
    now = now or datetime.now()
    return check_room(f"gaya-voice-test-{sid.lower()}-{now:%Y%m%d-%H%M%S}")


def parse_ids(raw: str) -> list[str]:
    ids = [x.strip().upper() for x in raw.split(",") if x.strip()]
    if not ids:
        raise SystemExit("give at least one scenario id, e.g. --scenario C08")
    for sid in ids:
        get_caller_scenario(sid)  # KeyError for unknown ids
    return ids


def plan(scenarios: list[CallerScenario]) -> None:
    print("PLAN ONLY. Nothing is started and nothing is spent. Add --confirm to run.\n")
    for s in scenarios:
        print(f"  {s.id}  {s.title}  (caller: {s.persona.name}, voice {s.persona.voice}, "
              f"limit {s.max_seconds} s)")
        print(f"       goal: {s.goal}")
    print(f"\nWhere: LiveKit test rooms only (gaya-voice-test-*). No phone number is dialled.")
    print(f"Cost: {COST_NOTE}.")
    print("Needs: GAYA_VOICE_ENABLED=1, GAYA_TTS_CREDIT_CAP>0, CALLER_TTS_CHAR_CAP>0, and the LiveKit keys in .env.")


def preflight() -> None:
    load_dotenv()
    s = load_settings()
    problems = []
    if not s.voice_enabled:
        problems.append('GAYA_VOICE_ENABLED is not 1   -> $env:GAYA_VOICE_ENABLED="1"')
    if s.tts_credit_cap == 0:
        problems.append('GAYA_TTS_CREDIT_CAP is 0       -> $env:GAYA_TTS_CREDIT_CAP="1500"')
    if int(os.environ.get("CALLER_TTS_CHAR_CAP", "0")) == 0:
        problems.append('CALLER_TTS_CHAR_CAP is 0       -> $env:CALLER_TTS_CHAR_CAP="2500"')
    missing = [k for k in NEEDED_KEYS if not os.environ.get(k, "").strip()]
    if missing:
        problems.append("missing in .env: " + ", ".join(missing) + "  (run scripts\\check_keys.py)")
    if problems:
        sys.exit("Not starting:\n  " + "\n  ".join(problems))


def start_worker(module: str, log_path: Path, extra_env: dict[str, str]) -> subprocess.Popen:
    env = {**os.environ, **extra_env}
    f = log_path.open("w", encoding="utf-8")
    return subprocess.Popen([sys.executable, "-m", module, "start"], cwd=ROOT, env=env,
                            stdout=f, stderr=subprocess.STDOUT)


def wait_registered(logs: list[Path], procs: list[subprocess.Popen]) -> None:
    deadline = time.time() + REGISTER_TIMEOUT
    while time.time() < deadline:
        for p, lp in zip(procs, logs):
            if p.poll() is not None:
                raise RuntimeError(f"worker stopped early; see {lp}")
        if all("registered worker" in lp.read_text(encoding="utf-8", errors="replace") for lp in logs):
            return
        time.sleep(1)
    raise RuntimeError(f"workers did not register within {REGISTER_TIMEOUT} s; see {logs}")


def stop_workers(procs: list[subprocess.Popen]) -> None:
    for p in procs:
        if p.poll() is None:
            p.terminate()
    for p in procs:
        try:
            p.wait(timeout=15)
        except subprocess.TimeoutExpired:
            p.kill()


async def one_call(s: CallerScenario) -> Path:
    from livekit import api  # imported late: plan-only mode needs no LiveKit packages

    room = room_for(s.id)
    out = CALLS / room
    out.mkdir(parents=True, exist_ok=True)
    print(f"\n[practice] {s.id} {s.title} -> room {room}")
    observer = None
    async with api.LiveKitAPI() as lk:
        await lk.room.create_room(api.CreateRoomRequest(name=room, empty_timeout=30, max_participants=4))
        try:
            await lk.agent_dispatch.create_dispatch(api.CreateAgentDispatchRequest(
                agent_name=CALLER_NAME, room=room, metadata=json.dumps({"scenario": s.id,
                                                                       "keyterms": _keyterms()})))
            # LiveKit closes a room that holds only agents, so a silent observer keeps it open (QA-013).
            observer = await _join_observer(room)
            # Wait until the caller is in and recording, so Gaya's greeting is on the tape.
            caller_id = await _wait_ready(lk, room)
            print("[practice] caller ready, sending Gaya in to answer")
            await lk.agent_dispatch.create_dispatch(api.CreateAgentDispatchRequest(
                agent_name=GAYA_NAME, room=room))
            deadline = time.time() + s.max_seconds + 45
            gaya_seen = False
            while time.time() < deadline:
                await asyncio.sleep(2)
                try:
                    parts = (await lk.room.list_participants(api.ListParticipantsRequest(room=room))).participants
                except api.TwirpError as e:  # ServerError: room gone
                    print(f"[practice] room is gone ({e.message}); treating the call as over")
                    break
                ids = {p.identity for p in parts}
                if not gaya_seen and len(ids - {caller_id, OBSERVER}) > 0:
                    gaya_seen = True
                    print("[practice] Gaya joined; call in progress")
                if caller_id not in ids:
                    break
            else:
                print("[practice] time limit passed; closing the room")
            if not gaya_seen:
                print("[practice] WARNING: Gaya never joined the room; check gaya-worker.log")
        finally:
            if observer is not None:
                await observer.disconnect()
            try:
                await lk.room.delete_room(api.DeleteRoomRequest(room=room))
            except api.TwirpError:
                pass
    await asyncio.sleep(3)  # let the caller's shutdown callback write meta.json
    return out


def _keyterms() -> list[str]:
    """Names the caller should hear correctly: the lab's spoken name and the agent's name."""
    from ..frontdesk.prompts import spoken_name
    from ..lab_info import load_lab
    lab = load_lab()
    return [spoken_name(lab.name), lab.assistant_name]


async def _join_observer(room: str):
    """Join as a silent standard participant: publishes nothing, subscribes to nothing."""
    from livekit import api, rtc

    token = (api.AccessToken().with_identity(OBSERVER).with_name("VoiceQA observer")
             .with_grants(api.VideoGrants(room_join=True, room=room, can_publish=False,
                                          can_publish_data=False, can_subscribe=False)).to_jwt())
    r = rtc.Room()
    await r.connect(os.environ["LIVEKIT_URL"], token, rtc.RoomOptions(auto_subscribe=False))
    return r


async def _wait_ready(lk, room: str) -> str:
    from livekit import api

    deadline = time.time() + READY_TIMEOUT
    while time.time() < deadline:
        res = await lk.room.list_participants(api.ListParticipantsRequest(room=room))
        for p in res.participants:
            if p.attributes.get("voiceqa") == "ready":
                return p.identity
        await asyncio.sleep(1)
    raise RuntimeError(f"caller was not ready within {READY_TIMEOUT} s")


def summarise(out: Path) -> None:
    meta = out / "meta.json"
    if meta.exists():
        m = json.loads(meta.read_text(encoding="utf-8"))
        print(f"[practice] ended: {m['ended_because']}, {m['seconds']} s, {m['turns']} turns, "
              f"caller TTS {m['caller_tts_chars']} of {m['caller_tts_char_cap']} chars")
        lat = m.get("latency_median_s") or {}
        if lat:
            print("[practice] caller median seconds: " +
                  ", ".join(f"{k} {v}" for k, v in lat.items() if v is not None))
    else:
        print("[practice] no meta.json: the caller did not finish cleanly; check caller-worker.log")
    for name in ("call.ogg", "call.txt"):
        p = out / name
        print(f"[practice] {name}: {p if p.exists() else 'MISSING'}")
    txt = out / "call.txt"
    if txt.exists():
        print("\n" + txt.read_text(encoding="utf-8"))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="VoiceQA practice call against Gaya (no phone line).")
    ap.add_argument("--scenario", required=True, help="caller scenario id(s), e.g. C08 or C01,C08")
    ap.add_argument("--confirm", action="store_true", help="actually run (spends API credits)")
    args = ap.parse_args(argv)
    ids = parse_ids(args.scenario)
    scenarios = [get_caller_scenario(i) for i in ids]
    if not args.confirm:
        plan(scenarios)
        return 0
    preflight()
    limit = load_settings().max_calls_per_run
    if len(scenarios) > limit:
        sys.exit(f"{len(scenarios)} calls asked, VOICE_MAX_CALLS_PER_RUN allows {limit}")

    logs_dir = CALLS / f"workers-{datetime.now():%Y%m%d-%H%M%S}"
    logs_dir.mkdir(parents=True, exist_ok=True)
    logs = [logs_dir / "gaya-worker.log", logs_dir / "caller-worker.log"]
    procs = [start_worker("gaya_voice.frontdesk.agent", logs[0], {"GAYA_AGENT_NAME": GAYA_NAME}),
             start_worker("gaya_voice.voiceqa.caller.agent", logs[1], {})]
    try:
        print(f"[practice] starting workers (logs in {logs_dir}) ...")
        wait_registered(logs, procs)
        for s in scenarios:
            summarise(asyncio.run(one_call(s)))
    finally:
        stop_workers(procs)
        print("[practice] workers stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
