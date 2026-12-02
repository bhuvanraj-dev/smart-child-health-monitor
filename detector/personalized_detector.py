"""Per-child temperature detector using fitted baseline models."""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from baseline.baseline import predict


WATCH_Z = 2.0
WATCH_MIN_DEV = 0.4
FEVER_Z = 3.0
FEVER_MIN_DEV = 0.7
CONSECUTIVE = 2
RISE_HOURS = 2
RISE_THRESHOLD = 0.5

MODEL_PATH = Path(__file__).resolve().parent.parent / "baseline" / "models.json"
OUTPUT_COLUMNS = ["child_id", "timestamp", "temperature_c", "state", "score"]


def detect(
    df: pd.DataFrame,
    models: dict[str, dict[str, float | int]] | None = None,
) -> pd.DataFrame:
    """Classify each child's readings after the model's training window."""
    if models is None:
        models = json.loads(MODEL_PATH.read_text(encoding="utf-8"))

    frames = []
    for child_id, child_rows in df.groupby("child_id", sort=False):
        child_key = str(child_id)
        if child_key not in models:
            raise KeyError(f"No baseline model found for {child_key}.")

        model = models[child_key]
        rows = child_rows.copy()
        rows["timestamp"] = pd.to_datetime(rows["timestamp"])
        rows = rows.sort_values("timestamp")
        expected = predict(model, rows)
        rows["_dev"] = rows["temperature_c"].to_numpy(dtype=float) - expected
        rows["_score"] = rows["_dev"] / float(model["residual_sd"])

        # Half-hourly samples make four reading intervals equal two hours.
        rise_periods = RISE_HOURS * 2
        rows["_rise"] = rows["_dev"].diff(periods=rise_periods)
        start = rows["timestamp"].min().normalize() + pd.Timedelta(
            days=int(model["train_days"])
        )
        rows = rows.loc[rows["timestamp"] >= start].copy()

        fever_run = 0
        watch_run = 0
        states = []
        for score, dev, rise in zip(rows["_score"], rows["_dev"], rows["_rise"]):
            fever_match = score >= FEVER_Z and dev >= FEVER_MIN_DEV
            watch_match = score >= WATCH_Z and dev >= WATCH_MIN_DEV
            fever_run = fever_run + 1 if fever_match else 0
            watch_run = watch_run + 1 if watch_match else 0

            # Fever takes priority once its qualifying run reaches the limit.
            if fever_run >= CONSECUTIVE:
                state = "Fever"
            elif (watch_run >= CONSECUTIVE) or (
                pd.notna(rise) and rise >= RISE_THRESHOLD
            ):
                state = "Watch"
            else:
                state = "Normal"
            states.append(state)

        rows["state"] = states
        rows["score"] = rows["_score"]
        rows["child_id"] = child_id
        frames.append(rows[OUTPUT_COLUMNS])

    if not frames:
        return pd.DataFrame(columns=OUTPUT_COLUMNS)
    return pd.concat(frames, ignore_index=True)
