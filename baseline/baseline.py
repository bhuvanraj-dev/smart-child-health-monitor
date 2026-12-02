"""Fit and visualize per-child temperature baselines."""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd


MODEL_PATH = Path(__file__).with_name("models.json")


def _design_matrix(timestamps: pd.Series, sleep_flag: pd.Series) -> np.ndarray:
    """Build the daily-cycle and sleep features for each reading."""
    hour = (
        timestamps.dt.hour
        + timestamps.dt.minute / 60
        + timestamps.dt.second / 3600
    ).to_numpy(dtype=float)
    return np.column_stack(
        [
            np.ones(len(hour)),
            np.sin(2 * np.pi * hour / 24),
            np.cos(2 * np.pi * hour / 24),
            sleep_flag.to_numpy(dtype=float),
        ]
    )


def fit_baseline(df_child: pd.DataFrame, train_days: int = 7) -> dict[str, float | int]:
    """Fit the baseline using only the child's first ``train_days`` calendar days."""
    if train_days <= 0:
        raise ValueError("train_days must be positive.")

    timestamps = pd.to_datetime(df_child["timestamp"])
    first_day = timestamps.min().normalize()
    # Keep only readings from the initial calendar-day training window.
    training_mask = timestamps < first_day + pd.Timedelta(days=train_days)
    training_rows = df_child.loc[training_mask]
    if training_rows.empty:
        raise ValueError("No readings fall within the training window.")

    training_times = timestamps.loc[training_mask]
    features = _design_matrix(training_times, training_rows["sleep_flag"])
    temperatures = training_rows["temperature_c"].to_numpy(dtype=float)

    # Least squares finds the four coefficients that best match the readings.
    coefficients, *_ = np.linalg.lstsq(features, temperatures, rcond=None)
    residuals = temperatures - features @ coefficients
    # Keep the uncertainty positive even when an exact fit has round-off residuals.
    residual_sd = max(float(np.std(residuals, ddof=1)), float(np.finfo(float).eps))

    return {
        "a": float(coefficients[0]),
        "b": float(coefficients[1]),
        "c": float(coefficients[2]),
        "d": float(coefficients[3]),
        "residual_sd": residual_sd,
        "train_days": int(train_days),
        "n_train": int(len(training_rows)),
    }


def predict(model: dict[str, float | int], df_child: pd.DataFrame) -> pd.Series:
    """Return expected temperatures for all rows, preserving the input index."""
    timestamps = pd.to_datetime(df_child["timestamp"])
    features = _design_matrix(timestamps, df_child["sleep_flag"])
    # Use the same feature order as the fitted model.
    coefficients = np.array([model["a"], model["b"], model["c"], model["d"]])
    return pd.Series(
        features @ coefficients,
        index=df_child.index,
        name="expected_temperature_c",
    )


def fit_all(
    df: pd.DataFrame, train_days: int = 7
) -> dict[str, dict[str, float | int]]:
    """Fit every child and save the resulting models to ``baseline/models.json``."""
    models = {
        str(child_id): fit_baseline(child_rows, train_days)
        for child_id, child_rows in df.groupby("child_id", sort=False)
    }
    # Save the model parameters so downstream code can reuse them.
    MODEL_PATH.write_text(json.dumps(models, indent=2), encoding="utf-8")
    return models


def plot_baseline(
    df_child: pd.DataFrame, model: dict[str, float | int], path: str | Path
) -> None:
    """Plot actual and expected temperatures for the seven days after training."""
    timestamps = pd.to_datetime(df_child["timestamp"])
    window_start = timestamps.min().normalize() + pd.Timedelta(
        days=int(model["train_days"])
    )
    window_end = window_start + pd.Timedelta(days=7)
    plot_rows = df_child.loc[
        (timestamps >= window_start) & (timestamps < window_end)
    ].copy()
    if plot_rows.empty:
        raise ValueError("No readings fall within the seven-day plot window.")

    expected = predict(model, plot_rows)
    plot_times = pd.to_datetime(plot_rows["timestamp"])
    figure, axis = plt.subplots(figsize=(12, 5))
    axis.plot(plot_times, plot_rows["temperature_c"], label="Actual")
    axis.plot(plot_times, expected, label="Expected baseline")
    axis.axhline(38, color="red", linestyle="--", label="38 C")
    axis.set(title="Child temperature baseline", xlabel="Time", ylabel="Temperature (C)")
    axis.legend()
    figure.autofmt_xdate()

    output_path = Path(path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    figure.savefig(output_path, bbox_inches="tight")
    plt.close(figure)


def main() -> None:
    """Fit the dataset, print model coefficients, and save example plots."""
    project_dir = Path(__file__).resolve().parent.parent
    data = pd.read_csv(project_dir / "data" / "children.csv")
    models = fit_all(data)

    table = pd.DataFrame.from_dict(
        {
            child_id: {
                "child_id": child_id,
                **{key: model[key] for key in ("a", "b", "c", "d", "residual_sd")},
            }
            for child_id, model in models.items()
        },
        orient="index",
    )
    print(table.to_string(index=False))

    if "child_1" not in models:
        raise ValueError("The dataset must contain child_1 for the typical-child plot.")
    other_children = {key: model for key, model in models.items() if key != "child_1"}
    if len(other_children) < 2:
        raise ValueError("At least two additional children are needed for high/low plots.")

    high_child = max(other_children, key=lambda child_id: other_children[child_id]["a"])
    low_child = min(other_children, key=lambda child_id: other_children[child_id]["a"])
    print(f"Plot child_ids: child_1 (typical), {high_child} (high), {low_child} (low)")

    children = {
        child_id: child_rows
        for child_id, child_rows in data.groupby("child_id", sort=False)
    }
    plots_dir = project_dir / "data" / "plots"
    for child_id in ("child_1", high_child, low_child):
        plot_baseline(
            children[child_id],
            models[child_id],
            plots_dir / f"{child_id}_baseline.png",
        )


if __name__ == "__main__":
    main()
