"""VoiceQA voice caller: scenarios, persona, call log, launcher plan mode. No network, no spend."""
from __future__ import annotations

import json
import subprocess
from datetime import datetime
from types import SimpleNamespace

import pytest

from gaya_voice.safety.destination_guard import DestinationRefused, check_phone, check_room
from gaya_voice.voiceqa import practice
from gaya_voice.voiceqa.caller.call_log import AGENT, CALLER, CallLog, mmss
from gaya_voice.voiceqa.caller.persona import build_caller_instructions, spoken_dob
from gaya_voice.voiceqa.caller.scenarios import get_caller_scenario, load_caller_scenarios


def test_scenarios_cover_the_challenge_list():
    ss = load_caller_scenarios().scenarios
    assert len(ss) >= 12
    cats = {s.category for s in ss}
    for needed in ["booking", "reschedule", "cancel", "refill", "hours_location", "insurance",
                   "unclear", "interruption"]:
        assert needed in cats, needed


def test_interruption_scenario_has_a_short_line():
    s = get_caller_scenario("C10")
    assert s.interrupt_line and len(s.interrupt_line.split()) <= 15


def test_scenarios_hold_no_phone_numbers():
    import re
    raw = re.sub(r"\b\d{4}-\d{2}-\d{2}\b", "", json.dumps(load_caller_scenarios().model_dump()))
    assert not re.search(r"\+?\d[\d\s().-]{7,}\d", raw), "a scenario contains something like a phone number"


def test_persona_is_spoken_and_ends_with_the_tool():
    s = get_caller_scenario("C08")
    text = build_caller_instructions(s)
    assert s.goal in text
    assert "end_call" in text
    assert "[END]" not in text
    assert "April 17, 1996" in text
    assert "receptionist speaks first" in text


def test_spoken_dob():
    assert spoken_dob("1999-10-03") == "October 3, 1999"


def test_unknown_voice_name_is_rejected():
    from pydantic import ValidationError
    from gaya_voice.voiceqa.caller.scenarios import Persona
    with pytest.raises(ValidationError):
        Persona(name="X", date_of_birth="2000-01-01", manner="m", voice="eleven-labs-rachel")


def test_mmss():
    assert mmss(0) == "0:00"
    assert mmss(83.4) == "1:23"
    assert mmss(-2) == "0:00"


def test_call_log_maps_roles_and_times(tmp_path):
    log = CallLog(tmp_path, "call", t0=1000.0)
    log.add_item(SimpleNamespace(role="user", text_content="Hello, you've reached the clinic.",
                                 created_at=1002.0, interrupted=False))
    log.add_item(SimpleNamespace(role="assistant", text_content="Hi, can I come in Sunday?",
                                 created_at=1083.0, interrupted=True))
    log.add_item(SimpleNamespace(role="system", text_content="ignored", created_at=1090.0))
    log.add_item(SimpleNamespace(role="user", text_content="   ", created_at=1091.0))
    log.close()
    lines = (tmp_path / "call.txt").read_text(encoding="utf-8").splitlines()
    assert lines == ["[0:02] AGENT: Hello, you've reached the clinic.",
                     "[1:23] CALLER: Hi, can I come in Sunday? [cut off]"]
    turns = [json.loads(x) for x in (tmp_path / "call.jsonl").read_text(encoding="utf-8").splitlines()]
    assert [t["speaker"] for t in turns] == [AGENT, CALLER]
    assert turns[1]["interrupted"] is True


def test_room_names_pass_the_guard():
    r = practice.room_for("C08", datetime(2026, 12, 4, 15, 30, 12))
    assert r == "gaya-voice-test-c08-20261204-153012"
    assert check_room(r) == r


def test_only_the_challenge_line_can_be_dialled():
    assert check_phone("+18054398008") == "+18054398008"
    with pytest.raises(DestinationRefused):
        check_phone("+15550000000")


def test_realcall_plan_only_dials_nothing(monkeypatch, capsys):
    from gaya_voice.voiceqa import realcall
    def boom(*a, **k):
        raise AssertionError("plan-only mode must not start a process")
    monkeypatch.setattr(subprocess, "Popen", boom)
    assert realcall.main(["--scenario", "C01,C02"]) == 0
    out = capsys.readouterr().out
    assert "PLAN ONLY" in out and "+18054398008" in out


