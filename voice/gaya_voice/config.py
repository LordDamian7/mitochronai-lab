"""Settings from environment variables (.env in dev). Secrets are read here and nowhere else."""
from __future__ import annotations

import os
from dataclasses import dataclass

from dotenv import load_dotenv


def _flag(name: str, default: str = "0") -> bool:
    return os.environ.get(name, default).strip() == "1"


@dataclass(frozen=True)
class Settings:
    env: str
    voice_enabled: bool
    max_call_seconds: int
    max_calls_per_run: int
    tts_credit_cap: int

    @property
    def is_test(self) -> bool:
        return self.env == "test"


def load_settings() -> Settings:
    load_dotenv()
    env = os.environ.get("GAYA_ENV", "dev").strip().lower()
    if env not in {"dev", "test", "prod"}:
        raise ValueError(f"GAYA_ENV must be dev, test or prod, not {env!r}")
    max_secs = int(os.environ.get("VOICE_MAX_CALL_SECONDS", "180"))
    max_calls = int(os.environ.get("VOICE_MAX_CALLS_PER_RUN", "10"))
    if not 30 <= max_secs <= 300:
        raise ValueError("VOICE_MAX_CALL_SECONDS must be between 30 and 300")
    if not 1 <= max_calls <= 10:
        raise ValueError("VOICE_MAX_CALLS_PER_RUN must be between 1 and 10")
    cap = int(os.environ.get("GAYA_TTS_CREDIT_CAP", "0"))
    if not 0 <= cap <= 10_000:
        raise ValueError("GAYA_TTS_CREDIT_CAP must be between 0 and 10000")
    return Settings(env=env, voice_enabled=_flag("GAYA_VOICE_ENABLED"),
                    max_call_seconds=max_secs, max_calls_per_run=max_calls,
                    tts_credit_cap=cap)
