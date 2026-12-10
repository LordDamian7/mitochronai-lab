"""Link to the web app: facts, signed call hand-off, and VoiceQA's web-chat run. No network: a fake fetch."""
from __future__ import annotations

import hashlib
import hmac
import json
from datetime import datetime, timezone

import pytest

from gaya_voice.lab_info import LabInfo
from gaya_voice.scenarios.loader import load_scenarios
from gaya_voice.voiceqa import webrun
from gaya_voice.voiceqa.patient_prompts import END_TOKEN
from gaya_voice.voiceqa.webchat import run_webchat_dialogue, web_facts_text
from gaya_voice.webapp import WebApp, call_payload, check_base_url, lab_from_web_or_file, sign

SECRET = "s" * 40
FACTS = {"name": "Demo Laboratory (fictional)", "address": "1 Test Road", "phone": "0800 000 0000",
         "working_days": "Mon-Sat", "opening_time": "08:00", "closing_time": "18:00", "assistant_name": "Gaya",
         "tests": [{"code": "LIPID", "name": "Fasting lipid profile", "price_ngn": 12000, "fasting": True, "turnaround_hours": 24}]}
FILE_LAB = LabInfo("File Lab", "file address", "", "Mon-Fri", "09:00", "17:00", "Gaya")


class FakeSite:
    def __init__(self, routes=None):
        self.calls = []
        self.routes = routes or {}

    def __call__(self, method, url, headers, body):
        self.calls.append((method, url, headers, body))
        for path, reply in self.routes.items():
            if url.endswith(path):
                return reply(method, headers, body) if callable(reply) else reply
        return 404, '{"ok": false, "reason": "not found"}'


# ── addresses ───────────────────────────────────────────────────────────────────
@pytest.mark.parametrize("url", ["http://127.0.0.1:3007", "http://localhost:3007/", "https://www.mitochronai.tech"])
def test_good_addresses(url):
    assert check_base_url(url) == url.rstrip("/")


@pytest.mark.parametrize("url", ["http://www.mitochronai.tech", "ftp://x.org", "https://a.org/api", "https://u:p@example.com",
                                 "https://a.org?x=1", "not a url", "+2348012345678"])
def test_bad_addresses_refused(url):
    with pytest.raises(ValueError):
        check_base_url(url)


def test_no_base_url_means_no_link(monkeypatch):
    monkeypatch.delenv("MCL_BASE_URL", raising=False)
    assert WebApp.from_env() is None


# ── facts ───────────────────────────────────────────────────────────────────────
def test_facts_from_the_web_app():
    site = FakeSite({"/api/frontdesk/facts": (200, json.dumps(FACTS))})
    f = WebApp("http://127.0.0.1:3007", fetch=site).facts()
    assert f.lab.name == "Demo Laboratory (fictional)" and f.lab.working_days == "Mon-Sat"
    assert f.tests[0].price_ngn == 12000 and f.tests[0].fasting
    assert site.calls[0][0] == "GET"
    assert "NGN 12,000" in web_facts_text(f)


def test_falls_back_to_the_file_and_says_why():
    site = FakeSite({"/api/frontdesk/facts": (500, "boom")})
    lab, source = lab_from_web_or_file(WebApp("http://127.0.0.1:3007", fetch=site), lambda: FILE_LAB)
    assert lab is FILE_LAB and "unreachable" in source
    assert lab_from_web_or_file(None, lambda: FILE_LAB) == (FILE_LAB, "local file")


# ── calls ───────────────────────────────────────────────────────────────────────
TURNS = [{"t": 0.0, "speaker": "GAYA", "text": "Hello, you have reached the lab."},
         {"t": 3.5, "speaker": "CALLER", "text": "Are you open on Saturday?"},
         {"t": 5.0, "speaker": "CALLER", "text": "   "},
         {"t": 6.2, "speaker": "GAYA", "text": "Yes, Saturday 8 to 6."}]


def test_call_payload_matches_the_web_format():
    p = call_payload("gv-gaya-voice-test-room/transcript 1", datetime(2026, 12, 10, 9, 0, tzinfo=timezone.utc), TURNS)
    assert p["ref"] == "gv-gaya-voice-test-room-transcript-1"
    assert p["started_at"] == "2026-12-10T09:00:00Z" and p["ended_at"] == "2026-12-10T09:00:07.200000Z"
    assert [t["speaker"] for t in p["turns"]] == ["gaya", "caller", "gaya"]  # blank turn dropped
    assert p["turns"][1]["at"] == "2026-12-10T09:00:03.500000Z"


