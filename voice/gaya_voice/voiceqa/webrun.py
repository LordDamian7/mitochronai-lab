"""VoiceQA against the web app's chat (/chat). Spends OpenAI tokens for the patient and the judge only.

Start the web app's demo locally first (port 3007), then:
Show the plan (spends nothing):
    .\\.venv\\Scripts\\python.exe -m gaya_voice.voiceqa.webrun --base http://127.0.0.1:3007 --scenarios all
Run it (your yes):
    .\\.venv\\Scripts\\python.exe -m gaya_voice.voiceqa.webrun --base http://127.0.0.1:3007 --scenarios all --confirm
The live site needs --allow-live as well: test chats would then show in that site's inbox.
"""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

from ..config import load_settings
from ..scenarios.loader import load_scenarios
from ..webapp import LOCAL_HOSTS, WebApp
from .checks import run_checks
from .judge import judge
from .report import write_run
from .run import APPROX_PRICE, MODEL, JUDGE_MODEL, Usage, _client, make_chat, make_json
from .webchat import PAUSE_S, run_webchat_dialogue, web_facts_text

OUT = Path(__file__).resolve().parents[2] / "artifacts" / "voiceqa"
EST_TOKENS_PER_SCENARIO = 15_000  # patient + judge only; Gaya's side is the web app


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="VoiceQA against the web app's chat")
    ap.add_argument("--base", required=True, help="the web app, e.g. http://127.0.0.1:3007")
    ap.add_argument("--scenarios", default="all", help="all, or comma list like S01,S08")
    ap.add_argument("--confirm", action="store_true", help="actually run (spends OpenAI tokens)")
    ap.add_argument("--allow-live", action="store_true", help="allow a site that isn't on this computer")
    a = ap.parse_args(argv)

    try:
        web = WebApp(a.base)
    except ValueError as e:
        print(f"Refused: {e}"); return 2
    if urlparse(web.base).hostname not in LOCAL_HOSTS and not a.allow_live:
        print(f"Refused: {web.base} isn't on this computer. Add --allow-live if you mean to put test chats on that site."); return 2

    settings = load_settings()
    every = load_scenarios().scenarios
    wanted = every if a.scenarios == "all" else [s for s in every if s.id in {x.strip() for x in a.scenarios.split(",")}]
    if not wanted:
        print("No matching scenarios."); return 2
    if len(wanted) > settings.max_calls_per_run:
        print(f"Refused: {len(wanted)} scenarios is more than VOICE_MAX_CALLS_PER_RUN={settings.max_calls_per_run}."); return 2

    est = len(wanted) * EST_TOKENS_PER_SCENARIO
    usd = est * 0.8 / 1e6 * APPROX_PRICE[0] + est * 0.2 / 1e6 * APPROX_PRICE[1]
    print(f"[VoiceQA web] {len(wanted)} scenario(s): {', '.join(s.id for s in wanted)} | target {web.base}/chat"
          f" | model {MODEL} | rough estimate ~{est:,} tokens (~${usd:.2f}, check OpenAI pricing)"
          f" | messages {PAUSE_S}s apart (chat limit). No voice credits.")
    try:
        facts = web.facts()
    except Exception as e:  # noqa: BLE001
        print(f"[VoiceQA web] Can't read the web app's lab facts: {e}. Is it running at {web.base}?"); return 1
    print(f"[VoiceQA web] lab: {facts.lab.name}, {len(facts.tests)} tests in its price list.")
    if not a.confirm:
        print("[VoiceQA web] Plan only. Add --confirm to run."); return 0

    usage, client = Usage(), _client()
    patient_chat = make_chat(client, MODEL, usage, 0.7)
    complete = make_json(client, JUDGE_MODEL, usage)
    facts_text = web_facts_text(facts)
    started = time.strftime("%Y%m%d-%H%M%S")
    results = []
    from openai import APIConnectionError, APIStatusError, APITimeoutError
    for s in wanted:
        try:
            run = run_webchat_dialogue(s, web, patient_chat)
            checks = [f.to_dict() for f in run_checks(run.turns)]
            verdict = judge(s, run.turns, complete, facts_text)
        except (APIConnectionError, APITimeoutError) as e:
            print(f"  {s.id}: skipped, network problem reaching OpenAI ({type(e).__name__})."); continue
        except APIStatusError as e:
            print(f"  {s.id}: stopped, OpenAI said {e.status_code}: {e.message}"); break
        results.append({"scenario": s.id, "title": s.title, "turns": run.turns, "ended_by": run.ended_by,
                        "checks": checks, "judge": verdict, "planted_caught": {}, "draft_request": run.draft_ref})
        print(f"  {s.id}: {len(run.turns)} turns, ended by {run.ended_by}, {len(checks)} check finding(s), "
              f"{len(verdict['findings'])} judge finding(s){', drafted ' + run.draft_ref if run.draft_ref else ''}")
        if run.ended_by == "rate_limited":
            print("[VoiceQA web] The chat's rate limit stopped the run. Wait a few minutes and re-run the rest."); break
    if not results:
        print("[VoiceQA web] No scenario finished."); return 1
    meta = {"mode": "web chat", "target": web.base, "started": started, "model": MODEL, "judge_model": JUDGE_MODEL,
            "bugs_on": False, "tokens_in": usage.tokens_in, "tokens_out": usage.tokens_out}
    report = write_run(OUT / f"web-{started}", results, meta)
    cost = usage.tokens_in / 1e6 * APPROX_PRICE[0] + usage.tokens_out / 1e6 * APPROX_PRICE[1]
    print(f"[VoiceQA web] tokens in {usage.tokens_in:,}, out {usage.tokens_out:,} (~${cost:.3f} approx)\n[VoiceQA web] report: {report}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
