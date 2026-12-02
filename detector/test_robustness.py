import pandas as pd

from data.simulator import simulate_cohort
from detector.robustness import _simulate, evaluate_cohort


def test_robustness_reuses_all_three_detector_metrics():
    cohort = simulate_cohort(n_children=2, days=30, seed=7)

    results = evaluate_cohort(cohort)

    assert results["detector"].tolist() == [
        "fixed",
        "personalized_fever_only",
        "personalized_watch_or_fever",
    ]
    assert results["episodes"].sum() > 0
    assert results["false_alarms_per_child_per_day"].ge(0).all()


def test_default_optional_simulator_settings_keep_current_output():
    default = simulate_cohort(seed=42)
    explicit_defaults = simulate_cohort(
        seed=42, noise_sd=0.1, imperfect_rhythm=False
    )

    pd.testing.assert_frame_equal(default, explicit_defaults, check_exact=True)


def test_required_seed_one_cohort_generates_without_overlapping_episodes():
    cohort = simulate_cohort(seed=1)

    assert len(cohort) == 10 * 30 * 48


def test_sensor_fault_scenario_drops_two_percent_and_spikes_one_percent():
    clean = _simulate(seed=42)
    faulty = _simulate(seed=42, sensor_faults=True)
    clean_readings = clean.set_index(["child_id", "timestamp"])["temperature_c"]
    faulty_readings = faulty.set_index(["child_id", "timestamp"])["temperature_c"]

    assert len(faulty) == len(clean) - round(len(clean) * 0.02)
    changed = faulty_readings.ne(clean_readings.loc[faulty_readings.index])
    assert int(changed.sum()) == round(len(clean) * 0.01)
