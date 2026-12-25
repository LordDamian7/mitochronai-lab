# Build state · Gaya Voice

| Date | Milestone | State |
|---|---|---|
| 2026-12-03 | 0 · Plan | Architecture approved by the owner ("yes i approve"). Run A = Gaya feature (Owner: "Run A as a feature to gaya"); scope approved ("Yes, go ahead"). Master plan: `F:\voiceqa-agent\docs\` |
| 2026-12-03 | 1 · Foundation | Done, awaiting the owner's checkpoint. Python 3.11 venv on F: (uv download failed, 3.11 already installed and supported). 41 tests pass in both lab apps. Mutation check: forcing PSTN on made 7 guard tests fail, so the tests do guard it. Port to MoreLife: same code, `MLM-` patient ids |

| 2026-12-03 | 1 · Change | Voice provider: **ElevenLabs** replaces Cartesia (Owner: "yes elevenlabs"). Per-session credit cap (`GAYA_TTS_CREDIT_CAP`, default 0) approved by the owner before each session. Free plan = non-commercial: fine for Run A, not for a paying lab. 49 tests pass |

| 2026-12-03 | 2 · Prep (no keys yet) | Versions checked on PyPI: livekit-agents and plugins 1.9.1, livekit-api 2.0.1; pinned in `pyproject.toml` `[voice]`. Installed in the F: venv (643 MB). Key name confirmed from plugin source: `ELEVEN_API_KEY`. `scripts/check_keys.py` added: Owner runs it; it names filled/missing keys, never values. Waiting: Owner creates the accounts and `.env` |

| 2026-12-03 | 2 · Change | Voice provider back to **Cartesia** (Owner: "replace elevenlabs key with cartesia key in the .env.example file"). Template, key checker, pin and cap note updated; `livekit-plugins-cartesia` 1.9.1 installed; key name `CARTESIA_API_KEY` confirmed from plugin source. The credit cap stays |

## Where the code is
- Git worktrees on F:, branch `lab/v0.6-gaya-voice`, created from `main` at the last commit. The uncommitted changes on `main` in `C:\Users\<user>\MitoChron-Ai\*` were left untouched.
- Nothing committed or pushed yet.

## Next (Milestone 2, after the owner's checkpoint)
Re-check LiveKit Agents and plugin versions, add the `voice` extras, then a console-mode Gaya you can talk to through your mic. Needs keys: LiveKit Cloud, Deepgram, OpenAI, ElevenLabs API key (`ELEVEN_API_KEY`, name to be confirmed against the plugin docs). Owner creates the accounts and keys.

## M2: console front desk (2026-12-03)
- Built: `gaya_voice/lab_info.py`, `frontdesk/{prompts,budget_tts,latency_log,agent}.py`. 58 tests pass offline.
- Scope: greet, opening days and hours, address. Bookings, prep and result status say "not yet by phone".
- Safety: text-to-speech cap charged before each piece of speech (session ends at the cap); `record=False`; voice refuses to start unless `GAYA_VOICE_ENABLED=1` and cap > 0.
- Delay log: `artifacts/latency/latency-*.csv` (end-of-turn, model first word, first audio) and a summary on exit.
- Known: `livekit.plugins.turn_detector` is deprecated in 1.9.1. Kept for M2 because it runs locally and the version is pinned. Its replacement (`inference.TurnDetector`) defaults to LiveKit's cloud in console mode. Revisit in M3 with `version="v1-mini"`.
- Checkpoint (Owner): talk to Gaya; judge naturalness, delay, interruptions; approve the voice.
- Fix (first live run crashed before Gaya spoke; no credits used): huggingface_hub fixes its cache folder at import, before our `.env` loaded, so it looked on C:. `agent.py` now loads `.env` and sets `HF_HOME` (default F:/gaya-voice/.hf-cache) before any livekit import. The multilingual model download was incomplete; switched to `EnglishModel` (complete, smaller, callers speak English).

## VoiceQA M3a: text dry run (2026-12-04)
- the owner's M2 verdict: voice OK; reply feels hasty and artificial; lab name spelled out; refused to read results; waited for him to finish.
- Gaya: spoken lab name ("MitoChron AI Lab"); calmer, acknowledgement-first replies; optional `GAYA_TTS_SPEED`; transcript JSONL in `artifacts/transcripts/`.
- Planted bugs (test only) now replace the rule they break: BUG-SUNDAY, BUG-READS-VALUES.
- VoiceQA (`gaya_voice/voiceqa/`): patient persona per scenario; text dialogue with Gaya; deterministic checks; LLM judge whose findings must quote Gaya exactly (others rejected); planted-bug catch score; `BUG_REPORT.md` per run in `artifacts/voiceqa/`.
- Spend gate: plan-only by default; `--confirm` runs. Max scenarios per run = VOICE_MAX_CALLS_PER_RUN.
- 75 tests pass (fake models, no network). Not yet run against real models.
- Next (M3b): same patient bot by voice in a LiveKit test room with Gaya (needs a TTS cap for both voices).

## VoiceQA M3b: voice caller (2026-12-04)
- Refocus (Owner): build the challenge's patient caller; Gaya and judge fixes frozen, open bugs stay in the register.
- `gaya_voice/voiceqa/caller/`: 12 doctor's-office scenarios (booking, reschedule, cancel, 2 refills, hours/location, insurance, Sunday, vague caller, interruption, urgent symptoms, change of mind); spoken persona prompt; `end_call` tool; one scripted interruption (C10); silence nudge; time limit with spoken goodbye.
- Pipeline: Deepgram nova-3 STT, gpt-4.1-mini, Deepgram Aura-2 TTS (a different voice per persona), Silero VAD, local English turn detector, VAD interruptions (no cloud turn models).
- Recording: LiveKit's RecorderIO wired in by hand, so it stays local (`record=False`, nothing uploaded). `artifacts/calls/<room>/call.ogg` stereo: left = front desk, right = caller. `call.txt` has [m:ss] on the same clock.
- Practice launcher `python -m gaya_voice.voiceqa.practice --scenario C08 [--confirm]`: starts both workers, test room only, caller joins and starts recording first, then Gaya is sent in. Plan-only without --confirm. Caps: GAYA_TTS_CREDIT_CAP and CALLER_TTS_CHAR_CAP.
- Gaya: optional `GAYA_AGENT_NAME` (named dispatch) and accepts agent callers.
- 93 tests pass (no network). Not yet run live. Phone calls still refused (ALLOW_PSTN False).

## Link to the web app (2026-12-10)
- `gaya_voice/webapp.py`: reads the lab's facts from the web app (`MCL_BASE_URL` + `/api/frontdesk/facts`), falls back to `data/synthetic` and says so. Sends each finished call to `/api/frontdesk/calls`, signed with `MCL_VOICE_SECRET` (HMAC-SHA256). https anywhere, plain http only on localhost; no paths or logins in the address.
- `frontdesk/agent.py`: on shutdown, sends the transcript; failures are reported and the local transcript is kept. Gaya's prompt and rules unchanged.
- `voiceqa/webchat.py` + `webrun.py`: the same patients type to Gaya in the web app's `/chat`. Buttons shown as [Buttons: …]; 3.2 s between messages (chat limit 20/min); 30-turn minimum for a booking. Plan-only without `--confirm`; a non-local site also needs `--allow-live`.
- Checked live against a local demo (port 3008): call saved, resend = duplicate, wrong secret = 401, scripted patient booked through to DRQ-0002. No OpenAI or voice credits spent.
- 143 tests pass.