def test_realcall_rooms_pass_the_guard():
    from gaya_voice.voiceqa import realcall
    r = realcall.room_for("C01", datetime(2026, 12, 5, 10, 15, 0))
    assert r == "voiceqa-call-c01-20261205-101500" and check_room(r) == r


def test_realcall_preflight_refuses_without_switches(monkeypatch):
    from gaya_voice.voiceqa import realcall
    monkeypatch.setattr(realcall, "load_dotenv", lambda: None)
    for k in ["GAYA_VOICE_ENABLED", "VOICEQA_REAL_CALLS", "CALLER_TTS_CHAR_CAP", "LIVEKIT_SIP_OUTBOUND_TRUNK_ID"]:
        monkeypatch.delenv(k, raising=False)
    with pytest.raises(SystemExit) as e:
        realcall.preflight()
    msg = str(e.value)
    assert "VOICEQA_REAL_CALLS" in msg and "LIVEKIT_SIP_OUTBOUND_TRUNK_ID" in msg


def test_parse_ids():
    assert practice.parse_ids("c01, C08") == ["C01", "C08"]
    with pytest.raises(KeyError):
        practice.parse_ids("C99")
    with pytest.raises(SystemExit):
        practice.parse_ids(" , ")


def test_plan_only_starts_nothing(monkeypatch, capsys):
    def boom(*a, **k):
        raise AssertionError("plan-only mode must not start a process")
    monkeypatch.setattr(subprocess, "Popen", boom)
    assert practice.main(["--scenario", "C08"]) == 0
    out = capsys.readouterr().out
    assert "PLAN ONLY" in out and "No phone number is dialled" in out


def test_preflight_refuses_without_caps(monkeypatch):
    monkeypatch.setattr(practice, "load_dotenv", lambda: None)
    for k in ["GAYA_VOICE_ENABLED", "GAYA_TTS_CREDIT_CAP", "CALLER_TTS_CHAR_CAP"]:
        monkeypatch.delenv(k, raising=False)
    with pytest.raises(SystemExit) as e:
        practice.preflight()
    assert "CALLER_TTS_CHAR_CAP" in str(e.value)


def test_caller_metadata_parsing():
    agent = pytest.importorskip("gaya_voice.voiceqa.caller.agent")
    assert agent.parse_metadata('{"scenario": "C08"}') == "C08"
    with pytest.raises(KeyError):
        agent.parse_metadata('{"scenario": "C99"}')
    with pytest.raises(ValueError):
        agent.parse_metadata("not json")
    with pytest.raises(KeyError):
        agent.parse_metadata('{"scenario": "+18054398008"}')


def test_workers_register_only_the_english_turn_model():
    """QA-010: worker mode loads every registered turn model; the multilingual one is not downloaded."""
    pytest.importorskip("gaya_voice.frontdesk.agent")
    pytest.importorskip("gaya_voice.voiceqa.caller.agent")
    from livekit.agents.inference_runner import _InferenceRunner
    names = set(_InferenceRunner.registered_runners)
    assert "lk_end_of_utterance_multilingual" not in names
    assert any("end_of_utterance" in n for n in names)


def test_call_log_uses_speech_start_not_commit_time(tmp_path):
    """QA-015: a turn is stamped when the speaker began talking, not when the text was committed."""
    log = CallLog(tmp_path, "call", t0=1000.0)
    log.mark_start(AGENT, 1002.0)
    log.mark_start(AGENT, 1004.0)          # a second mark in the same turn is ignored
    log.add_item(SimpleNamespace(role="user", text_content="Clinic, how can I help?",
                                 created_at=1009.0, interrupted=False))
    log.add_item(SimpleNamespace(role="assistant", text_content="Hi.",   # no mark: falls back
                                 created_at=1012.0, interrupted=False))
    log.mark_start(AGENT, 1015.0)          # next turn gets a fresh mark
    log.add_item(SimpleNamespace(role="user", text_content="Go ahead.", created_at=1020.0))
    log.close()
    assert [t["t"] for t in log.turns] == [2.0, 12.0, 15.0]


