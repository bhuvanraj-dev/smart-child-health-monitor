"""Evaluate existing detectors under reproducible simulated stress scenarios."""

from __future__ import annotations

import sys
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from baseline.baseline import fit_baseline
from data.simulator import simulate_cohort
from detector.fixed_detector import detect as detect_fixed
from detector.metrics import calculate_metrics
from detector.personalized_detector import detect as detect_personalized


PROJECT_ROOT = Path(__file__).resolve().parent.parent
RESULTS_PATH = PROJECT_ROOT / "data" / "robustness_results.csv"
PLOTS_PATH = PROJECT_ROOT / "data" / "plots"
METRIC_COLUMNS = [
    "false_alarms_per_child_per_day",
    "sensitivity",
    "precision",
    "median_detection_delay_minutes",
    "missed_episodes",
]
DETECTOR_LABELS = {
    "fixed": "Fixed 38 C",
    "personalized_fever_only": "Personalized Fever only",
    "personalized_watch_or_fever": "Personalized Watch/Fever",
}
SCENARIO_NOTES = {
    "base": "Reference cohort generated with seed 42 and default settings.",
    "seeds_1_5": "Mean and standard deviation across independently seeded cohorts 1-5.",
    "noise_1_5x": "Measurement noise standard deviation increased from 0.10 C to 0.15 C.",
    "noise_2x": "Measurement noise standard deviation increased from 0.10 C to 0.20 C.",
    "imperfect_rhythm": "Daily peak shifts by up to 1 hour and daily level by up to 0.15 C.",
    "sensor_faults": (
        "1% single-reading +/-0.8 C spikes and 2% row drops. Missing rows break the "
        "30-minute cadence: the personalized detector still treats four rows as "
        "two hours, and metrics join adjacent remaining rows into event runs."
    ),
}


def _simulate(
    seed: int,
    *,
    noise_sd: float = 0.1,
    imperfect_rhythm: bool = False,
    sensor_faults: bool = False,
) -> pd.DataFrame:
    cohort = simulate_cohort(
        seed=seed,
        noise_sd=noise_sd,
        imperfect_rhythm=imperfect_rhythm,
    )
    cohort["timestamp"] = pd.to_datetime(cohort["timestamp"])
    if sensor_faults:
        rng = np.random.default_rng(seed + 1_000_003)
        temperatures = cohort["temperature_c"].to_numpy(copy=True)
        spike_count = max(1, round(len(cohort) * 0.01))
        spike_indices = rng.choice(len(cohort), size=spike_count, replace=False)
        spike_signs = rng.choice(np.array([-1.0, 1.0]), size=spike_count)
        temperatures[spike_indices] += spike_signs * 0.8
        cohort["temperature_c"] = np.round(temperatures, 3)

        missing_count = max(1, round(len(cohort) * 0.02))
        available_indices = np.setdiff1d(np.arange(len(cohort)), spike_indices)
        missing_indices = rng.choice(
            available_indices, size=missing_count, replace=False
        )
        cohort = cohort.drop(cohort.index[missing_indices]).reset_index(drop=True)
    return cohort


def _detect_cohort(cohort: pd.DataFrame) -> pd.DataFrame:
    """Fit day-one-to-seven baselines and return combined detector outputs."""
    data = cohort.copy()
    data["timestamp"] = pd.to_datetime(data["timestamp"])
    data = data.sort_values(["child_id", "timestamp"]).reset_index(drop=True)
    models = {
        str(child_id): fit_baseline(rows, train_days=7)
        for child_id, rows in data.groupby("child_id", sort=False)
    }

    evaluation_parts = []
    for child_id, rows in data.groupby("child_id", sort=False):
        start = rows["timestamp"].min().normalize() + pd.Timedelta(days=7)
        evaluation_parts.append(rows.loc[rows["timestamp"] >= start])
    evaluation = pd.concat(evaluation_parts, ignore_index=True)

    fixed_states = detect_fixed(evaluation)["state"].to_numpy()
    personalized = detect_personalized(data, models)
    detections = evaluation[
        ["child_id", "timestamp", "temperature_c", "fever_label"]
    ].copy()
    detections["fixed_state"] = fixed_states
    personalized_states = personalized[
        ["child_id", "timestamp", "state"]
    ].rename(columns={"state": "personalized_state"})
    detections = detections.merge(
        personalized_states,
        on=["child_id", "timestamp"],
        how="left",
        validate="one_to_one",
    )
    if detections["personalized_state"].isna().any():
        raise ValueError("Personalized detector did not classify every evaluation reading.")
    return detections


