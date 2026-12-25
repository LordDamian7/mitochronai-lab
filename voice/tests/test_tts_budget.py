import pytest

from gaya_voice.config import load_settings
from gaya_voice.safety.tts_budget import BudgetExhausted, TtsBudget


def test_zero_cap_allows_nothing():
    with pytest.raises(BudgetExhausted):
        TtsBudget(cap=0).charge("Hello")


def test_charges_until_cap_then_refuses():
    b = TtsBudget(cap=10)
    b.charge("Hello")          # 5
    b.charge("Hi th")          # 10, exactly at cap
    assert b.remaining == 0
    with pytest.raises(BudgetExhausted):
        b.charge("!")
    assert b.used == 10        # a refused charge is not counted


@pytest.mark.parametrize("cap", [-1, 1.5, "100"])
def test_bad_caps_rejected(cap):
    with pytest.raises(ValueError):
        TtsBudget(cap=cap)


def test_cap_defaults_to_zero(monkeypatch):
    monkeypatch.delenv("GAYA_TTS_CREDIT_CAP", raising=False)
    assert load_settings().tts_credit_cap == 0


@pytest.mark.parametrize("v", ["-5", "20000"])
def test_cap_limits_in_config(monkeypatch, v):
    monkeypatch.setenv("GAYA_TTS_CREDIT_CAP", v)
    with pytest.raises(ValueError):
        load_settings()
