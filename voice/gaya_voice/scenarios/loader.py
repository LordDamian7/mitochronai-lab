from __future__ import annotations

from importlib import resources

from .schema import Scenario, ScenarioSet


def load_scenarios() -> ScenarioSet:
    text = resources.files(__package__).joinpath("patient_scenarios.json").read_text(encoding="utf-8")
    return ScenarioSet.model_validate_json(text)


def get_scenario(scenario_id: str) -> Scenario:
    for s in load_scenarios().scenarios:
        if s.id == scenario_id:
            return s
    raise KeyError(f"no scenario {scenario_id!r}")