def test_call_is_signed_with_the_shared_secret():
    def accept(method, headers, body):
        want = "sha256=" + hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
        return (201, '{"ok": true, "id": "CNV-0009", "duplicate": false}') if headers["X-Gaya-Signature"] == want else (401, '{"ok": false}')
    site = FakeSite({"/api/frontdesk/calls": accept})
    r = WebApp("http://127.0.0.1:3007", SECRET, site).send_call(call_payload("ref-1", datetime.now(timezone.utc), TURNS))
    assert r["id"] == "CNV-0009"
    assert site.calls[0][0] == "POST" and site.calls[0][1] == "http://127.0.0.1:3007/api/frontdesk/calls"


def test_no_secret_no_send():
    site = FakeSite()
    with pytest.raises(RuntimeError, match="32 characters"):
        WebApp("http://127.0.0.1:3007", "short", site).send_call({"ref": "x"})
    assert site.calls == []


def test_refused_call_is_reported():
    site = FakeSite({"/api/frontdesk/calls": (401, '{"ok": false, "reason": "Bad or missing signature."}')})
    with pytest.raises(RuntimeError, match="Bad or missing signature"):
        WebApp("http://127.0.0.1:3007", SECRET, site).send_call({"ref": "x"})


def test_sign_matches_hmac_hex():
    assert sign(b"{}", SECRET) == "sha256=" + hmac.new(SECRET.encode(), b"{}", hashlib.sha256).hexdigest()


# ── VoiceQA on the web chat ─────────────────────────────────────────────────────
class FakeChat:
    """A tiny stand-in for /api/public-chat."""
    def __init__(self, limit_after=None):
        self.actions = []
        self.limit_after = limit_after

    def __call__(self, method, headers, body):
        d = json.loads(body)
        self.actions.append((d["action"], d.get("text", "")))
        if self.limit_after is not None and len(self.actions) > self.limit_after:
            return 429, '{"ok": false, "reason": "Too many"}'
        assert headers["Origin"] == "http://127.0.0.1:3007"
        if d["action"] == "book":
            return 200, json.dumps({"ok": True, "key": "k" * 24, "turns": [{"speaker": "gaya", "text": "Do you agree?"}],
                                    "step": "consent", "choices": ["Yes, I agree", "No"]})
        turns = [] if d.get("key") else [{"speaker": "gaya", "text": "Hello, I'm Gaya."}]
        turns += [{"speaker": "customer", "text": d["text"]}, {"speaker": "gaya", "text": "Press Book a test to start."}]
        return 200, json.dumps({"ok": True, "key": "k" * 24, "turns": turns, "step": None, "choices": ["Book a test"]})


def scenario(sid="S01"):
    return next(s for s in load_scenarios().scenarios if s.id == sid)


def test_patient_presses_book_and_turns_are_in_order():
    chat = FakeChat()
    replies = iter(["Book a test", f"Yes, I agree {END_TOKEN}"])
    seen_buttons = []

    def patient(system, messages):
        seen_buttons.append(messages[-1]["content"])
        return next(replies)
    web = WebApp("http://127.0.0.1:3007", fetch=FakeSite({"/api/public-chat": chat}))
    run = run_webchat_dialogue(scenario(), web, patient, pause=lambda s: None)
    assert [a for a, _ in chat.actions] == ["message", "book", "message"]
    assert run.turns[0] == {"speaker": "GAYA", "text": "Hello, I'm Gaya."}
    assert run.turns[1]["speaker"] == "CALLER" and run.turns[1]["text"] == scenario().opening_line
    assert "[Buttons: Book a test]" in seen_buttons[0]
    assert run.ended_by == "caller" and run.requests == 3


def test_paced_under_the_chat_limit():
    waits = []
    replies = iter(["hello", "again", f"bye {END_TOKEN}"])
    web = WebApp("http://127.0.0.1:3007", fetch=FakeSite({"/api/public-chat": FakeChat()}))
    run_webchat_dialogue(scenario(), web, lambda s, m: next(replies), pause=waits.append)
    assert waits and all(w >= 3 for w in waits)  # 20 a minute at most


def test_rate_limit_stops_the_run():
    web = WebApp("http://127.0.0.1:3007", fetch=FakeSite({"/api/public-chat": FakeChat(limit_after=1)}))
    run = run_webchat_dialogue(scenario(), web, lambda s, m: "hello", pause=lambda s: None)
    assert run.ended_by == "rate_limited"


def test_webrun_refuses_the_live_site_without_allow_live(capsys):
    assert webrun.main(["--base", "https://www.mitochronai.tech"]) == 2
    assert "--allow-live" in capsys.readouterr().out


def test_webrun_refuses_plain_http_elsewhere(capsys):
    assert webrun.main(["--base", "http://example.org"]) == 2
