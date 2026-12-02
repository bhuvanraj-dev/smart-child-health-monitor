"""Summarize real 24-hour temperatures and compare fixed-rule episode peaks."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd


PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_REAL = PROJECT_ROOT / "data" / "real" / "real_fever_24h.csv"
DEFAULT_CHILDREN = PROJECT_ROOT / "data" / "children.csv"
DEFAULT_OUTPUT = PROJECT_ROOT / "data" / "real" / "real_data_summary.csv"
PLOT_DIRECTORY = PROJECT_ROOT / "data" / "plots"

SUMMARY_COLUMNS = [
    "scope",
    "name",
    "patient_count",
    "episode_count",
    "maximum_temperature_c",
    "minutes_at_or_above_38",
    "time_of_maximum",
    "mean_temperature_c",
    "standard_deviation_c",
    "share_reaching_38",
]


def patient_summary(real: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for patient_id, patient in real.groupby("patient_id", sort=False):
        values = pd.to_numeric(patient["temperature_c"], errors="coerce").dropna()
        hit = bool((values >= 38.0).any())
        maximum = float(values.max()) if not values.empty else np.nan
        patient_values = patient.dropna(subset=["temperature_c"])
        time_of_max = (
            int(patient_values.loc[patient_values["temperature_c"].idxmax(), "minute"])
            if not patient_values.empty
            else None
        )
        rows.append(
            {
                "scope": "real_patient",
                "name": str(patient_id),
                "patient_count": 1,
                "episode_count": 0,
                "maximum_temperature_c": maximum,
                "minutes_at_or_above_38": int((values >= 38.0).sum()),
                "time_of_maximum": time_of_max,
                "mean_temperature_c": float(values.mean()) if not values.empty else np.nan,
                "standard_deviation_c": float(values.std(ddof=1)) if len(values) > 1 else np.nan,
                "share_reaching_38": 1.0 if hit else 0.0,
            }
        )
    return pd.DataFrame(rows, columns=SUMMARY_COLUMNS)


def pooled_summary(real: pd.DataFrame, scope: str, name: str) -> dict:
    values = pd.to_numeric(real["temperature_c"], errors="coerce").dropna()
    maxima = (
        real.dropna(subset=["temperature_c"])
        .groupby("patient_id", sort=False)["temperature_c"]
        .max()
    )
    if not values.empty:
        maximum_row = real.loc[real["temperature_c"].idxmax()]
        time_of_max = int(maximum_row["minute"])
    else:
        time_of_max = None
    return {
        "scope": scope,
        "name": name,
        "patient_count": int(real["patient_id"].nunique()),
        "episode_count": 0,
        "maximum_temperature_c": float(values.max()) if not values.empty else np.nan,
        "minutes_at_or_above_38": int((values >= 38.0).sum()),
        "time_of_maximum": time_of_max,
        "mean_temperature_c": float(values.mean()) if not values.empty else np.nan,
        "standard_deviation_c": float(values.std(ddof=1)) if len(values) > 1 else np.nan,
        "share_reaching_38": float((maxima >= 38.0).mean()) if not maxima.empty else np.nan,
    }


def episode_runs(child: pd.DataFrame) -> list[pd.DataFrame]:
    values = child["fever_label"].fillna(0).to_numpy()
    starts = np.flatnonzero((values == 1) & np.r_[True, values[:-1] == 0])
    ends = np.flatnonzero((values == 1) & np.r_[values[1:] == 0, True])
    return [child.iloc[start:end + 1].copy() for start, end in zip(starts, ends)]


def simulated_episode_summary(children: pd.DataFrame) -> pd.DataFrame:
    rows = []
    all_episode_peaks = []
    all_episode_minutes = []
    for child_id, child in children.groupby("child_id", sort=False):
        child = child.sort_values("timestamp").reset_index(drop=True)
        for episode_number, episode in enumerate(episode_runs(child), start=1):
            values = pd.to_numeric(episode["temperature_c"], errors="coerce").dropna()
            if values.empty:
                continue
            peak = float(values.max())
            minutes = int((values >= 38.0).sum())
            all_episode_peaks.append(peak)
            all_episode_minutes.append(minutes)
            peak_row = episode.loc[episode["temperature_c"].idxmax()]
            rows.append(
                {
                    "scope": "simulated_episode",
                    "name": f"{child_id} episode {episode_number}",
                    "patient_count": 1,
                    "episode_count": 1,
                    "maximum_temperature_c": peak,
                    "minutes_at_or_above_38": minutes,
                    "time_of_maximum": str(peak_row["timestamp"]),
                    "mean_temperature_c": float(values.mean()),
                    "standard_deviation_c": float(values.std(ddof=1)) if len(values) > 1 else np.nan,
                    "share_reaching_38": 1.0 if peak >= 38.0 else 0.0,
                }
            )
    if all_episode_peaks:
        rows.append(
            {
                "scope": "simulated_episodes",
                "name": "all fever episodes",
                "patient_count": int(children["child_id"].nunique()),
                "episode_count": len(all_episode_peaks),
                "maximum_temperature_c": float(np.max(all_episode_peaks)),
                "minutes_at_or_above_38": int(np.sum(all_episode_minutes)),
                "time_of_maximum": "episode-relative",
                "mean_temperature_c": float(np.mean(all_episode_peaks)),
                "standard_deviation_c": float(np.std(all_episode_peaks, ddof=1)) if len(all_episode_peaks) > 1 else np.nan,
                "share_reaching_38": float(np.mean(np.asarray(all_episode_peaks) >= 38.0)),
            }
        )
    return pd.DataFrame(rows, columns=SUMMARY_COLUMNS)


def summarize(real: pd.DataFrame, children: pd.DataFrame) -> pd.DataFrame:
    frames = [pooled_summary(real, "real_cohort", "cohort")]
    frames.extend(
        pooled_summary(real.loc[real["group"] == group], "real_group", group)
        for group in ("tuberculosis", "bacterial", "dengue", "non_infectious")
        if (real["group"] == group).any()
    )
    frames.append(patient_summary(real))
    frames.append(simulated_episode_summary(children))
    result = pd.concat(
        [frame if isinstance(frame, pd.DataFrame) else pd.DataFrame([frame], columns=SUMMARY_COLUMNS)
         for frame in frames],
        ignore_index=True,
        sort=False,
    )
    for column in SUMMARY_COLUMNS:
        if column not in result:
            result[column] = np.nan
    return result[SUMMARY_COLUMNS]


def choose_example_patients(real: pd.DataFrame) -> list[str]:
    maxima = real.groupby("patient_id", sort=False)["temperature_c"].max()
    selected = []
    for group in ("tuberculosis", "bacterial", "dengue", "non_infectious"):
        ids = real.loc[real["group"] == group, "patient_id"].drop_duplicates().tolist()
        if not ids:
            continue
        ranked = sorted(ids, key=lambda patient_id: (
            abs(float(maxima.loc[patient_id]) - float(maxima.loc[ids].median())),
            patient_id,
        ))
        selected.append(ranked[0])
    for patient_id in ["P001", str(real["patient_id"].drop_duplicates().iloc[-1])]:
        if patient_id not in selected:
            selected.append(patient_id)
    return selected[:6]


def make_plots(real: pd.DataFrame, children: pd.DataFrame, summary: pd.DataFrame) -> None:
    PLOT_DIRECTORY.mkdir(parents=True, exist_ok=True)

    real_maxima = real.groupby("patient_id", sort=False)["temperature_c"].max().dropna()
    episode_peaks = summary.loc[
        summary["scope"] == "simulated_episode", "maximum_temperature_c"
    ].dropna()

    figure, axis = plt.subplots(figsize=(10, 6))
    bins = np.histogram_bin_edges(
        np.concatenate([real_maxima.to_numpy(), episode_peaks.to_numpy()]),
        bins=20,
    )
    axis.hist(real_maxima, bins=bins, alpha=0.68, label="Real 24-hour maximum", color="#2E5597")
    if not episode_peaks.empty:
        axis.hist(episode_peaks, bins=bins, alpha=0.68, label="Simulated fever episode peak", color="#F58518")
    axis.axvline(38.0, color="#C62828", linestyle="--", linewidth=2, label="38.0 C fixed rule")
    axis.set(
        title="Maximum temperature distribution: real recordings and simulated fever episodes",
        xlabel="Maximum temperature (C)",
        ylabel="Patient or episode count",
    )
    axis.legend()
    axis.grid(axis="y", alpha=0.25)
    figure.tight_layout()
    figure.savefig(PLOT_DIRECTORY / "real_maximum_temperatures.png", dpi=300, bbox_inches="tight")
    plt.close(figure)

    example_ids = choose_example_patients(real)
    figure, axes = plt.subplots(3, 2, figsize=(13, 10), sharex=True, sharey=True)
    for axis, patient_id in zip(axes.flat, example_ids):
        patient = real.loc[real["patient_id"] == patient_id].sort_values("minute")
        group = str(patient["group"].iloc[0])
        axis.plot(patient["minute"], patient["temperature_c"], color="#2E5597", linewidth=1.5)
        axis.axhline(38.0, color="#C62828", linestyle="--", linewidth=1.5)
        axis.set_title(f"{patient_id} - {group}")
        axis.set_xlabel("Minute in 24-hour recording")
        axis.set_ylabel("Temperature (C)")
        axis.grid(alpha=0.25)
    figure.suptitle("Six example real 24-hour temperature curves")
    figure.tight_layout()
    figure.savefig(PLOT_DIRECTORY / "real_example_patients.png", dpi=300, bbox_inches="tight")
    plt.close(figure)

    group_rows = summary.loc[summary["scope"] == "real_group"]
    names = group_rows["name"].tolist()
    shares = group_rows["share_reaching_38"].tolist()
    figure, axis = plt.subplots(figsize=(9, 5))
    axis.bar(names, shares, color=["#2E5597", "#54A24B", "#F58518", "#8C6BB1"])
    axis.set(
        title="Share of real patients reaching 38.0 C",
        xlabel="Disease group",
        ylabel="Share of patients (0 to 1)",
        ylim=(0, 1),
    )
    axis.tick_params(axis="x", rotation=20)
    axis.grid(axis="y", alpha=0.25)
    figure.tight_layout()
    figure.savefig(PLOT_DIRECTORY / "real_share_reaching_38.png", dpi=300, bbox_inches="tight")
    plt.close(figure)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--real", type=Path, default=DEFAULT_REAL)
    parser.add_argument("--children", type=Path, default=DEFAULT_CHILDREN)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    try:
        real = pd.read_csv(args.real)
        children = pd.read_csv(args.children)
        summary = summarize(real, children)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        summary.to_csv(args.output, index=False)
        make_plots(real, children, summary)
    except (FileNotFoundError, KeyError, ValueError) as error:
        print(f"Analysis failed: {error}", file=sys.stderr)
        return 1

    print(summary.to_string(index=False))
    print(f"\nWrote {args.output.relative_to(PROJECT_ROOT)}")
    print("Saved 300 dpi plots:")
    print("  data/plots/real_maximum_temperatures.png")
    print("  data/plots/real_example_patients.png")
    print("  data/plots/real_share_reaching_38.png")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
