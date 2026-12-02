"""Evaluate detector alerts against labeled fever episodes.

Fever episode: a run of consecutive readings with fever_label == 1 for one child.
Alert event: a run of consecutive readings where the detector state is not Normal.
Detected episode: an alert event overlaps [episode start - 3 hours, episode end].
Detection delay: first alert in that window minus the episode start, in minutes;
negative values mean the alert came before the labeled episode.
False alarm: an alert event that does not overlap an episode window extended by
2 hours after the episode end.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

# Support running this file directly from the repository root.
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from baseline.baseline import predict


DETECTOR_MODES = {
    "fixed": ("fixed_state", {"Fever"}),
    "personalized_fever_only": ("personalized_state", {"Fever"}),
    "personalized_watch_or_fever": ("personalized_state", {"Watch", "Fever"}),
}
METRIC_COLUMNS = [
    "detector",
    "child_id",
    "baseline_group",
    "episodes",
    "detected_episodes",
    "missed_episodes",
    "alert_events",
    "matched_alert_events",
    "false_alarms",
    "evaluation_days",
    "false_alarms_per_child_per_day",
    "sensitivity",
    "precision",
    "median_detection_delay_minutes",
    "p90_detection_delay_minutes",
]


def _runs(
    rows: pd.DataFrame, mask: pd.Series, value_column: str | None = None
) -> list[dict[str, object]]:
    """Turn true consecutive rows into timestamped events."""
    selected = rows.loc[mask.to_numpy()].copy()
    if selected.empty:
        return []

    run_ids = mask.astype(int).ne(mask.astype(int).shift(fill_value=0)).cumsum()
    events = []
    for _, run in rows.loc[mask.to_numpy()].groupby(run_ids.loc[mask], sort=False):
        events.append(
            {
                "start": run["timestamp"].iloc[0],
                "end": run["timestamp"].iloc[-1],
                "times": run["timestamp"].tolist(),
            }
        )
    return events


def _overlaps(event: dict[str, object], start: pd.Timestamp, end: pd.Timestamp) -> bool:
    return event["start"] <= end and event["end"] >= start


def _child_metrics(
    child_rows: pd.DataFrame, detector: str, state_column: str, active_states: set[str]
) -> dict[str, object]:
    child_rows = child_rows.sort_values("timestamp").reset_index(drop=True)
    fever_events = _runs(child_rows, child_rows["fever_label"].eq(1))
    alert_events = _runs(child_rows, child_rows[state_column].isin(active_states))

    detected_delays: list[float] = []
    detected_episodes = 0
    for episode in fever_events:
        detection_start = episode["start"] - pd.Timedelta(hours=3)
        detection_end = episode["end"]
        alert_times = [
            timestamp
            for event in alert_events
            for timestamp in event["times"]
            if detection_start <= timestamp <= detection_end
        ]
        if alert_times:
            detected_episodes += 1
            first_alert = min(alert_times)
            detected_delays.append(
                (first_alert - episode["start"]).total_seconds() / 60
            )

    matched_alerts = sum(
        any(
            _overlaps(
                alert,
                episode["start"] - pd.Timedelta(hours=3),
                episode["end"] + pd.Timedelta(hours=2),
            )
            for episode in fever_events
        )
        for alert in alert_events
    )
    false_alarms = len(alert_events) - matched_alerts
    sample_intervals = child_rows["timestamp"].sort_values().diff().dropna()
    sample_interval = (
        sample_intervals.median()
        if not sample_intervals.empty
        else pd.Timedelta(days=1)
    )
    observed_duration = (
        child_rows["timestamp"].max() - child_rows["timestamp"].min() + sample_interval
    )
    evaluation_days = observed_duration.total_seconds() / 86400
    episodes = len(fever_events)

    return {
        "detector": detector,
        "episodes": episodes,
        "detected_episodes": detected_episodes,
        "missed_episodes": episodes - detected_episodes,
        "alert_events": len(alert_events),
        "matched_alert_events": matched_alerts,
        "false_alarms": false_alarms,
        "evaluation_days": float(evaluation_days),
        "false_alarms_per_child_per_day": (
            false_alarms / evaluation_days if evaluation_days else np.nan
        ),
        "sensitivity": detected_episodes / episodes if episodes else np.nan,
        "precision": matched_alerts / len(alert_events) if alert_events else np.nan,
        "median_detection_delay_minutes": (
            float(np.median(detected_delays)) if detected_delays else np.nan
        ),
        "p90_detection_delay_minutes": (
            float(np.percentile(detected_delays, 90)) if detected_delays else np.nan
        ),
        "_delays": detected_delays,
    }


def calculate_metrics(
    detections: pd.DataFrame,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return cohort-level and per-child metrics for all three detector modes."""
    required = {
        "child_id",
        "timestamp",
        "fever_label",
        "fixed_state",
        "personalized_state",
    }
    missing = required.difference(detections.columns)
    if missing:
        raise ValueError(f"Detections are missing required columns: {sorted(missing)}")

    data = detections.copy()
    data["timestamp"] = pd.to_datetime(data["timestamp"])
    data = data.sort_values(["child_id", "timestamp"])
    child_rows: list[dict[str, object]] = []
    for detector, (state_column, active_states) in DETECTOR_MODES.items():
        for child_id, rows in data.groupby("child_id", sort=False):
            child_rows.append(
                {
                    "child_id": child_id,
                    "baseline_group": "other",
                    **_child_metrics(rows, detector, state_column, active_states),
                }
            )

    per_child = pd.DataFrame(child_rows)
    cohort_rows = []
    for detector, rows in per_child.groupby("detector", sort=False):
        total_episodes = int(rows["episodes"].sum())
        detected_episodes = int(rows["detected_episodes"].sum())
        total_alerts = int(rows["alert_events"].sum())
        matched_alerts = int(rows["matched_alert_events"].sum())
        total_false_alarms = int(rows["false_alarms"].sum())
        total_days = float(rows["evaluation_days"].sum())
        delays = [delay for items in rows["_delays"] for delay in items]
        cohort_rows.append(
            {
                "detector": detector,
                "child_id": "COHORT",
                "baseline_group": "cohort",
                "episodes": total_episodes,
                "detected_episodes": detected_episodes,
                "missed_episodes": total_episodes - detected_episodes,
                "alert_events": total_alerts,
                "matched_alert_events": matched_alerts,
                "false_alarms": total_false_alarms,
                "evaluation_days": total_days,
                "false_alarms_per_child_per_day": (
                    total_false_alarms / total_days if total_days else np.nan
                ),
                "sensitivity": (
                    detected_episodes / total_episodes if total_episodes else np.nan
                ),
                "precision": matched_alerts / total_alerts if total_alerts else np.nan,
                "median_detection_delay_minutes": (
                    float(np.median(delays)) if delays else np.nan
                ),
                "p90_detection_delay_minutes": (
                    float(np.percentile(delays, 90)) if delays else np.nan
                ),
                "_delays": delays,
            }
        )

    cohort = pd.DataFrame(cohort_rows)
    return (
        cohort[METRIC_COLUMNS],
        per_child[METRIC_COLUMNS],
    )


