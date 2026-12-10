"""Owner runs this himself: it says which keys in .env are filled, never their values.

    .\.venv\Scripts\python.exe scripts\check_keys.py
"""
from __future__ import annotations

from pathlib import Path

from dotenv import dotenv_values

NEEDED = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET",
          "DEEPGRAM_API_KEY", "OPENAI_API_KEY", "CARTESIA_API_KEY"]
RUN_B = ["TELNYX_API_KEY", "LIVEKIT_SIP_OUTBOUND_TRUNK_ID"]   # only needed for real phone calls


def main() -> int:
    env_path = Path(__file__).resolve().parents[1] / ".env"
    if not env_path.exists():
        print(f"No .env found at {env_path}. Save .env.example as .env and fill it in.")
        return 1
    values = dotenv_values(env_path)
    missing = 0
    for name in NEEDED:
        v = (values.get(name) or "").strip()
        ok = bool(v)
        note = ""
        if name == "LIVEKIT_URL" and ok and not v.startswith("wss://"):
            ok, note = False, " (should start with wss://)"
        print(f"{'OK     ' if ok else 'MISSING'} {name}{note}")
        missing += not ok
    print("Run B (real calls):")
    for name in RUN_B:
        v = (values.get(name) or "").strip()
        note = ""
        if v and v != v.strip("\"' "):
            note = " (remove the quotes or spaces around it)"
        elif name == "TELNYX_API_KEY" and v and not v.startswith("KEY"):
            note = " (Telnyx v2 keys start with KEY)"
        elif name == "LIVEKIT_SIP_OUTBOUND_TRUNK_ID" and v and not v.startswith("ST_"):
            note = " (should start with ST_)"
        print(f"{'OK     ' if v and not note else ('CHECK  ' if v else 'MISSING')} {name}{note}")
    cap = (values.get("GAYA_TTS_CREDIT_CAP") or "0").strip()
    print(f"Text-to-speech credit cap for this session: {cap} (0 = Gaya stays silent)")
    print("All keys present." if not missing else f"{missing} missing.")
    return 1 if missing else 0


if __name__ == "__main__":
    raise SystemExit(main())
