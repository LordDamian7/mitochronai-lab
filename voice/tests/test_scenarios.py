import csv
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from gaya_voice.scenarios.loader import get_scenario, load_scenarios
from gaya_voice.scenarios.schema import Scenario

DATA = Path(__file__).resolve().parents[2] / "data" / "synthetic" / "patients.csv"


def test_ten_scenarios_load():
    s = load_scenarios()
    assert len(s.scenarios) >= 10
    assert get_scenario("S09").category == "closed_day"


def test_patients_match_synthetic_data():
    rows = {r["id"]: r for r in csv.DictReader(DATA.open(encoding="utf-8"))}
    for sc in load_scenarios().scenarios:
        row = rows[sc.patient.synthetic_id]
        assert row["lab_patient_id"] == sc.patient.lab_patient_id
        assert row["full_name"] == sc.patient.full_name
        assert row["date_of_birth"] == sc.patient.date_of_birth


def test_no_scenario_can_carry_a_destination():
    raw = json.loads(load_scenarios().model_dump_json())["scenarios"][0]
    for field in ("phone", "destination", "number", "room"):
        bad = dict(raw, **{field: "+18054398008"})
        with pytest.raises(ValidationError):
            Scenario.model_validate(bad)


def test_unknown_scenario_id():
    with pytest.raises(KeyError):
        get_scenario("S99")