def _plot_metric_bars(
    cohort: pd.DataFrame, output_directory: Path, metric: str, title: str, filename: str
) -> None:
    """Save a compact comparison of a cohort metric across detector modes."""
    figure, axis = plt.subplots(figsize=(9, 5))
    axis.bar(cohort["detector"], cohort[metric], color=["#4C78A8", "#F58518", "#54A24B"])
    axis.set(title=title, ylabel=metric.replace("_", " ").title())
    axis.tick_params(axis="x", rotation=15)
    figure.tight_layout()
    figure.savefig(output_directory / filename, bbox_inches="tight")
    plt.close(figure)


def _plot_child_week(
    child_id: str,
    child_rows: pd.DataFrame,
    model: dict[str, float | int],
    output_directory: Path,
    baseline_group: str,
) -> None:
    """Plot seven post-training days and mark alert readings from each mode."""
    rows = child_rows.sort_values("timestamp").copy()
    rows["timestamp"] = pd.to_datetime(rows["timestamp"])
    expected = predict(model, rows)
    start = rows["timestamp"].min().normalize() + pd.Timedelta(
        days=int(model["train_days"])
    )
    end = start + pd.Timedelta(days=7)
    rows = rows.loc[(rows["timestamp"] >= start) & (rows["timestamp"] < end)].copy()
    expected = expected.loc[rows.index]

    figure, axis = plt.subplots(figsize=(13, 5))
    axis.plot(rows["timestamp"], rows["temperature_c"], label="Actual temperature")
    axis.plot(rows["timestamp"], expected, label="Expected baseline")
    axis.axhline(38.0, color="red", linestyle="--", label="38 C")
    markers = [
        ("fixed_state", {"Fever"}, "^", "Fixed alert"),
        ("personalized_state", {"Fever"}, "s", "Personalized fever"),
        ("personalized_state", {"Watch", "Fever"}, "x", "Personalized watch/fever"),
    ]
    for state_column, active_states, marker, label in markers:
        alerted = rows[state_column].isin(active_states)
        axis.scatter(
            rows.loc[alerted, "timestamp"],
            rows.loc[alerted, "temperature_c"],
            marker=marker,
            s=45,
            label=label,
        )
    axis.set(
        title=f"{baseline_group.replace('_', ' ').title()} baseline: {child_id}",
        xlabel="Time",
        ylabel="Temperature (C)",
    )
    axis.legend()
    figure.autofmt_xdate()
    figure.tight_layout()
    figure.savefig(
        output_directory / f"{baseline_group}_{child_id}_detectors.png",
        bbox_inches="tight",
    )
    plt.close(figure)


