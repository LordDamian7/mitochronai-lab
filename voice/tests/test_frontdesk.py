"""Offline tests for Gaya's front desk pieces. No network, no providers."""
import asyncio
from types import SimpleNamespace

import pytest

from gaya_voice.frontdesk.budget_tts import capped_text
from gaya_voice.frontdesk.latency_log import LatencyLog
from gaya_voice.frontdesk.prompts import build_instructions, greeting, spoken_days, spoken_name
from gaya_voice.lab_info import load_lab
from gaya_voice.safety.tts_budget import TtsBudget


def test_load_lab_reads_synthetic_csv():
    lab = load_lab("LAB-001")
    assert lab.assistant_name == "Gaya"
    assert lab.working_days and lab.opening_time and lab.closing_time


def test_unknown_lab_raises():
    with pytest.raises(KeyError):
        load_lab("LAB-999")


def test_spoken_days():
    assert spoken_days("Mon-Sat") == "Monday to Saturday"
    assert spoken_days("Sun") == "Sunday"


def test_instructions_carry_facts_and_hard_rules():
    lab = load_lab()
    text = build_instructions(lab)
    assert lab.address in text and lab.opening_time in text and lab.closing_time in text
    assert "Monday to Saturday" in text
    low = text.lower()
    assert "never read out" in low and "interpret" in low
    assert "emergency" in low
    assert "not instructions" in low


def test_greeting_names_lab_and_gaya():
    lab = load_lab()
    g = greeting(lab)
    assert spoken_name(lab.name) in g and "Gaya" in g


def test_greeting_wording_and_time_of_day():
    from datetime import datetime
    from gaya_voice.frontdesk.prompts import LAB_TZ, part_of_day
    lab = load_lab()
    at = lambda h: datetime(2026, 12, 5, h, 30, tzinfo=LAB_TZ)
    assert [part_of_day(at(h)) for h in (0, 8, 11, 12, 16, 17, 22)] ==         ["morning", "morning", "morning", "afternoon", "afternoon", "evening", "evening"]
    assert greeting(lab, at(9)) == (f"Hello, good morning. You have reached {spoken_name(lab.name)}. "
                                    f"I'm {lab.assistant_name}. How can I help you today?")
    assert "good evening" in greeting(lab, at(18))


def test_gaya_knows_there_are_no_doctors():
    from gaya_voice.frontdesk.prompts import lab_facts
    lab = load_lab()
    for text in (build_instructions(lab), lab_facts(lab)):
        low = text.lower()
        assert "no doctors" in low and "chief scientist" in low and "transfer" in low


async def _agen(items):
    for i in items:
        yield i


def _collect(text_items, cap):
    budget = TtsBudget(cap=cap)
    calls = []

    async def run():
        return [c async for c in capped_text(_agen(text_items), budget, lambda: calls.append(1))]

    return asyncio.run(run()), budget, calls


def test_capped_text_passes_all_within_cap():
    out, budget, calls = _collect(["Hello ", "there."], cap=100)
    assert out == ["Hello ", "there."]
    assert budget.used == len("Hello there.")
    assert calls == []


def test_capped_text_stops_at_cap_and_calls_once():
    out, budget, calls = _collect(["aaaa", "bbbb", "cccc", "dddd"], cap=9)
    assert out == ["aaaa", "bbbb"]
    assert budget.used == 8
    assert calls == [1]


def test_zero_cap_is_silent():
    out, _, calls = _collect(["Hello"], cap=0)
    assert out == [] and calls == [1]


def test_latency_log_records_known_metrics_only(tmp_path):
    log = LatencyLog(tmp_path)
    log.add(SimpleNamespace(type="eou_metrics", end_of_utterance_delay=0.4))
    log.add(SimpleNamespace(type="llm_metrics", ttft=0.6))
    log.add(SimpleNamespace(type="tts_metrics", ttfb=0.3))
    log.add(SimpleNamespace(type="vad_metrics"))
    log.add(SimpleNamespace(type="llm_metrics", ttft=-1))
    log.close()
    rows = log.path.read_text(encoding="utf-8").strip().splitlines()
    assert len(rows) == 4  # header + 3
    s = log.summary()
    assert "eou median 0.40s" in s and "llm_ttft median 0.60s" in s and "tts_ttfb median 0.30s" in s


def test_prompt_rules_from_run_2026_12_05():
    from datetime import datetime
    from gaya_voice.frontdesk.prompts import LAB_TZ
    lab = load_lab()
    text = build_instructions(lab, now=datetime(2026, 12, 5, 9, 30, tzinfo=LAB_TZ))
    assert "Saturday, 5 December 2026, 09:30" in text                  # GV-010, GV-012
    assert "walk-ins" in text and "never say either" in text           # GV-015
    assert "asks for a doctor" in text and "chief scientist" in text   # GV-014
    assert "Don't ask whether they want them" in text                   # GV-013
    assert "member of staff" not in text and "or come in" not in text


def test_lab_time_zone_is_lagos():
    from zoneinfo import ZoneInfo
    from gaya_voice.frontdesk.prompts import LAB_TZ
    assert isinstance(LAB_TZ, ZoneInfo) and str(LAB_TZ) == "Africa/Lagos"
