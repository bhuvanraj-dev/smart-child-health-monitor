"""Sparse-reading adaptation of the personalized simulation detector."""

from __future__ import annotations

import pandas as pd

from baseline.baseline import predict
from detector.personalized_detector import (
    CONSECUTIVE,
    FEVER_MIN_DEV,
    FEVER_Z,
    RISE_HOURS,
    RISE_THRESHOLD,
    WATCH_MIN_DEV,
    WATCH_Z,
)


LIVE_RISE_MAX_GAP_HOURS = 3.0


def evaluate_readings(
    readings: pd.DataFrame,
    model: dict[str, float | int],
    max_gap_hours: float,
) -> list[dict[str, float | str]]:
    """Evaluate readings with shared thresholds and sparse-data timing rules.

    This is an adaptation for sparse manual data: "consecutive" means the latest
    two readings are within ``max_gap_hours``; rate-of-rise compares those two
    readings only when they are within three hours and scales to two hours.
    """
    rows = readings.copy()
    rows["timestamp"] = pd.to_datetime(rows["timestamp"])
    rows = rows.sort_values("timestamp").reset_index(drop=True)
    expected = predict(model, rows)
    temperatures = rows["temperature_c"].to_numpy(dtype=float)
    expected_values = expected.to_numpy(dtype=float)
    residual_sd = float(model["residual_sd"])
    deviations = temperatures - expected_values
    scores = deviations / residual_sd
    states: list[str] = []

    for index in range(len(rows)):
        state = "Normal"
        if index >= 1:
            previous_time = rows.loc[index - 1, "timestamp"]
            current_time = rows.loc[index, "timestamp"]
            gap_hours = (current_time - previous_time).total_seconds() / 3600
            within_consecutive_gap = 0 < gap_hours <= max_gap_hours
            fever_matches = [
                scores[position] >= FEVER_Z
                and deviations[position] >= FEVER_MIN_DEV
                for position in (index - 1, index)
            ]
            watch_matches = [
                scores[position] >= WATCH_Z
                and deviations[position] >= WATCH_MIN_DEV
                for position in (index - 1, index)
            ]
            fever_run = (
                sum(fever_matches) >= CONSECUTIVE and within_consecutive_gap
            )
            watch_run = (
                sum(watch_matches) >= CONSECUTIVE and within_consecutive_gap
            )

            rising = False
            if 0 < gap_hours <= LIVE_RISE_MAX_GAP_HOURS:
                scaled_rise = (
                    (deviations[index] - deviations[index - 1])
                    * RISE_HOURS
                    / gap_hours
                )
                rising = scaled_rise >= RISE_THRESHOLD

            if fever_run:
                state = "Fever"
            elif watch_run or rising:
                state = "Watch"
        states.append(state)

    return [
        {
            "expected_temp": float(expected_values[index]),
            "z": float(scores[index]),
            "personalized_state": states[index],
            "personalized_limit": float(
                expected_values[index]
                + max(WATCH_Z * residual_sd, WATCH_MIN_DEV)
            ),
        }
        for index in range(len(rows))
    ]
