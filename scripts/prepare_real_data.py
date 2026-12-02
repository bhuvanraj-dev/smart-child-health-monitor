"""Convert the Zenodo 24-hour workbook into a clean long temperature table."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
import pandas as pd


PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = PROJECT_ROOT / "data" / "real" / "raw" / (
    "103 Patients filtered 24 hours temperature data (1).xlsx"
)
DEFAULT_OUTPUT = PROJECT_ROOT / "data" / "real" / "real_fever_24h.csv"


def _group(header: object) -> str | None:
    if not isinstance(header, str):
        return None
    text = header.strip().lower()
    if text.startswith("tuberculosis"):
        return "tuberculosis"
    if text.startswith("non-tubercular bacterial"):
        return "bacterial"
    if text.startswith("dengue"):
        return "dengue"
    if text.startswith("non-infectious"):
        return "non_infectious"
    return None


def prepare_workbook(input_path: Path, output_path: Path) -> tuple[pd.DataFrame, dict[str, int]]:
    workbook = pd.read_excel(input_path, sheet_name="filtered temp data", header=None)
    if workbook.shape[0] < 1441:
        raise ValueError(
            f"Expected at least 1440 temperature rows plus a header; found {workbook.shape[0] - 1}."
        )

    headers = workbook.iloc[0]
    temperature_rows = workbook.iloc[1:1441].copy()
    long_rows: list[pd.DataFrame] = []
    missing_per_patient: dict[str, int] = {}
    impossible_count = 0
    unit = "celsius"
    all_values = temperature_rows.apply(
        lambda column: pd.to_numeric(column, errors="coerce")
    ).stack()
    if not all_values.empty and float(all_values.median()) > 50:
        unit = "fahrenheit"
        print("Unit detected: Fahrenheit; converting values to Celsius.")

    patient_number = 0
    for column_number, header in headers.items():
        group = _group(header)
        if group is None:
            continue
        patient_number += 1
        patient_id = f"P{patient_number:03d}"
        values = pd.to_numeric(temperature_rows.iloc[:, int(column_number)], errors="coerce")
        if unit == "fahrenheit":
            values = (values - 32.0) * 5.0 / 9.0

        impossible = (values < 30.0) | (values > 43.0)
        impossible_count += int(impossible.sum())
        clean_values = values.mask(impossible)
        missing_per_patient[patient_id] = int(clean_values.isna().sum())
        long_rows.append(
            pd.DataFrame(
                {
                    "patient_id": patient_id,
                    "minute": np.arange(1440, dtype=int),
                    "temperature_c": clean_values.to_numpy(dtype=float),
                    "group": group,
                }
            )
        )

    if patient_number != 103:
        raise ValueError(f"Expected 103 patients from workbook headers, found {patient_number}.")

    long = pd.concat(long_rows, ignore_index=True)
    long = long.sort_values(["patient_id", "minute"], kind="stable").reset_index(drop=True)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    long.to_csv(output_path, index=False)

    print(
        f"Workbook sheet shape: {workbook.shape}; patient columns: {patient_number}; "
        f"missing/invalid rows reported below."
    )
    print(f"Unit: {unit}")
    print(f"Impossible values dropped: {impossible_count}")
    print("Missing values per patient:")
    for patient_id, count in missing_per_patient.items():
        print(f"  {patient_id}: {count}")
    try:
        display_output = output_path.relative_to(PROJECT_ROOT)
    except ValueError:
        display_output = output_path
    print(f"Wrote {display_output} ({len(long)} rows)")
    return long, missing_per_patient


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    try:
        prepare_workbook(args.input, args.output)
    except (FileNotFoundError, ValueError) as error:
        print(f"Preparation failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
