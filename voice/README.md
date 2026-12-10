# Gaya Voice (Run A · learning build)

Gaya Voice is a phone front desk for the lab, plus **VoiceQA**, a patient simulator that calls Gaya and reports bugs with transcript evidence. All patient data is synthetic.

Status: **Milestone 1 done** (skeleton, config, safety locks, scenario schema, 49 tests). Voice: Cartesia (Owner, 2026-12-03; switched back from ElevenLabs). No voice code yet, no provider keys, no calls.

## Gaya's voice rules
- Status only by phone ("ready", "awaiting approval", "not yet"). Never reads result values, never interprets.
- Checks identity before any patient-specific detail.
- Hands off to a person for anything clinical, urgent or unclear.
- Off unless a lab switches it on (`GAYA_VOICE_ENABLED=1`). Voice audio and text go to cloud providers, so this is a per-lab choice.

## Safety locks
| Lock | Where | What it does |
|---|---|---|
| Destination guard | `gaya_voice/safety/destination_guard.py` | VoiceQA may join only rooms named `gaya-voice-test-…`. **Every phone number is refused.** PSTN is switched off in code (`ALLOW_PSTN = False`), so no `.env`, scenario, argument or LLM output can turn it on |
| Planted-bug mode | `gaya_voice/safety/bug_mode.py` | Needs two keys: `GAYA_ENV=test` and `GAYA_BUG_MODE=1`. Asking for bugs outside test mode raises an error instead of failing silently |
| Scenario schema | `gaya_voice/scenarios/schema.py` | Strict: unknown fields are errors, so a scenario can't carry a phone number or room |
| Text-to-speech credit cap | `gaya_voice/safety/tts_budget.py` | Each text is charged before it goes to text-to-speech, at a pessimistic 1 credit per character. Over the cap it is refused. `GAYA_TTS_CREDIT_CAP` defaults to 0 (no speech); Owner approves the number before each session |
| Config limits | `gaya_voice/config.py` | Max call 30–300 s; max 10 calls per run; credit cap 0–10,000 |

## Run the tests (Windows)
```powershell
cd F:\gaya-voice\mitochronai-lab\voice
.\.venv\Scripts\python.exe -m pytest -q
```
Expected: `49 passed`.

## Layout
```
voice/
  gaya_voice/config.py
  gaya_voice/safety/destination_guard.py, bug_mode.py, tts_budget.py
  gaya_voice/scenarios/schema.py, loader.py, patient_scenarios.json (10 scenarios)
  tests/            # 49 tests
  docs/BUILD_STATE.md, LEARNING_LOG.md
```

## Link to the MitochronAi Lab web app (optional)
Set `MCL_BASE_URL` (e.g. `http://127.0.0.1:3007`) to read the lab's hours and address from the web app, and `MCL_VOICE_SECRET` (the same 32+ character secret as the web server) to send each finished call to its **Conversations and calls** page. Without them, Gaya Voice works from `data/synthetic` and keeps transcripts locally only.

Test the web chat with VoiceQA's patients (plan only; add `--confirm` to spend tokens):
```powershell
.\.venv\Scripts\python.exe -m gaya_voice.voiceqa.webrun --base http://127.0.0.1:3007 --scenarios S01,S08
```
