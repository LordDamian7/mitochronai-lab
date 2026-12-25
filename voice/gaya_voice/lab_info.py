"""The lab's public details (name, address, hours), read from the app's synthetic data."""
from __future__ import annotations

import csv
from dataclasses import dataclass
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parents[2] / "data" / "synthetic"


@dataclass(frozen=True)
class LabInfo:
    name: str
    address: str
    phone: str
    working_days: str
    opening_time: str
    closing_time: str
    assistant_name: str


def load_lab(lab_id: str = "LAB-001", data_dir: Path = DATA_DIR) -> LabInfo:
    with (data_dir / "labs.csv").open(encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            if row["id"] == lab_id:
                return LabInfo(
                    name=row["name"].strip(), address=row["address"].strip(),
                    phone=(row.get("phone") or "").strip(), working_days=row["working_days"].strip(),
                    opening_time=row["opening_time"].strip(), closing_time=row["closing_time"].strip(),
                    assistant_name=(row.get("assistant_name") or "Gaya").strip(),
                )
    raise KeyError(f"no lab {lab_id!r} in {data_dir / 'labs.csv'}")
