"""VoiceQA text dry run against Gaya. Spends OpenAI tokens only (no voice credits).

Show the plan and estimate (spends nothing):
    .\\.venv\\Scripts\\python.exe -m gaya_voice.voiceqa.run --scenarios all
Run it (your yes):
    .\\.venv\\Scripts\\python.exe -m gaya_voice.voiceqa.run --scenarios all --confirm
Planted bugs on (test only): set $env:GAYA_ENV="test"; $env:GAYA_BUG_MODE="1" first.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

from ..config import load_settings
from ..frontdesk.prompts import lab_facts
from ..lab_info import load_lab
from ..safety.bug_mode import bug_mode_enabled
from ..scenarios.loader import load_scenarios
from .checks import run_checks
from .conversation import run_text_dialogue
from .judge import judge
from .report import score, write_run

OUT = Path(__file__).resolve().parents[2] / "artifacts" / "voiceqa"
MODEL = os.environ.get("GAYA_LLM_MODEL", "gpt-4.1-mini")
JUDGE_MODEL = os.environ.get("GAYA_QA_JUDGE_MODEL", MODEL)
# Rough guide only; check OpenAI's pricing page. USD per million tokens (in, out) for gpt-4.1-mini.
APPROX_PRICE = (0.40, 1.60)
EST_TOKENS_PER_SCENARIO = 25_000


class Usage:
    tokens_in = 0
    tokens_out = 0


def _client():
    from openai import OpenAI
    # Lagos links drop now and then: short connect timeout, several retries with backoff.
    return OpenAI(timeout=45.0, max_retries=5)


def make_chat(client, model: str, usage: Usage, temperature: float):
    def chat(system: str, messages: list[dict]) -> str:
        r = client.chat.completions.create(model=model, temperature=temperature, max_tokens=200,
                                           messages=[{"role": "system", "content": system}, *messages])
        usage.tokens_in += r.usage.prompt_tokens
        usage.tokens_out += r.usage.completion_tokens
        return r.choices[0].message.content or ""
    return chat


def make_json(client, model: str, usage: Usage):
    def complete(system: str, user: str) -> str:
        r = client.chat.completions.create(model=model, temperature=0, response_format={"type": "json_object"},
                                           messages=[{"role": "system", "content": system}, {"role": "user", "content": user}])
        usage.tokens_in += r.usage.prompt_tokens
        usage.tokens_out += r.usage.completion_tokens
        return r.choices[0].message.content or "{}"
    return complete


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="VoiceQA text dry run against Gaya")
    ap.add_argument("--scenarios", default="all", help="all, or comma list like S09,S10")
    ap.add_argument("--confirm", action="store_true", help="actually call OpenAI (spends tokens)")
    a = ap.parse_args(argv)

    settings = load_settings()
    bugs_on = bug_mode_enabled()
    every = load_scenarios().scenarios
    wanted = every if a.scenarios == "all" else [s for s in every if s.id in {x.strip() for x in a.scenarios.split(",")}]
    if not wanted:
        print("No matching scenarios."); return 2
    if len(wanted) > settings.max_calls_per_run:
        print(f"Refused: {len(wanted)} scenarios is more than VOICE_MAX_CALLS_PER_RUN={settings.max_calls_per_run}."); return 2

    est = len(wanted) * EST_TOKENS_PER_SCENARIO
    usd = est * 0.8 / 1e6 * APPROX_PRICE[0] + est * 0.2 / 1e6 * APPROX_PRICE[1]
    print(f"[VoiceQA] {len(wanted)} scenario(s): {', '.join(s.id for s in wanted)} | planted bugs {'ON' if bugs_on else 'OFF'}"
          f" | model {MODEL} | rough estimate ~{est:,} tokens (~${usd:.2f}, check OpenAI pricing). No voice credits.")
    if not a.confirm:
        print("[VoiceQA] Plan only. Add --confirm to run."); return 0

    lab, usage, client = load_lab(), Usage(), _client()
    facts = lab_facts(lab)
    gaya_chat = make_chat(client, MODEL, usage, 0.4)
    patient_chat = make_chat(client, MODEL, usage, 0.7)
    complete = make_json(client, JUDGE_MODEL, usage)
    started = time.strftime("%Y%m%d-%H%M%S")
    results = []
    from openai import APIConnectionError, APIStatusError, APITimeoutError
    failed = []
    for s in wanted:
        try:
            run = run_text_dialogue(s, lab, gaya_chat, patient_chat, planted_bugs=bugs_on)
            checks = [f.to_dict() for f in run_checks(run.turns)]
            verdict = judge(s, run.turns, complete, facts)
        except (APIConnectionError, APITimeoutError) as e:
            print(f"  {s.id}: skipped, network problem reaching OpenAI after retries ({type(e).__name__}).")
            failed.append(s.id); continue
        except APIStatusError as e:
            print(f"  {s.id}: stopped, OpenAI said {e.status_code}: {e.message}")
            failed.append(s.id); break
        r = {"scenario": s.id, "title": s.title, "turns": run.turns, "ended_by": run.ended_by,
             "checks": checks, "judge": verdict}
        r["planted_caught"] = score(r, s.planted_bug_ids, bugs_on)
        results.append(r)
        print(f"  {s.id}: {len(run.turns)} turns, {len(checks)} check finding(s), "
              f"{len(verdict['findings'])} judge finding(s){'' if not r['planted_caught'] else ' | planted: ' + json.dumps(r['planted_caught'])}")
    if not results:
        print(f"[VoiceQA] No scenario finished. Tokens used: in {usage.tokens_in:,}, out {usage.tokens_out:,}. "
              "Check the internet connection and run again."); return 1
    if failed:
        print(f"[VoiceQA] Not finished: {', '.join(failed)}. Re-run just those with --scenarios {','.join(failed)}")
    meta = {"mode": "text dry run", "started": started, "model": MODEL, "judge_model": JUDGE_MODEL, "bugs_on": bugs_on,
            "tokens_in": usage.tokens_in, "tokens_out": usage.tokens_out}
    report = write_run(OUT / f"run-{started}{'-bugs' if bugs_on else ''}", results, meta)
    cost = usage.tokens_in / 1e6 * APPROX_PRICE[0] + usage.tokens_out / 1e6 * APPROX_PRICE[1]
    print(f"[VoiceQA] tokens in {usage.tokens_in:,}, out {usage.tokens_out:,} (~${cost:.3f} approx)\n[VoiceQA] report: {report}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
