import pandas as pd

from detector.metrics import calculate_metrics


def test_known_episode_detection_delay_and_false_alarm_counts():
    timestamps = pd.date_range("2026-01-01", periods=24, freq="h")
    fever_label = [0] * 24
    fever_label[8:10] = [1, 1]
    states = ["Normal"] * 24
    states[6:8] = ["Fever", "Fever"]
    states[14:16] = ["Fever", "Fever"]
    detections = pd.DataFrame(
        {
            "child_id": "child_test",
            "timestamp": timestamps,
            "fever_label": fever_label,
            "fixed_state": states,
            "personalized_state": states,
        }
    )

    cohort, per_child = calculate_metrics(detections)

    assert len(cohort) == 3
    for detector in ("fixed", "personalized_fever_only", "personalized_watch_or_fever"):
        row = cohort.loc[cohort["detector"] == detector].iloc[0]
        assert row["episodes"] == 1
        assert row["detected_episodes"] == 1
        assert row["missed_episodes"] == 0
        assert row["alert_events"] == 2
        assert row["matched_alert_events"] == 1
        assert row["false_alarms"] == 1
        assert row["false_alarms_per_child_per_day"] == 1.0
        assert row["sensitivity"] == 1.0
        assert row["precision"] == 0.5
        assert row["median_detection_delay_minutes"] == -120
        assert row["p90_detection_delay_minutes"] == -120
    assert len(per_child) == 3
