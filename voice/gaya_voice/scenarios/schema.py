"""Scenario and patient schemas. Strict: unknown fields are errors, and
there is deliberately no field for a phone number or call destination."""
from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

_LAB_ID = re.compile(r"[A-Z]{3}-\d{4}-\d{4}")


class PatientProfile(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    synthetic_id: str = Field(description="Patient id in data/synthetic/patients.csv, e.g. PAT-001")
    lab_patient_id: str
    full_name: str
    date_of_birth: str = Field(pattern=r"\d{4}-\d{2}-\d{2}")
    manner: str = Field(description="How this fictional caller talks, e.g. 'polite, a little rushed'")

    @field_validator("lab_patient_id")
    @classmethod
    def _lab_id(cls, v: str) -> str:
        if not _LAB_ID.fullmatch(v):
            raise ValueError("lab_patient_id must look like MCA-2026-0001 or MLM-2026-0001")
        return v


class Scenario(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str = Field(pattern=r"S\d{2}")
    title: str
    category: Literal["booking", "reschedule", "cancel", "preparation", "result_status",
                      "hours_location", "unclear", "barge_in", "closed_day", "boundary"]
    patient: PatientProfile
    goal: str = Field(description="What the caller wants by the end of the call")
    opening_line: str
    disclose_only_if_asked: list[str] = Field(default_factory=list)
    expected_gaya_behaviour: list[str] = Field(min_length=1)
    failure_conditions: list[str] = Field(min_length=1)
    max_turns: int = Field(default=20, ge=4, le=40)
    planted_bug_ids: list[str] = Field(default_factory=list,
                                       description="Only used when bug mode is on (GAYA_ENV=test)")


class ScenarioSet(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    version: int
    scenarios: list[Scenario] = Field(min_length=10)

    @field_validator("scenarios")
    @classmethod
    def _unique_ids(cls, v: list[Scenario]) -> list[Scenario]:
        ids = [s.id for s in v]
        if len(ids) != len(set(ids)):
            raise ValueError("scenario ids must be unique")
        return v
