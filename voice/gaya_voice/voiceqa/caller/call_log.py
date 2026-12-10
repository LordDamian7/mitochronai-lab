"""Two-speaker call transcript with timestamps on the recording's clock.

Times are seconds from the start of call.ogg, so a bug report can say "call.txt at 1:23"
and the same moment is at 1:23 in the audio. A turn's time is when that speaker STARTED talking
(from LiveKit's speaking-state events, fed in with mark_start). If no start was seen, the time the
text was committed is used instead, which can trail the audio by several seconds (QA-015).
"""
from __future__ import annotations

import json
import time
from pathlib import Path

AGENT, CALLER = "AGENT", "CALLER"


def mmss(seconds: float) -> str:
    s = max(0, int(round(seconds)))
    return f"{s // 60}:{s % 60:02d}"


class CallLog:
    def __init__(self, out_dir: Path, stem: str, t0: float | None = None) -> None:
        out_dir.mkdir(parents=True, exist_ok=True)
        self.txt_path = out_dir / f"{stem}.txt"
        self.jsonl_path = out_dir / f"{stem}.jsonl"
        self.t0 = t0 if t0 is not None else time.time()
        self.turns: list[dict] = []
        self._pending: dict | None = None
        self._start: dict[str, float] = {}   # first speaking moment since that speaker's last turn
        self._txt = self.txt_path.open("w", encoding="utf-8")
        self._jsonl = self.jsonl_path.open("w", encoding="utf-8")

    def add(self, speaker: str, text: str, at: float, interrupted: bool = False) -> dict:
        """Buffer a turn. Back-to-back pieces from the same speaker are joined into one line, because short
        pauses split one spoken reply into several pieces (run 2026-12-05: one Gaya reply became 4 lines)."""
        p = self._pending
        if p and p["speaker"] == speaker and not p.get("interrupted"):
            p["text"] = f"{p['text']} {text.strip()}"
            if interrupted:
                p["interrupted"] = True
            return p
        self._flush()
        t = round(at - self.t0, 2)
        self._pending = {"t": t, "at": mmss(t), "speaker": speaker, "text": text.strip()}
        if interrupted:
            self._pending["interrupted"] = True
        return self._pending

    def _flush(self) -> None:
        turn, self._pending = self._pending, None
        if turn is None:
            return
        speaker, interrupted = turn["speaker"], turn.get("interrupted", False)
        self.turns.append(turn)
        mark = " [cut off]" if interrupted else ""
        self._txt.write(f"[{turn['at']}] {speaker}: {turn['text']}{mark}\n")
        self._jsonl.write(json.dumps(turn, ensure_ascii=False) + "\n")
        self._txt.flush()
        self._jsonl.flush()

    def mark_start(self, speaker: str, at: float) -> None:
        """Note when a speaker begins talking; the first mark since their last turn wins."""
        self._start.setdefault(speaker, at)

    def add_item(self, item: object) -> dict | None:
        """Log a LiveKit ChatMessage. The caller bot is 'assistant'; the office's agent is 'user'."""
        role = getattr(item, "role", None)
        if role not in ("user", "assistant"):
            return None
        text = getattr(item, "text_content", None) or ""
        if not text.strip():
            return None
        speaker = CALLER if role == "assistant" else AGENT
        at = self._start.pop(speaker, None) or getattr(item, "created_at", time.time())
        return self.add(speaker, text, at, bool(getattr(item, "interrupted", False)))

    def close(self) -> None:
        if not self._txt.closed:
            self._flush()
        for f in (self._txt, self._jsonl):
            if not f.closed:
                f.close()
