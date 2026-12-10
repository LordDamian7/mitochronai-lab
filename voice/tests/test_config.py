import pytest

from gaya_voice.config import load_settings


def test_defaults(monkeypatch):
    for k in ("GAYA_ENV", "GAYA_VOICE_ENABLED", "VOICE_MAX_CALL_SECONDS", "VOICE_MAX_CALLS_PER_RUN", "GAYA_TTS_CREDIT_CAP"):
        monkeypatch.delenv(k, raising=False)
    s = load_settings()
    assert (s.env, s.voice_enabled, s.max_call_seconds, s.max_calls_per_run) == ("dev", False, 180, 10)
    assert s.tts_credit_cap == 0


@pytest.mark.parametrize("k,v", [("VOICE_MAX_CALL_SECONDS", "900"), ("VOICE_MAX_CALLS_PER_RUN", "11"),
                                 ("VOICE_MAX_CALLS_PER_RUN", "0"), ("GAYA_ENV", "staging")])
def test_limits_enforced(monkeypatch, k, v):
    monkeypatch.setenv(k, v)
    with pytest.raises(ValueError):
        load_settings()
