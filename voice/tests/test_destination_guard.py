import pytest

from gaya_voice.safety import destination_guard as g


@pytest.mark.parametrize("room", ["gaya-voice-test-s01", "gaya-voice-test-run3-s10", "gaya-voice-test-a",
                                  "voiceqa-call-c01-20261205-101500"])
def test_allowed_rooms(room):
    assert g.check_room(room) == room


@pytest.mark.parametrize("room", [
    "", "gaya-voice-test-", "gaya-voice-prod-s01", "other-room", "GAYA-VOICE-TEST-S01",
    "gaya-voice-test-s01\n", " gaya-voice-test-s01", "gaya-voice-test-s01/../x",
    "gaya-voice-test-" + "a" * 60, None, 123, ["gaya-voice-test-s01"], "voiceqa-call-", "voiceqa-call-a/b",
])
def test_refused_rooms(room):
    with pytest.raises(g.DestinationRefused):
        g.check_room(room)


@pytest.mark.parametrize("number", ["+18054398008", "+1 (805) 439-8008", "+1-805-439-8008"])
def test_only_the_challenge_line_is_allowed(number):
    assert g.check_phone(number) == "+18054398008"


@pytest.mark.parametrize("number", ["+18054398009", "18054398008", "+2348000000000", "08000000000",
                                    "+18054398008;+15550000000", "", None, 18054398008])
def test_every_other_number_refused(number):
    with pytest.raises(g.DestinationRefused):
        g.check_phone(number)


def test_exactly_one_number_allowed():
    assert g.ALLOWED_NUMBERS == frozenset({"+18054398008"})


def test_env_cannot_add_a_number(monkeypatch):
    monkeypatch.setenv("ALLOWED_NUMBERS", "+15550000000")
    monkeypatch.setenv("VOICEQA_DESTINATION", "+15550000000")
    with pytest.raises(g.DestinationRefused):
        g.check_phone("+15550000000")


def test_switch_off_refuses_everything(monkeypatch):
    monkeypatch.setattr(g, "ALLOW_PSTN", False)
    with pytest.raises(g.DestinationRefused):
        g.check_phone("+18054398008")