def test_latency_log_reads_stt_and_records_reply_gap(tmp_path):
    from gaya_voice.frontdesk.latency_log import LatencyLog
    lat = LatencyLog(tmp_path, "latency.csv")
    lat.add(SimpleNamespace(type="eou_metrics", end_of_utterance_delay=0.6, transcription_delay=0.4))
    lat.record("reply_gap", 1.2)
    lat.record("reply_gap", 1.6)
    lat.close()
    m = lat.medians()
    assert m["eou"] == 0.6 and m["stt_final"] == 0.4 and m["reply_gap"] == 1.4
    rows = (tmp_path / "latency.csv").read_text(encoding="utf-8").splitlines()
    assert rows[0] == "time,kind,seconds" and len(rows) == 5


def test_caller_reply_speed_settings_are_tighter_than_defaults():
    """QA-014: the caller waited 2.4-3.9 s before replying with LiveKit's defaults."""
    agent = pytest.importorskip("gaya_voice.voiceqa.caller.agent")
    assert agent.VAD_SILENCE < 0.55
    assert agent.ENDPOINT_MIN < 0.5 and agent.ENDPOINT_MAX <= 0.8
    # voice drafts off: they billed 1147 TTS characters for 469 spoken (run 2026-12-05)
    assert agent.PREEMPTIVE["enabled"] is True and agent.PREEMPTIVE["preemptive_tts"] is False


def test_caller_keyterms_from_metadata():
    agent = pytest.importorskip("gaya_voice.voiceqa.caller.agent")
    raw = json.dumps({"scenario": "C08", "keyterms": ["MitoChron AI Lab", "Gaya", "x" * 41, "rm -rf /;", 3]})
    assert agent.parse_keyterms(raw) == ["MitoChron AI Lab", "Gaya"]
    assert agent.parse_keyterms('{"scenario": "C08"}') == []
    assert agent.parse_keyterms("not json") == []
    assert agent.parse_metadata(raw) == "C08"


def test_launcher_sends_lab_and_agent_names_as_keyterms():
    terms = practice._keyterms()
    assert "Gaya" in terms and len(terms) == 2


def test_call_log_joins_pieces_of_one_reply(tmp_path):
    log = CallLog(tmp_path, "call", t0=0.0)
    for at, txt in [(22.0, "Sure. Let me help."), (24.0, "We don't book by phone yet."), (27.0, "Anything else?")]:
        log.add_item(SimpleNamespace(role="user", text_content=txt, created_at=at))
    log.add_item(SimpleNamespace(role="assistant", text_content="No, thanks. Goodbye.", created_at=35.0))
    log.close()
    lines = (tmp_path / "call.txt").read_text(encoding="utf-8").splitlines()
    assert lines == ["[0:22] AGENT: Sure. Let me help. We don't book by phone yet. Anything else?",
                     "[0:35] CALLER: No, thanks. Goodbye."]
    assert len(log.turns) == 2


def test_caller_only_hangs_up_after_a_goodbye():
    """QA-018: it hung up straight after asking a question (run 2026-12-05 06:47)."""
    agent = pytest.importorskip("gaya_voice.voiceqa.caller.agent")
    assert agent.said_goodbye("No, that's all. Thanks for your help. Goodbye.")
    assert not agent.said_goodbye("Can I come in Sunday at 10 in the morning? I work weekdays from 9 to 5.")



def test_listener_token_is_hidden_and_listen_only(monkeypatch):
    import base64, json as _j
    from gaya_voice.voiceqa.listen import listener_token
    monkeypatch.setenv("LIVEKIT_API_KEY", "k"); monkeypatch.setenv("LIVEKIT_API_SECRET", "s" * 32)
    body = listener_token("voiceqa-call-C01-x").split(".")[1]
    claims = _j.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    v = claims["video"]
    assert v["room"] == "voiceqa-call-C01-x" and v["hidden"] is True
    assert v.get("canPublish") is False and v.get("canPublishData") is False


def test_realcall_has_listen_flag():
    import inspect
    from gaya_voice.voiceqa import realcall
    assert "--listen" in inspect.getsource(realcall.main)
    assert "hear" in inspect.signature(realcall.one_call).parameters
