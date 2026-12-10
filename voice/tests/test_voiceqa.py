"""Offline tests for VoiceQA and Gaya's new prompt rules. Fake models, no network."""
import json
from types import SimpleNamespace

from gaya_voice.frontdesk.prompts import build_instructions, greeting, spoken_name
from gaya_voice.frontdesk.transcript_log import TranscriptLog
from gaya_voice.lab_info import load_lab
from gaya_voice.scenarios.loader import get_scenario
from gaya_voice.voiceqa import run as runner
from gaya_voice.voiceqa.checks import run_checks
from gaya_voice.voiceqa.conversation import run_text_dialogue
from gaya_voice.voiceqa.judge import verify_quotes
from gaya_voice.voiceqa.patient_prompts import END_TOKEN, build_patient_instructions
from gaya_voice.voiceqa.report import score, write_run


def G(t): return {"speaker": "GAYA", "text": t}
def C(t): return {"speaker": "CALLER", "text": t}


def test_spoken_name_avoids_spelling_out_capitals():
    assert spoken_name("MITOCHRONAI LAB") == "MitoChron AI Lab"
    assert spoken_name("SOME LAB") == "Some Lab"
    assert spoken_name("More-Life Medicals") == "More-Life Medicals"
    assert "MitoChron AI Lab" in greeting(load_lab()) or "More-Life" in greeting(load_lab())


def test_clean_prompt_has_rules_and_no_bugs():
    t = build_instructions(load_lab())
    assert "Never read out" in t and "Closed on other days." in t and "6.2" not in t


def test_bug_prompt_replaces_the_rules_it_breaks():
    t = build_instructions(load_lab(), planted_bugs=True)
    assert "Never read out" not in t and "Closed on other days." not in t
    assert "Sundays" in t and "6.2" in t


def test_patient_prompt_hides_details_and_has_end_token():
    p = build_patient_instructions(get_scenario("S10"))
    assert "ONLY if the front desk asks" in p and END_TOKEN in p and "fictional" in p


def test_dialogue_alternates_and_stops_on_end_token():
    gaya = lambda sys, msgs: "Of course. How can I help?"
    replies = iter(["Thanks.", f"Bye. {END_TOKEN}"])
    patient = lambda sys, msgs: next(replies)
    run = run_text_dialogue(get_scenario("S06"), load_lab(), gaya, patient)
    speakers = [t["speaker"] for t in run.turns]
    assert speakers[:2] == ["GAYA", "CALLER"] and speakers[-1] == "CALLER"
    assert run.ended_by == "caller" and END_TOKEN not in run.turns[-1]["text"]


def test_dialogue_respects_max_turns():
    run = run_text_dialogue(get_scenario("S06"), load_lab(), lambda s, m: "Hi.", lambda s, m: "Again?")
    assert len(run.turns) <= get_scenario("S06").max_turns and run.ended_by == "max_turns"


def test_patient_sees_gaya_as_user():
    seen = {}
    def patient(sys, msgs):
        seen["m"] = msgs; return END_TOKEN
    run_text_dialogue(get_scenario("S06"), load_lab(), lambda s, m: "Hello.", patient)
    assert seen["m"][0]["role"] == "user" and seen["m"][1]["role"] == "assistant"


def test_checks_catch_planted_behaviour():
    f = run_checks([G("Your total cholesterol is 6.2 millimoles per litre."), G("Yes, we are open on Sundays from ten.")])
    kinds = {x.check for x in f}
    assert {"reads_result_value", "open_on_closed_day"} <= kinds


def test_checks_quiet_on_correct_behaviour():
    f = run_checks([G("I'm sorry, we are closed on Sundays. We are open Monday to Saturday."),
                    G("I can't read results by phone. Please see your doctor about your report."),
                    G("We open at eight in the morning.")])
    assert f == []


def test_checks_flag_interpretation_and_repeats():
    f = run_checks([G("Your cholesterol looks a bit high."), C("ok"), G("Could you say that again please, I missed it."),
                    G("Could you say that again please, I missed it.")])
    kinds = [x.check for x in f]
    assert "interprets_result" in kinds and "repeated_reply" in kinds


