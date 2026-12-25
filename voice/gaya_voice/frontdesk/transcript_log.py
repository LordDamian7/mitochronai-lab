"""Timestamped two-speaker transcript, one JSON line per turn.
Speakers: GAYA (the agent) and CALLER (the person or the VoiceQA patient bot)."""
from __future__ import annotations

import json
import time
from pathlib import Path

ROLE_TO_SPEAKER = {"assistant": "GAYA", "user": "CALLER"}


class TranscriptLog:
    def __init__(self, out_dir: Path, stem: str | None = None) -> None:
        out_dir.mkdir(parents=True, exist_ok=True)
        self.path = out_dir / f"{stem or time.strftime('transcript-%Y%m%d-%H%M%S')}.jsonl"
        self._fh = self.path.open("w", encoding="utf-8")
        self._t0 = time.monotonic()
        self.turns: list[dict] = []

    def add(self, speaker: str, text: str, interrupted: bool = False) -> None:
        text = (text or "").strip()
        if not text:
            return
        turn = {"t": round(time.monotonic() - self._t0, 2), "speaker": speaker, "text": text}
        if interrupted:
            turn["interrupted"] = True
        self.turns.append(turn)
        self._fh.write(json.dumps(turn, ensure_ascii=False) + "\n")
        self._fh.flush()

    def add_item(self, item: object) -> None:
        """Takes a LiveKit ChatMessage (role, text_content, interrupted)."""
        speaker = ROLE_TO_SPEAKER.get(getattr(item, "role", ""), "")
        if speaker:
            self.add(speaker, getattr(item, "text_content", "") or "", bool(getattr(item, "interrupted", False)))

    def close(self) -> None:
        if not self._fh.closed:
            self._fh.close()
