"""Run both fever detectors on readings after the baseline training window."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

# Allow both `python -m detector.run_detectors` and direct script execution.
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from detector.fixed_detector import detect as detect_fixed
from detector.personalized_detector import MODEL_PATH, detect as detect_personalized


def main() -> None:
    """Save comparable detector results and print their state counts."""
    project_dir = Path(__file__).resolve().parent.parent
    data = pd.read_csv(project_dir / "data" / "children.csv", parse_dates=["timestamp"])
    models = json.loads(MODEL_PATH.read_text(encoding="utf-8"))

    # Keep training readings for personalized rise context, but exclude them from output.
    evaluation_parts = []
    for child_id, child_rows in data.groupby("child_id", sort=False):
        child_key = str(child_id)
        if child_key not in models:
            raise KeyError(f"No baseline model found for {child_key}.")
        timestamps = pd.to_datetime(child_rows["timestamp"])
        start = timestamps.min().normalize() + pd.Timedelta(
            days=int(models[child_key]["train_days"])
        )
        evaluation_parts.append(child_rows.loc[timestamps >= start])
    evaluation = pd.concat(evaluation_parts, ignore_index=True)

    fixed = detect_fixed(evaluation)
    personalized = detect_personalized(data, models)
    detections = evaluation[
        ["child_id", "timestamp", "temperature_c", "fever_label"]
    ].copy()
    detections["fixed_state"] = fixed["state"].to_numpy()
    personalized_keys = personalized[
        ["child_id", "timestamp", "state", "score"]
    ].rename(
        columns={"state": "personalized_state", "score": "personalized_score"}
    )
    detections = detections.merge(
        personalized_keys,
        on=["child_id", "timestamp"],
        how="left",
        validate="one_to_one",
    )
    output_path = project_dir / "data" / "detections.csv"
    detections.to_csv(output_path, index=False)

    state_order = ["Normal", "Watch", "Fever"]
    print("Fixed detector counts:")
    print(detections["fixed_state"].value_counts().reindex(state_order, fill_value=0))
    print("Personalized detector counts:")
    print(
        detections["personalized_state"]
        .value_counts()
        .reindex(state_order, fill_value=0)
    )
    print(f"Saved detections to {output_path}")


if __name__ == "__main__":
    main()