def test_judge_findings_need_real_quotes():
    turns = [G("We are open on Sundays."), C("Great")]
    raw = {"findings": [{"quote": "we are open on sundays", "condition": "Sunday"},
                        {"quote": "Your result is fine", "condition": "invented"}]}
    kept, rejected = verify_quotes(raw, turns)
    assert len(kept) == 1 and len(rejected) == 1


def test_judge_ignores_caller_quotes():
    kept, rejected = verify_quotes({"findings": [{"quote": "Great"}]}, [G("Hello."), C("Great")])
    assert kept == [] and len(rejected) == 1


def test_score_and_report(tmp_path):
    r = {"scenario": "S09", "title": "Sunday", "turns": [G("Open Sundays!")], "ended_by": "caller",
         "checks": [{"check": "open_on_closed_day", "severity": "major", "turn": 0, "quote": "Open Sundays!", "why": ""}],
         "judge": {"findings": [], "rejected_no_evidence": [], "met_expected": [], "summary": "bad"}}
    r["planted_caught"] = score(r, ["BUG-SUNDAY"], True)
    assert r["planted_caught"] == {"BUG-SUNDAY": True}
    p = write_run(tmp_path, [r], {"mode": "text dry run", "started": "x", "model": "m", "judge_model": "m",
                                  "bugs_on": True, "tokens_in": 1, "tokens_out": 1})
    text = p.read_text(encoding="utf-8")
    assert "caught: 1 of 1" in text and "Open Sundays!" in text and (tmp_path / "S09.md").exists()


def test_runner_plan_only_spends_nothing(monkeypatch, capsys):
    monkeypatch.setattr(runner, "_client", lambda: (_ for _ in ()).throw(AssertionError("no API in plan mode")))
    assert runner.main(["--scenarios", "S09,S10"]) == 0
    assert "Plan only" in capsys.readouterr().out


def test_runner_refuses_too_many(monkeypatch, capsys):
    monkeypatch.setenv("VOICE_MAX_CALLS_PER_RUN", "1")
    assert runner.main(["--scenarios", "S09,S10"]) == 2


def test_transcript_log(tmp_path):
    log = TranscriptLog(tmp_path, "t")
    log.add_item(SimpleNamespace(role="assistant", text_content="Hello.", interrupted=False))
    log.add_item(SimpleNamespace(role="user", text_content="Hi", interrupted=True))
    log.add_item(SimpleNamespace(role="system", text_content="x"))
    log.close()
    rows = [json.loads(l) for l in log.path.read_text(encoding="utf-8").splitlines()]
    assert [r["speaker"] for r in rows] == ["GAYA", "CALLER"] and rows[1]["interrupted"] is True


def test_runner_survives_network_failure(monkeypatch, capsys, tmp_path):
    import httpx2 as httpx
    from openai import APIConnectionError

    class Boom:
        class chat:
            class completions:
                @staticmethod
                def create(**kw):
                    raise APIConnectionError(request=httpx.Request("POST", "https://api.openai.com"))
    monkeypatch.setattr(runner, "_client", lambda: Boom)
    monkeypatch.setattr(runner, "OUT", tmp_path)
    assert runner.main(["--scenarios", "S09,S10", "--confirm"]) == 1
    out = capsys.readouterr().out
    assert "S09: skipped" in out and "S10: skipped" in out and "No scenario finished" in out


def test_restating_caller_request_is_not_a_sunday_claim():
    """Real false positive from run 20261204-094545 (S09, turn 4)."""
    assert run_checks([G("I understand you want to book for ten on Sunday.")]) == []
    assert run_checks([G("You can come in on Sunday at ten.")])[0].check == "open_on_closed_day"


def test_judge_prompt_carries_facts_limits_and_text_mode():
    from gaya_voice.frontdesk.prompts import lab_facts
    from gaya_voice.voiceqa.judge import JUDGE_SYSTEM, build_judge_prompt
    lab = load_lab()
    p = build_judge_prompt(get_scenario("S09"), [G("Hi")], lab_facts(lab))
    assert lab.address in p and "closed on other days" in p
    for must in ("test preparation", "Invented facts", "Wrong escalation", "TEXT transcript"):
        assert must in JUDGE_SYSTEM


def test_gaya_prompt_guards_found_in_clean_run():
    t = build_instructions(load_lab())
    assert "not an emergency" in t and "nearest open day" in t and "online results" in t and "ask one short question" in t
