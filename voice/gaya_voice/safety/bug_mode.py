"""Planted-bug mode: lets the test harness make Gaya misbehave on purpose,
so we can measure how many bugs VoiceQA finds and how many it invents.

It is a lock with two keys: GAYA_ENV=test AND GAYA_BUG_MODE=1.
Asking for bugs outside test mode is an error, never a silent no-op,
so a misconfigured lab PC fails loudly instead of shipping a broken Gaya.
"""
from __future__ import annotations

import os


class BugModeMisuse(RuntimeError):
    pass


def bug_mode_enabled() -> bool:
    wanted = os.environ.get("GAYA_BUG_MODE", "0").strip()
    env = os.environ.get("GAYA_ENV", "dev").strip().lower()
    if wanted not in {"0", "1"}:
        raise BugModeMisuse(f"GAYA_BUG_MODE must be 0 or 1, not {wanted!r}")
    if wanted == "1" and env != "test":
        raise BugModeMisuse("GAYA_BUG_MODE=1 is only allowed when GAYA_ENV=test")
    return wanted == "1"
