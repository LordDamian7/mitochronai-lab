# Learning log · Gaya Voice

## M1 · The destination guard
1. **Concept.** A guard is code that sits in front of a dangerous action and refuses anything not explicitly allowed. It's an allow-list, not a block-list.
2. **Why it matters.** An LLM plays the patient. If the number to dial came from the model, a scenario file or a setting, one bad prompt or typo could call a stranger. In the real challenge, calling any number other than theirs breaks the rules.
3. **How it works.** `check_room()` accepts only names that fully match `gaya-voice-test-<letters/digits>`. `check_phone()` refuses everything, because `ALLOW_PSTN` is a constant in code. Changing it means editing code, which shows up in review and in git history.
4. **Where it is.** `gaya_voice/safety/destination_guard.py`. The scenario schema backs it up by forbidding extra fields.
5. **Try it.** Open the guard, change `ALLOW_PSTN = False` to `True`, run `pytest -q tests/test_destination_guard.py`, and watch the tests fail. Then change it back.
6. **Check yourself.**
   - Why is the number not in `.env`?
   - What would happen if the guard ran only once, at the start of a run, instead of right before each dial?
7. **Elsewhere.** The same pattern fits any agent action with real-world effects: sending email, payments, deleting files. Allow-list in code, check right before acting, test the refusals.

## M1 · Two-key bug mode
Planted bugs let us score VoiceQA: we know the right answers. Two keys (`GAYA_ENV=test` plus `GAYA_BUG_MODE=1`) mean one wrong setting can't ship a broken Gaya, and a half-set lock fails loudly.

## M1 · Virtual environments and env vars
- `.venv` is a private Python install for this project, so its packages can't clash with others. It lives on F: because C: is nearly full.
- Settings and secrets come from environment variables (`.env` in dev). `.env` is git-ignored, and `.env.example` lists the names with no values.

## M2: how a voice turn flows
Mic audio -> Silero VAD (is someone speaking?) -> Deepgram (speech to text) -> turn detector (has the caller finished?) -> OpenAI model (reply text) -> our cap check -> Cartesia (text to speech) -> speaker.
- The delay the caller hears is roughly end-of-turn wait + model first word + first audio. The CSV logs each, so we tune the biggest one, not a guess.
- The cap sits in `tts_node`: the last step before money is spent on speech. Same idea as the destination guard: check at the point of action.
