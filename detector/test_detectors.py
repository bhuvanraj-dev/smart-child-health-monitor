import numpy as np
import pandas as pd

from detector.fixed_detector import detect as detect_fixed
from detector.personalized_detector import detect as detect_personalized


def _readings(jump: float = 0.0, spike_index: int | None = None, spike: float = 0.0):
    timestamps = pd.date_range("2026-10-01", periods=10 * 48, freq="30min")
    hour = timestamps.hour.to_numpy() + timestamps.minute.to_numpy() / 60
    temperature = 36.8 + 0.3 * np.sin(2 * np.pi * hour / 24)
    temperature = np.asarray(temperature, dtype=float)
    temperature[7 * 48 :] += jump
    if spike_index is not None:
        temperature[spike_index] += spike
    return pd.DataFrame(
        {
            "child_id": "child_test",
            "timestamp": timestamps,
            "temperature_c": temperature,
            "sleep_flag": 0,
            "fever_label": 0,
        }
    )


def _model():
    return {
        "a": 36.8,
        "b": 0.3,
        "c": 0.0,
        "d": 0.0,
        "residual_sd": 0.2,
        "train_days": 7,
        "n_train": 7 * 48,
    }


def test_fixed_detector_uses_38_degree_threshold():
    readings = pd.DataFrame({"temperature_c": [37.9, 38.0]})

    result = detect_fixed(readings)

    assert result["state"].tolist() == ["Normal", "Fever"]


def test_personalized_detector_stays_normal_on_healthy_daily_rhythm():
    result = detect_personalized(_readings(), {"child_test": _model()})

    assert set(result["state"]) == {"Normal"}


def test_sustained_jump_is_watch_then_fever():
    result = detect_personalized(_readings(jump=1.2), {"child_test": _model()})

    assert result["state"].iloc[:2].tolist() == ["Watch", "Fever"]


def test_single_small_noisy_spike_does_not_fire():
    spike_index = 7 * 48 + 20
    result = detect_personalized(
        _readings(spike_index=spike_index, spike=0.45),
        {"child_test": _model()},
    )

    assert set(result["state"]) == {"Normal"}


def test_personalized_detector_skips_training_window():
    readings = _readings()
    result = detect_personalized(readings, {"child_test": _model()})

    assert len(result) == 3 * 48
    assert result["timestamp"].min() == pd.Timestamp("2026-10-08")