def evaluate_cohort(cohort: pd.DataFrame) -> pd.DataFrame:
    """Fit baselines and return shared metrics for each detector."""
    cohort_metrics, _ = calculate_metrics(_detect_cohort(cohort))
    return cohort_metrics


def _groups(child_ids: list[str]) -> dict[str, set[str]]:
    return {
        "all_children": set(child_ids),
        "children_1_5": {f"child_{index}" for index in range(1, 6)} & set(child_ids),
        "children_6_10": {f"child_{index}" for index in range(6, 11)} & set(child_ids),
    }


def _rows_for_cohort(
    cohort: pd.DataFrame,
    scenario: str,
    seed: int,
) -> list[dict[str, object]]:
    detections = _detect_cohort(cohort)
    rows = []
    for group_name, child_ids in _groups(cohort["child_id"].astype(str).unique().tolist()).items():
        group_detections = detections.loc[
            detections["child_id"].astype(str).isin(child_ids)
        ]
        metrics, _ = calculate_metrics(group_detections)
        for _, metric in metrics.iterrows():
            rows.append(
                {
                    "scenario": scenario,
                    "cohort_group": group_name,
                    "seed": seed,
                    "detector": metric["detector"],
                    **{column: float(metric[column]) for column in METRIC_COLUMNS},
                }
            )
    return rows


def _aggregate_seed_rows(rows: list[dict[str, object]]) -> pd.DataFrame:
    seeded = pd.DataFrame(rows)
    aggregate = []
    for (group, detector), group_rows in seeded.groupby(
        ["cohort_group", "detector"], sort=False
    ):
        row: dict[str, object] = {
            "scenario": "seeds_1_5",
            "cohort_group": group,
            "seed": "1-5",
            "detector": detector,
        }
        for metric in METRIC_COLUMNS:
            values = pd.to_numeric(group_rows[metric], errors="coerce")
            row[f"{metric}_mean"] = values.mean()
            row[f"{metric}_std"] = values.std(ddof=1)
        aggregate.append(row)
    return pd.DataFrame(aggregate)


def _single_run_rows(rows: list[dict[str, object]]) -> pd.DataFrame:
    result = pd.DataFrame(rows)
    for metric in METRIC_COLUMNS:
        result[f"{metric}_mean"] = result[metric]
        result[f"{metric}_std"] = np.nan
    return result.drop(columns=METRIC_COLUMNS)


def run_evaluation() -> pd.DataFrame:
    """Run all scenarios and return aggregate rows without touching pipeline outputs."""
    results: list[pd.DataFrame] = []
    specifications = [
        ("base", 42, {"noise_sd": 0.1}),
        ("noise_1_5x", 42, {"noise_sd": 0.15}),
        ("noise_2x", 42, {"noise_sd": 0.2}),
        ("imperfect_rhythm", 42, {"imperfect_rhythm": True}),
        ("sensor_faults", 42, {"sensor_faults": True}),
    ]
    for scenario, seed, options in specifications:
        rows = _rows_for_cohort(_simulate(seed, **options), scenario, seed)
        results.append(_single_run_rows(rows))

    seed_rows = []
    for seed in range(1, 6):
        seed_rows.extend(_rows_for_cohort(_simulate(seed), "seeds_1_5", seed))
    results.append(_aggregate_seed_rows(seed_rows))

    combined = pd.concat(results, ignore_index=True)
    scenario_order = [
        "base",
        "seeds_1_5",
        "noise_1_5x",
        "noise_2x",
        "imperfect_rhythm",
        "sensor_faults",
    ]
    combined["scenario"] = pd.Categorical(
        combined["scenario"], categories=scenario_order, ordered=True
    )
    combined["scenario_note"] = combined["scenario"].astype(str).map(SCENARIO_NOTES)
    return combined.sort_values(
        ["scenario", "cohort_group", "detector"], kind="stable"
    ).reset_index(drop=True)


