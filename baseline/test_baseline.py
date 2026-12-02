import numpy as np
import pandas as pd

from .baseline import fit_baseline, predict


def test_fit_baseline_recovers_known_coefficients_and_predicts_all_rows():
    timestamps = pd.date_range("2026-01-01", periods=8 * 48, freq="30min")
    hour = timestamps.hour + timestamps.minute / 60
    sleep_flag = ((hour >= 21) | (hour < 7)).astype(int)
    expected = (
        36.8
        + 0.3 * np.sin(2 * np.pi * hour / 24)
        - 0.1 * np.cos(2 * np.pi * hour / 24)
        - 0.15 * sleep_flag
    )
    child = pd.DataFrame(
        {
            "timestamp": timestamps,
            "temperature_c": expected,
            "sleep_flag": sleep_flag,
        }
    )

    model = fit_baseline(child, train_days=7)
    predictions = predict(model, child)

    assert np.isclose(model["a"], 36.8, atol=1e-10)
    assert np.isclose(model["b"], 0.3, atol=1e-10)
    assert np.isclose(model["c"], -0.1, atol=1e-10)
    assert np.isclose(model["d"], -0.15, atol=1e-10)
    assert len(predictions) == len(child)
    assert model["n_train"] == 7 * 48
    assert model["residual_sd"] > 0
