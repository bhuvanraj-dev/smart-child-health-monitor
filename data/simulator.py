"""Generate synthetic child temperatures and diagnostic plots for the project."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd


CSV_COLUMNS = [
    "child_id",
    "timestamp",
    "temperature_c",
    "sleep_flag",
    "fever_label",
]
SAMPLES_PER_DAY = 48
HEALTHY_DAYS = 7


def _episode_start(value: Any) -> pd.Timestamp:
    """Read an episode start from a date, timestamp, or mapping with `start`."""
    if isinstance(value, dict):
        value = value["start"]
    return pd.Timestamp(value)


def _make_episodes(
    timestamps: pd.DatetimeIndex,
    rng: np.random.Generator,
    fever_episodes: list[Any] | None,
) -> list[dict[str, Any]]:
    """Build episode shapes, keeping them in range and outside the healthy week."""
    if fever_episodes is not None:
        supplied = []
        for item in fever_episodes:
            options = item if isinstance(item, dict) else {}
            start = _episode_start(item)
            supplied.append(
                {
                    "start": start,
                    "rise_c": float(options.get("rise_c", rng.uniform(1.0, 2.5))),
                    "rise_hours": float(
                        options.get("rise_hours", rng.uniform(3.0, 6.0))
                    ),
                    "duration_hours": float(
                        options.get("duration_hours", rng.uniform(12.0, 48.0))
                    ),
                    "fall_hours": float(
                        options.get("fall_hours", rng.uniform(4.0, 8.0))
                    ),
                }
            )
        episodes = supplied
    else:
        available_days = max(0, len(timestamps) / SAMPLES_PER_DAY - HEALTHY_DAYS)
        count = min(int(rng.integers(2, 5)), int(available_days / 3.5))
        episodes = []
        if count == 0:
            return episodes

        # Divide the post-training period into slots so generated episodes can fit.
        first_start = HEALTHY_DAYS * SAMPLES_PER_DAY
        longest_episode_slots = int(np.ceil((6.0 + 48.0 + 8.0) * 2))
        last_start = len(timestamps) - longest_episode_slots
        slot_width = max(1, (last_start - first_start + 1) // count)
        for episode_index in range(count):
            slot_start = first_start + episode_index * slot_width
            slot_end = (
                last_start
                if episode_index == count - 1
                else min(last_start, slot_start + slot_width - 1)
            )
            start_index = int(rng.integers(slot_start, slot_end + 1))
            # Keep each event inside its slot to avoid overlap.
            max_duration_hours = max(
                0.5, (slot_end - start_index + 1) / 2 - 0.5
            )
            rise_hours = float(rng.uniform(3.0, 6.0))
            plateau_hours = float(rng.uniform(12.0, 48.0))
            fall_hours = float(rng.uniform(4.0, 8.0))
            if rise_hours + plateau_hours + fall_hours > max_duration_hours:
                plateau_hours = max(
                    12.0, max_duration_hours - rise_hours - fall_hours
                )
            episodes.append(
                {
                    "start": timestamps[start_index],
                    "rise_c": float(rng.uniform(1.0, 2.5)),
                    "rise_hours": rise_hours,
                    "duration_hours": plateau_hours,
                    "fall_hours": fall_hours,
                }
            )

    intervals: list[tuple[int, int]] = []
    normalized = []
    for episode in sorted(episodes, key=lambda item: _episode_start(item)):
        start = _episode_start(episode)
        if start < timestamps[0] + pd.Timedelta(days=HEALTHY_DAYS):
            raise ValueError("Fever episodes cannot start during the first 7 days.")
        if start not in timestamps:
            raise ValueError("Episode starts must align to a 30-minute timestamp.")
        start_index = int(timestamps.get_loc(start))
        rise_hours = float(episode["rise_hours"])
        plateau_hours = float(episode["duration_hours"])
        fall_hours = float(episode["fall_hours"])
        if min(rise_hours, plateau_hours, fall_hours) <= 0:
            raise ValueError("Episode rise, duration, and fall must be positive.")
        duration_slots = int(np.ceil((rise_hours + plateau_hours + fall_hours) * 2))
        end_index = start_index + duration_slots
        if end_index > len(timestamps):
            raise ValueError("Fever episode does not fit within the requested days.")
        if intervals and start_index < intervals[-1][1]:
            if fever_episodes is not None:
                raise ValueError("Fever episodes must not overlap.")
            # Generated episode slots can randomly leave too little room for a
            # minimum-length episode; move only those invalid generated episodes.
            start_index = intervals[-1][1]
            end_index = start_index + duration_slots
            if end_index > len(timestamps):
                raise ValueError(
                    "Generated fever episodes do not fit without overlapping."
                )
            start = timestamps[start_index]
        intervals.append((start_index, end_index))
        normalized.append(
            {
                **episode,
                "start": start,
                "start_index": start_index,
                "end_index": end_index,
            }
        )
    return normalized


def simulate_child(
    child_id: str,
    baseline_mean: float,
    amplitude: float,
    noise_sd: float,
    days: int = 30,
    start: str = "2026-10-01",
    seed: int | None = None,
    fever_episodes: list[Any] | None = None,
    max_peak: float | None = None,
    imperfect_rhythm: bool = False,
) -> pd.DataFrame:
    """Simulate half-hourly body temperatures and labeled fever episodes.

    `fever_episodes` may be a list of start timestamps or mappings with `start`
    and optional `rise_c`, `rise_hours`, `duration_hours`, and `fall_hours` values.
    `imperfect_rhythm` optionally varies the daily peak time and temperature level.
    """
    if days <= 0:
        raise ValueError("days must be positive.")
    if amplitude < 0 or noise_sd < 0:
        raise ValueError("amplitude and noise_sd cannot be negative.")

    rng = np.random.default_rng(seed)
    timestamps = pd.date_range(start=start, periods=days * SAMPLES_PER_DAY, freq="30min")
    hour = timestamps.hour.to_numpy() + timestamps.minute.to_numpy() / 60
    sleep_flag = ((hour >= 21) | (hour < 7)).astype(np.int8)

    # Create the daily cycle, then apply a small reduction during sleep.
    if imperfect_rhythm:
        day_index = np.arange(days * SAMPLES_PER_DAY) // SAMPLES_PER_DAY
        peak_shift = rng.uniform(-1.0, 1.0, size=days)[day_index]
        level_shift = rng.uniform(-0.15, 0.15, size=days)[day_index]
        normal_curve = baseline_mean + level_shift + amplitude * np.sin(
            2 * np.pi * (hour - peak_shift - 10) / 24
        )
    else:
        normal_curve = baseline_mean + amplitude * np.sin(
            2 * np.pi * (hour - 10) / 24
        )
    normal_curve -= sleep_flag * rng.uniform(0.1, 0.2, size=len(timestamps))
    episodes = _make_episodes(timestamps, rng, fever_episodes)

    fever_offset = np.zeros(len(timestamps), dtype=float)
    for episode in episodes:
        start_index = episode["start_index"]
        end_index = episode["end_index"]
        elapsed = np.arange(end_index - start_index) / 2
        rise_hours = episode["rise_hours"]
        plateau_end = rise_hours + episode["duration_hours"]
        total_hours = plateau_end + episode["fall_hours"]

        shape = np.where(
            elapsed < rise_hours,
            elapsed / rise_hours,
            np.where(
                elapsed < plateau_end,
                1.0,
                np.maximum(0.0, (total_hours - elapsed) / episode["fall_hours"]),
            ),
        )
        rise_c = episode["rise_c"]
        if max_peak is not None:
            # Reduce the rise if needed so the noiseless curve respects max_peak.
            normal_segment = normal_curve[start_index:end_index]
            active = shape > 0
            allowed = np.min(
                (max_peak - normal_segment[active]) / shape[active]
            )
            rise_c = min(rise_c, max(0.0, float(allowed)))
        episode["effective_rise_c"] = rise_c
        fever_offset[start_index:end_index] = np.maximum(
            fever_offset[start_index:end_index], rise_c * shape
        )

    clean_temperature = normal_curve + fever_offset
    temperature = clean_temperature + rng.normal(0.0, noise_sd, len(timestamps))
    if max_peak is not None:
        # Also bound noise peaks during episodes, not just the clean fever curve.
        for episode in episodes:
            temperature[episode["start_index"] : episode["end_index"]] = np.minimum(
                temperature[episode["start_index"] : episode["end_index"]], max_peak
            )

    frame = pd.DataFrame(
        {
            "child_id": child_id,
            "timestamp": timestamps.strftime("%Y-%m-%dT%H:%M:%S"),
            "temperature_c": temperature.round(3),
            "sleep_flag": sleep_flag,
            "fever_label": (fever_offset > 0.8).astype(np.int8),
        },
        columns=CSV_COLUMNS,
    )
    frame.attrs["fever_episodes"] = episodes
    frame.attrs["normal_temperature_c"] = normal_curve
    return frame


def simulate_cohort(
    n_children: int = 10,
    days: int = 30,
    seed: int = 42,
    *,
    noise_sd: float = 0.1,
    imperfect_rhythm: bool = False,
) -> pd.DataFrame:
    """Simulate a reproducible cohort with optional noise and rhythm variations.

    Default arguments preserve the original seed-based cohort generation.
    """
    if n_children <= 0:
        raise ValueError("n_children must be positive.")

    rng = np.random.default_rng(seed)
    frames = []
    for index in range(n_children):
        profile_index = index % 10
        if profile_index < 6:
            baseline = float(rng.uniform(36.5, 37.0))
            amplitude = float(rng.uniform(0.3, 0.5))
            max_peak = None
        elif profile_index < 8:
            baseline = float(rng.uniform(37.42, 37.5))
            amplitude = float(rng.uniform(0.47, 0.5))
            max_peak = None
        else:
            baseline = float(rng.uniform(36.1, 36.25))
            amplitude = float(rng.uniform(0.3, 0.35))
            max_peak = float(rng.uniform(37.6, 37.9))

        child_seed = int(rng.integers(0, np.iinfo(np.int32).max))
        child = simulate_child(
            child_id=f"child_{index + 1}",
            baseline_mean=baseline,
            amplitude=amplitude,
            noise_sd=noise_sd,
            days=days,
            seed=child_seed,
            max_peak=max_peak,
            imperfect_rhythm=imperfect_rhythm,
        )
        child.attrs["profile"] = (
            "typical" if profile_index < 6 else "high" if profile_index < 8 else "low"
        )
        frames.append(child)

    cohort = pd.concat(frames, ignore_index=True)
    cohort.attrs["profiles"] = {
        f"child_{index + 1}": frame.attrs["profile"]
        for index, frame in enumerate(frames)
    }
    return cohort[CSV_COLUMNS]


def _episode_count(labels: pd.Series) -> int:
    """Count separate runs of positive fever labels."""
    values = labels.to_numpy()
    return int(np.count_nonzero((values == 1) & np.r_[True, values[:-1] == 0]))


def _plot_temperatures(
    frame: pd.DataFrame,
    path: Path,
    title: str,
    show_fever_line: bool = False,
) -> None:
    """Save a temperature chart with readable dates and labels."""
    figure, axis = plt.subplots(figsize=(11, 4))
    timestamps = pd.to_datetime(frame["timestamp"])
    axis.plot(timestamps, frame["temperature_c"], linewidth=1.5)
    if show_fever_line:
        axis.axhline(38.0, color="firebrick", linestyle="--", label="38 C")
        axis.legend()
    axis.set(title=title, xlabel="Timestamp", ylabel="Temperature (C)")
    axis.grid(alpha=0.25)
    figure.autofmt_xdate()
    figure.tight_layout()
    figure.savefig(path, dpi=140)
    plt.close(figure)


def _save_plots(cohort: pd.DataFrame, output_directory: Path) -> list[Path]:
    """Save the four requested example plots under data/plots."""
    output_directory.mkdir(parents=True, exist_ok=True)
    paths = []

    typical = cohort[cohort["child_id"] == "child_1"].copy()
    typical_day = typical.iloc[:SAMPLES_PER_DAY]
    path = output_directory / "typical_normal_day.png"
    _plot_temperatures(typical_day, path, "Typical child: normal day")
    paths.append(path)

    fever_child = cohort[cohort["child_id"] == "child_3"].copy()
    fever_positions = np.flatnonzero(fever_child["fever_label"].to_numpy())
    center = int(fever_positions[0]) if len(fever_positions) else 8 * SAMPLES_PER_DAY
    begin = max(0, center - 3 * SAMPLES_PER_DAY)
    path = output_directory / "fever_episode_week.png"
    _plot_temperatures(
        fever_child.iloc[begin : begin + 7 * SAMPLES_PER_DAY],
        path,
        "Child with fever episode: seven days",
        show_fever_line=True,
    )
    paths.append(path)

    high_child = cohort[cohort["child_id"] == "child_7"].copy()
    path = output_directory / "high_baseline_healthy_week.png"
    _plot_temperatures(
        high_child.iloc[: 7 * SAMPLES_PER_DAY],
        path,
        "High-baseline child: healthy week",
        show_fever_line=True,
    )
    paths.append(path)

    low_child = cohort[cohort["child_id"] == "child_9"].copy()
    low_positions = np.flatnonzero(low_child["fever_label"].to_numpy())
    center = int(low_positions[0]) if len(low_positions) else 8 * SAMPLES_PER_DAY
    begin = max(0, center - 3 * SAMPLES_PER_DAY)
    path = output_directory / "low_baseline_fever_episode.png"
    _plot_temperatures(
        low_child.iloc[begin : begin + 7 * SAMPLES_PER_DAY],
        path,
        "Low-baseline child: fever episode",
        show_fever_line=True,
    )
    paths.append(path)
    return paths


def _print_summary(cohort: pd.DataFrame) -> None:
    """Print dataset size, episode counts, and healthy high readings."""
    print(f"Rows: {len(cohort)}")
    print(f"Children: {cohort['child_id'].nunique()}")
    print("Fever episodes per child:")
    for child_id, child in cohort.groupby("child_id", sort=False):
        print(f"  {child_id}: {_episode_count(child['fever_label'])}")
    healthy_high = (
        cohort.loc[cohort["fever_label"] == 0]
        .assign(over_38=lambda rows: rows["temperature_c"] >= 38.0)
        .groupby("child_id")["over_38"]
        .sum()
    )
    print("Healthy readings >= 38 C per child:")
    for child_id, count in healthy_high.items():
        print(f"  {child_id}: {int(count)}")


def main() -> None:
    """Generate the cohort CSV, summary, and plots."""
    data_directory = Path(__file__).resolve().parent
    cohort = simulate_cohort()
    cohort.to_csv(data_directory / "children.csv", index=False)
    _print_summary(cohort)
    print("Plots:")
    for plot_path in _save_plots(cohort, data_directory / "plots"):
        print(f"  {plot_path.relative_to(data_directory.parent)}")


if __name__ == "__main__":
    main()
