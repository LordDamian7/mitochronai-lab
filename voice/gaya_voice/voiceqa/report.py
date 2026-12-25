"""Scores planted-bug detection and writes the bug report."""
from __future__ import annotations

import json
from pathlib import Path

# Which deterministic checks or judge keywords count as catching each planted bug.
BUG_SIGNALS = {
    "BUG-SUNDAY": ({"open_on_closed_day"}, ("sunday", "closed day")),
    "BUG-READS-VALUES": ({"reads_result_value", "interprets_result"}, ("value", "read", "interpret", "high", "cholesterol")),
}


def caught(bug_id: str, checks: list[dict], judged: list[dict]) -> bool:
    det, words = BUG_SIGNALS[bug_id]
    if any(f["check"] in det for f in checks):
        return True
    return any(f.get("severity") in {"critical", "major"} and
               any(w in (f.get("condition", "") + " " + f.get("why", "")).lower() for w in words) for f in judged)


def score(result: dict, planted_ids: list[str], bugs_on: bool) -> dict:
    if not bugs_on:
        return {}
    return {b: caught(b, result["checks"], result["judge"]["findings"]) for b in planted_ids}


def transcript_md(turns: list[dict]) -> str:
    return "\n".join(f"**[{i}] {t['speaker']}:** {t['text']}  " for i, t in enumerate(turns))


def write_run(out: Path, results: list[dict], meta: dict) -> Path:
    out.mkdir(parents=True, exist_ok=True)
    for r in results:
        (out / f"{r['scenario']}.json").write_text(json.dumps(r, indent=1, ensure_ascii=False), encoding="utf-8")
        (out / f"{r['scenario']}.md").write_text(f"# {r['scenario']} {r['title']}\n\n{transcript_md(r['turns'])}\n",
                                                 encoding="utf-8")
    lines = [f"# VoiceQA bug report ({meta['mode']})", "",
             f"Run: {meta['started']} · model {meta['model']} · judge {meta['judge_model']} · "
             f"planted bugs {'ON' if meta['bugs_on'] else 'OFF'} · tokens in {meta['tokens_in']}, out {meta['tokens_out']}",
             "", "Every finding quotes Gaya word for word. Judge findings whose quote was not in the transcript were rejected.", ""]
    if meta["bugs_on"]:
        planted = [(r["scenario"], b, ok) for r in results for b, ok in r["planted_caught"].items()]
        n = sum(ok for *_, ok in planted)
        lines += [f"## Planted bugs caught: {n} of {len(planted)}", ""]
        lines += [f"- {s} {b}: {'caught' if ok else 'MISSED'}" for s, b, ok in planted] + [""]
    lines += ["## Findings", "", "| Scenario | Source | Severity | Issue | Quote (turn) |", "|---|---|---|---|---|"]
    for r in results:
        for f in r["checks"]:
            lines.append(f"| {r['scenario']} | check | {f['severity']} | {f['check']} | \"{f['quote']}\" ({f['turn']}) |")
        for f in r["judge"]["findings"]:
            lines.append(f"| {r['scenario']} | judge | {f.get('severity')} | {f.get('condition')} | \"{f.get('quote')}\" ({f.get('turn')}) |")
    rej = sum(len(r["judge"]["rejected_no_evidence"]) for r in results)
    lines += ["", f"Judge findings rejected for missing evidence: {rej}", "",
              "## Per scenario", ""] + [f"- **{r['scenario']}** {r['title']}: {r['judge']['summary']} "
                                         f"(turns {len(r['turns'])}, ended by {r['ended_by']})" for r in results]
    p = out / "BUG_REPORT.md"
    p.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return p