def _plot_metric(results: pd.DataFrame, metric: str, title: str, filename: str) -> None:
    full_cohort = results.loc[results["cohort_group"] == "all_children"]
    pivot = full_cohort.pivot(
        index="scenario", columns="detector", values=f"{metric}_mean"
    ).reindex(columns=list(DETECTOR_LABELS))
    figure, axis = plt.subplots(figsize=(11, 6))
    x = np.arange(len(pivot.index))
    width = 0.24
    for index, detector in enumerate(DETECTOR_LABELS):
        axis.bar(
            x + (index - 1) * width,
            pivot[detector],
            width,
            label=DETECTOR_LABELS[detector],
        )
    axis.set(
        title=title,
        xticks=x,
        xticklabels=[str(value).replace("_", " ") for value in pivot.index],
    )
    if metric == "sensitivity":
        axis.set(ylabel="Sensitivity (fraction, 0-1)")
        axis.set_ylim(0, 1)
    else:
        axis.set(ylabel="False alarms per child per day")
    axis.tick_params(axis="x", rotation=20)
    axis.legend()
    axis.grid(axis="y", alpha=0.25)
    figure.tight_layout()
    figure.savefig(PLOTS_PATH / filename, bbox_inches="tight", dpi=300)
    plt.close(figure)


def print_table(results: pd.DataFrame) -> None:
    """Print full-cohort and hold-out outcomes with seed spread where applicable."""

    def format_stat(row: pd.Series, metric: str) -> str:
        mean = row[f"{metric}_mean"]
        deviation = row[f"{metric}_std"]
        if pd.isna(mean):
            return "n/a"
        if pd.isna(deviation):
            return f"{mean:.3f}"
        return f"{mean:.3f} ± {deviation:.3f}"

    columns = [
        "scenario",
        "cohort_group",
        "detector",
        *METRIC_COLUMNS,
    ]
    for group, title in (
        ("all_children", "Full cohort"),
        ("hold-out", "Hold-out children"),
    ):
        selected = results.loc[
            results["cohort_group"].eq(group)
            if group != "hold-out"
            else results["cohort_group"].ne("all_children")
        ]
        display_rows = []
        for _, row in selected.iterrows():
            display_rows.append(
                {
                    "scenario": str(row["scenario"]),
                    "cohort_group": row["cohort_group"],
                    "detector": DETECTOR_LABELS[row["detector"]],
                    **{
                        metric: format_stat(row, metric)
                        for metric in METRIC_COLUMNS
                    },
                }
            )
        print(f"\n{title} (seed scenario values are mean ± standard deviation):")
        print(pd.DataFrame(display_rows, columns=columns).to_string(index=False))
    print("\nScenario notes:")
    for scenario in results["scenario"].drop_duplicates():
        print(f"- {scenario}: {SCENARIO_NOTES[str(scenario)]}")


def main() -> None:
    """Run the robustness evaluation, save its separate outputs, and print results."""
    results = run_evaluation()
    RESULTS_PATH.parent.mkdir(parents=True, exist_ok=True)
    PLOTS_PATH.mkdir(parents=True, exist_ok=True)
    results.to_csv(RESULTS_PATH, index=False)
    _plot_metric(
        results,
        "false_alarms_per_child_per_day",
        "Robustness: false alarms per child per day",
        "robustness_false_alarms.png",
    )
    _plot_metric(
        results,
        "sensitivity",
        "Robustness: fever episode sensitivity",
        "robustness_sensitivity.png",
    )
    print_table(results)
    print(f"\nSaved results to {RESULTS_PATH.relative_to(PROJECT_ROOT)}")
    print("Saved plots to data/plots/robustness_false_alarms.png and")
    print("data/plots/robustness_sensitivity.png")


if __name__ == "__main__":
    main()
