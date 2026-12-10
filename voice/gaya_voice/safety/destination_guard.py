"""Where VoiceQA may call. The one place this is decided.

Run A (practice) calls only Gaya's own test rooms inside LiveKit (gaya-voice-test-*).
Run B (the challenge) may dial ONE phone number: the challenge's test line, +1-805-439-8008,
from rooms named voiceqa-call-*. Owner approved Run B on 2026-12-05 ("Move on to Run B").

The number is fixed in code, not config: no .env value, scenario file, command-line argument or
LLM output can add another. Changing it needs a code change and a reviewed commit.
"""
from __future__ import annotations

import re

ALLOW_PSTN = True                                  # Run B: phone calls on, to the one number below
ALLOWED_NUMBERS = frozenset({"+18054398008"})      # the challenge test line; nothing else
TEST_ROOM = re.compile(r"gaya-voice-test-[a-z0-9]+(?:-[a-z0-9]+)*")
CALL_ROOM = re.compile(r"voiceqa-call-[a-z0-9]+(?:-[a-z0-9]+)*")
_MAX_ROOM_LEN = 64


class DestinationRefused(Exception):
    """Raised for any destination VoiceQA is not allowed to reach."""


def check_room(room: object) -> str:
    """Return the room name if it is a Gaya test room or a VoiceQA call room, else raise."""
    if not isinstance(room, str):
        raise DestinationRefused("room name must be text")
    if len(room) > _MAX_ROOM_LEN or not (TEST_ROOM.fullmatch(room) or CALL_ROOM.fullmatch(room)):
        raise DestinationRefused(f"not an allowed VoiceQA room: {room!r}")
    return room


def check_phone(number: object) -> str:
    """Return the number in +E.164 form if it is the challenge line, else raise."""
    if not ALLOW_PSTN:
        raise DestinationRefused("phone calls are switched off (ALLOW_PSTN is False)")
    if not isinstance(number, str):
        raise DestinationRefused("phone number must be text")
    n = re.sub(r"[\s().-]", "", number)
    if n not in ALLOWED_NUMBERS:
        raise DestinationRefused(f"not the challenge line: {number!r}")
    return n
