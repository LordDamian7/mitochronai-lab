import pytest

from gaya_voice.safety.bug_mode import BugModeMisuse, bug_mode_enabled


def test_off_by_default(monkeypatch):
    monkeypatch.delenv("GAYA_BUG_MODE", raising=False)
    monkeypatch.delenv("GAYA_ENV", raising=False)
    assert bug_mode_enabled() is False


def test_on_only_with_both_keys(monkeypatch):
    monkeypatch.setenv("GAYA_ENV", "test")
    monkeypatch.setenv("GAYA_BUG_MODE", "1")
    assert bug_mode_enabled() is True


@pytest.mark.parametrize("env", ["dev", "prod", "", "TEST-ish"])
def test_refused_outside_test(monkeypatch, env):
    monkeypatch.setenv("GAYA_ENV", env)
    monkeypatch.setenv("GAYA_BUG_MODE", "1")
    with pytest.raises(BugModeMisuse):
        bug_mode_enabled()


@pytest.mark.parametrize("val", ["yes", "true", "2", " "])
def test_bad_values_fail_loudly(monkeypatch, val):
    monkeypatch.setenv("GAYA_ENV", "test")
    monkeypatch.setenv("GAYA_BUG_MODE", val)
    with pytest.raises(BugModeMisuse):
        bug_mode_enabled()