def main() -> None:
    """Calculate, print, and save detector evaluation results and plots."""
    project_dir = Path(__file__).resolve().parent.parent
    data_directory = project_dir / "data"
    plot_directory = data_directory / "plots"
    plot_directory.mkdir(parents=True, exist_ok=True)

    detections = pd.read_csv(data_directory / "detections.csv", parse_dates=["timestamp"])
    cohort, per_child = calculate_metrics(detections)
    cohort.to_csv(data_directory / "results.csv", index=False)

    models_path = project_dir / "baseline" / "models.json"
    models = json.loads(models_path.read_text(encoding="utf-8"))
    high_child = max(models, key=lambda child_id: models[child_id]["a"])
    low_child = min(models, key=lambda child_id: models[child_id]["a"])
    per_child["baseline_group"] = per_child["child_id"].map(
        lambda child_id: (
            "high_baseline"
            if child_id == high_child
            else "low_baseline"
            if child_id == low_child
            else "other"
        )
    )
    per_child.to_csv(data_directory / "results_per_child.csv", index=False)

    print("Cohort metrics:")
    print(cohort.to_string(index=False))
    print(f"\nHigh-baseline child: {high_child}; low-baseline child: {low_child}")
    print("Per-child metrics:")
    print(per_child.to_string(index=False))

    _plot_metric_bars(
        cohort,
        plot_directory,
        "false_alarms_per_child_per_day",
        "False alarms per child per day",
        "false_alarms_per_child_per_day.png",
    )
    _plot_metric_bars(
        cohort,
        plot_directory,
        "sensitivity",
        "Fever episode sensitivity",
        "detector_sensitivity.png",
    )

    full_data = pd.read_csv(data_directory / "children.csv", parse_dates=["timestamp"])
    full_data = full_data.merge(
        detections[["child_id", "timestamp", "fixed_state", "personalized_state"]],
        on=["child_id", "timestamp"],
        how="left",
        validate="one_to_one",
    )
    for child_id, baseline_group in (
        (high_child, "high_baseline"),
        (low_child, "low_baseline"),
    ):
        _plot_child_week(
            child_id,
            full_data.loc[full_data["child_id"] == child_id],
            models[child_id],
            plot_directory,
            baseline_group,
        )


if __name__ == "__main__":
    main()
