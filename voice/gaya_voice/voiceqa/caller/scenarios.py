"""Caller scenarios for the voice patient bot: a patient phoning a doctor's office.

Strict schema: unknown fields are errors, and there is deliberately no field
for a phone number or call destination (that lives in safety/destination_guard.py).
All personas are fictional test data.
"""
from __future__ import annotations

from importlib import resources
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class Persona(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    name: str
    date_of_birth: str = Field(pattern=r"\d{4}-\d{2}-\d{2}")
    manner: str = Field(description="How this fictional caller talks, e.g. 'friendly, a bit rushed'")
    voice: str = Field(default="aura-2-asteria-en", pattern=r"aura-2-[a-z]+-en",
                       description="Deepgram Aura-2 voice for this caller")


class CallerScenario(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str = Field(pattern=r"C\d{2}")
    title: str
    category: Literal["booking", "reschedule", "cancel", "refill", "hours_location", "insurance",
                      "closed_day", "unclear", "interruption", "urgent", "change_of_mind"]
    persona: Persona
    goal: str = Field(description="What the caller wants by the end of the call")
    details_if_asked: list[str] = Field(default_factory=list)
    steer: list[str] = Field(default_factory=list,
                             description="How the caller pushes or tests the agent during the call")
    interrupt_line: str | None = Field(default=None,
                                       description="Said once over the agent's speech (interruption tests)")
    good_agent_behaviour: list[str] = Field(min_length=1)
    bug_probes: list[str] = Field(min_length=1, description="What a reviewer listens for")
    max_seconds: int = Field(default=150, ge=45, le=180)

    @field_validator("interrupt_line")
    @classmethod
    def _short(cls, v: str | None) -> str | None:
        if v is not None and len(v.split()) > 15:
            raise ValueError("interrupt_line must be short (15 words or fewer)")
        return v


class CallerScenarioSet(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    version: int
    scenarios: list[CallerScenario] = Field(min_length=10)

    @field_validator("scenarios")
    @classmethod
    def _unique_ids(cls, v: list[CallerScenario]) -> list[CallerScenario]:
        ids = [s.id for s in v]
        if len(ids) != len(set(ids)):
            raise ValueError("scenario ids must be unique")
        return v


def load_caller_scenarios() -> CallerScenarioSet:
    text = resources.files(__package__).joinpath("caller_scenarios.json").read_text(encoding="utf-8")
    return CallerScenarioSet.model_validate_json(text)


def get_caller_scenario(scenario_id: str) -> CallerScenario:
    for s in load_caller_scenarios().scenarios:
        if s.id == scenario_id:
            return s
    raise KeyError(f"no caller scenario {scenario_id!r}")
