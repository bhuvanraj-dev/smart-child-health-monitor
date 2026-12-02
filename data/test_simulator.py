import numpy as np
import pandas as pd

from data.simulator import CSV_COLUMNS, SAMPLES_PER_DAY, simulate_child, simulate_cohort


def test_simulate_child_has_frozen_columns_and_half_hour_rows():
    frame = simulate_child(
        "child_test", baseline_mean=36.8, amplitude=0.4, noise_sd=0.1, days=10, seed=3
    )

    assert list(frame.columns) == CSV_COLUMNS
    assert len(frame) == 10 * SAMPLES_PER_DAY
    times = pd.to_datetime(frame["timestamp"])
    assert set(times.diff().dropna().dt.total_seconds()) == {1800.0}
    assert np.isfinite(frame["temperature_c"]).all()
    assert frame["temperature_c"].between(34, 41).all()


def test_simulate_child_rejects_episode_in_healthy_week():
    try:
        simulate_child(
            "child_test",
            baseline_mean=36.8,
            amplitude=0.4,
            noise_sd=0.1,
            days=10,
            fever_episodes=["2026-10-03T12:00:00"],
        )
    except ValueError as error:
        assert "first 7 days" in str(error)
    else:
        raise AssertionError("A fever episode in the healthy period should be rejected.")


def test_cohort_episode_profiles_and_healthy_threshold_cases():
    cohort = simulate_cohort(seed=42)
    assert list(cohort.columns) == CSV_COLUMNS
    assert len(cohort) == 10 * 30 * SAMPLES_PER_DAY
    assert cohort["temperature_c"].between(34, 41).all()

    for child_id, child in cohort.groupby("child_id"):
        assert child["fever_label"].iloc[: 7 * SAMPLES_PER_DAY].eq(0).all()
        labels = child["fever_label"].to_numpy()
        episode_count = int(np.count_nonzero((labels == 1) & np.r_[True, labels[:-1] == 0]))
        assert 2 <= episode_count <= 4, child_id

    for child_id in ("child_7", "child_8"):
        healthy = cohort[
            (cohort["child_id"] == child_id) & (cohort["fever_label"] == 0)
        ]
        assert (healthy["temperature_c"] >= 38.0).any(), child_id

    for child_id in ("child_9", "child_10"):
        fever = cohort[
            (cohort["child_id"] == child_id) & (cohort["fever_label"] == 1)
        ]
        assert fever["temperature_c"].max() < 38.0, child_id
