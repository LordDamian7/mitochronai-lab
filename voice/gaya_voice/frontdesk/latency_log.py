"""Writes per-turn timing to a CSV so reply delay is measured, not guessed.

Rows: wall-clock time, kind, seconds.
- eou: how long after the other side stopped speaking the agent decided the turn was over
- stt_final: of that, how long until speech-to-text gave its final words
- llm_ttft: time to the model's first word
- tts_ttfb: time to the first audio from text-to-speech
Their sum per turn is roughly the delay the caller hears.
"""
from __future__ import annotations

import csv
import time
from pathlib import Path
from statistics import median

FIELDS = {"eou_metrics": [("eou", "end_of_utterance_delay"), ("stt_final", "transcription_delay")],
          "llm_metrics": [("llm_ttft", "ttft")],
          "tts_metrics": [("tts_ttfb", "ttfb")]}


class LatencyLog:
    def __init__(self, out_dir: Path, name: str | None = None) -> None:
        out_dir.mkdir(parents=True, exist_ok=True)
        self.path = out_dir / (name or time.strftime("latency-%Y%m%d-%H%M%S.csv"))
        self._fh = self.path.open("w", encoding="utf-8", newline="")
        self._w = csv.writer(self._fh)
        self._w.writerow(["time", "kind", "seconds"])
        self.values: dict[str, list[float]] = {k: [] for spec in FIELDS.values() for k, _ in spec}

    def add(self, metrics: object) -> None:
        for kind, attr in FIELDS.get(getattr(metrics, "type", ""), []):
            secs = float(getattr(metrics, attr, -1))
            if secs < 0:
                continue
            self.values[kind].append(secs)
            self._w.writerow([time.strftime("%H:%M:%S"), kind, f"{secs:.3f}"])
        self._fh.flush()

    def record(self, kind: str, secs: float) -> None:
        """Log a measurement that is not a LiveKit metric, e.g. the reply gap the other side hears."""
        self.values.setdefault(kind, []).append(secs)
        self._w.writerow([time.strftime("%H:%M:%S"), kind, f"{secs:.3f}"])
        self._fh.flush()

    def medians(self) -> dict[str, float | None]:
        return {k: (round(median(v), 3) if v else None) for k, v in self.values.items()}

    def summary(self) -> str:
        parts = []
        for kind, vals in self.values.items():
            parts.append(f"{kind} median {median(vals):.2f}s (n={len(vals)})" if vals else f"{kind} no data")
        return "; ".join(parts)

    def close(self) -> None:
        if not self._fh.closed:
            self._fh.close()
