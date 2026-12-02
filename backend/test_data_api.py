import re

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend import data_api
from backend.main import app
from detector.messages import build_message


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def test_children_returns_baseline_and_episode_fields(client):
    response = client.get("/children")

    assert response.status_code == 200
    child = next(row for row in response.json() if row["child_id"] == "child_8")
    assert set(child) == {
        "child_id",
        "mean_healthy_temp",
        "fever_episodes",
        "baseline_a",
        "residual_sd",
    }
    assert child["fever_episodes"] > 0


def test_readings_include_expected_baseline_and_z_score(client):
    response = client.get(
        "/readings",
        params={"child_id": "child_8", "start_day": 8, "days": 7},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["child_id"] == "child_8"
    assert body["residual_sd"] > 0
    reading = body["readings"][0]
    assert set(reading) == {
        "timestamp",
        "temperature_c",
        "expected_temp",
        "z",
        "fixed_state",
        "personalized_state",
        "fever_label",
    }
    assert reading["z"] == pytest.approx(
        (reading["temperature_c"] - reading["expected_temp"]) / body["residual_sd"]
    )


@pytest.mark.parametrize(
    "params",
    [
        {"child_id": "child_8", "start_day": 7, "days": 7},
        {"child_id": "child_8", "start_day": 31, "days": 7},
        {"child_id": "child_8", "start_day": 8, "days": 0},
        {"child_id": "child_8", "start_day": 8, "days": 15},
        {"child_id": "child_8", "start_day": 30, "days": 2},
    ],
)
def test_readings_reject_invalid_window(params, client):
    assert client.get("/readings", params=params).status_code == 422


def test_demo_presets_use_data_and_keep_windows_inside_evaluation_days(client):
    response = client.get("/demo-presets")

    assert response.status_code == 200
    presets = response.json()["presets"]
    assert len(presets) == 5
    assert all(
        set(preset) == {"label", "child_id", "start_day", "days", "detector"}
        for preset in presets
    )
    assert all(
        8 <= preset["start_day"] <= 30
        and 1 <= preset["days"] <= 14
        and preset["start_day"] + preset["days"] - 1 <= 30
        for preset in presets
    )

    detections = pd.read_csv(data_api.DETECTIONS_PATH)
    healthy = detections.loc[detections["fever_label"].eq(0)]
    expected_high = (
        healthy.loc[healthy["temperature_c"].ge(38.0)]
        .groupby("child_id")
        .size()
        .idxmax()
    )
    healthy_means = healthy.groupby("child_id")["temperature_c"].mean()
    assert presets[0]["child_id"] == expected_high
    assert presets[0]["detector"] == "fixed"
    assert presets[1]["child_id"] == presets[0]["child_id"]
    assert presets[1]["start_day"] == presets[0]["start_day"]
    assert presets[1]["days"] == presets[0]["days"] == 3
    assert presets[1]["detector"] == "personalized"
    assert presets[2]["child_id"] == healthy_means.idxmin()
    assert presets[3]["child_id"] == presets[2]["child_id"]
    assert presets[2]["start_day"] == presets[3]["start_day"]
    assert presets[2]["days"] == presets[3]["days"] == 3
    assert presets[2]["detector"] == "fixed"
    assert presets[3]["detector"] == "personalized"
    assert presets[4]["days"] == 7
    assert presets[4]["detector"] == "compare"

    evaluation_start = pd.to_datetime(detections["timestamp"]).min().normalize()

    def window(preset):
        start = evaluation_start + pd.Timedelta(days=preset["start_day"] - 8)
        return start, start + pd.Timedelta(days=preset["days"])

    false_alarms = detections.loc[
        detections["child_id"].eq(presets[0]["child_id"])
        & detections["fever_label"].eq(0)
        & detections["temperature_c"].ge(38.0)
        & detections["fixed_state"].eq("Fever")
    ].copy()
    false_alarms["timestamp"] = pd.to_datetime(false_alarms["timestamp"])
    false_alarms["day"] = (
        (false_alarms["timestamp"].dt.normalize() - evaluation_start).dt.days + 8
    )
    alarm_counts = false_alarms.groupby("day").size()
    selected_count = sum(
        int(alarm_counts.get(day, 0))
        for day in range(presets[0]["start_day"], presets[0]["start_day"] + 3)
    )
    assert selected_count == max(
        sum(int(alarm_counts.get(day, 0)) for day in range(start, start + 3))
        for start in range(8, 29)
    )

    low_rows = detections.loc[detections["child_id"].eq(presets[2]["child_id"])].copy()
    low_rows["timestamp"] = pd.to_datetime(low_rows["timestamp"])
    first_fever = low_rows.loc[low_rows["fever_label"].eq(1), "timestamp"].min()
    low_window_start, low_window_end = window(presets[2])
    assert low_window_start <= first_fever < low_window_end

    typical_rows = detections.loc[detections["child_id"].eq(presets[4]["child_id"])].copy()
    typical_rows["timestamp"] = pd.to_datetime(typical_rows["timestamp"])
    fever_rows = typical_rows.loc[typical_rows["fever_label"].eq(1)].copy()
    fever_rows["episode"] = (
        fever_rows.index.to_series().diff().ne(1).cumsum()
    )
    longest_episode = fever_rows.groupby("episode")["timestamp"].agg(
        start="min", end="max", count="size"
    ).sort_values("count", ascending=False).iloc[0]
    typical_window_start, typical_window_end = window(presets[4])
    assert typical_window_start <= longest_episode["start"]
    assert longest_episode["end"] < typical_window_end


def test_summary_returns_both_result_tables(client):
    response = client.get("/summary")

    assert response.status_code == 200
    body = response.json()
    assert {"cohort", "per_child"} == set(body)
    assert len(body["cohort"]) == 3
    assert len(body["per_child"]) == 30


@pytest.mark.parametrize(
    ("level"),
    ["Watch", "Fever"],
)
def test_message_endpoint_returns_shared_template(level, client):
    response = client.get(
        "/message", params={"level": level, "temperature": 38.4}
    )

    assert response.status_code == 200
    assert response.json() == {"message": build_message(level, 38.4)}
    assert "not a medical diagnosis" in response.json()["message"]


@pytest.mark.parametrize("level", ["Watch", "Fever"])
def test_advice_endpoint_returns_structured_template(level, client, monkeypatch):
    monkeypatch.delenv("ADVICE_MODE", raising=False)
    response = client.get(
        "/advice",
        params={
            "level": level,
            "temperature": 38.4,
            "deviation": 0.8,
            "expected_temp": 37.6,
            "time_of_day": "evening",
            "trend": "rising",
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["source"] == "template"
    assert body["checks"] == []
    assert "not a medical diagnosis" in body["text"].lower()


def test_missing_data_file_returns_actionable_503(client, monkeypatch, tmp_path):
    data_api._read_csv.cache_clear()
    monkeypatch.setattr(data_api, "CHILDREN_PATH", tmp_path / "children.csv")
    response = client.get("/children")
    data_api._read_csv.cache_clear()

    assert response.status_code == 503
    assert "children.csv" in response.json()["detail"]
    assert "python data/simulator.py" in response.json()["detail"]


@pytest.mark.parametrize(
    ("level", "temperature"),
    [("Watch", 37.6), ("Fever", 38.4)],
)
def test_message_templates_never_contain_drug_dose_patterns(level, temperature):
    message = build_message(level, temperature)

    assert re.search(r"\d+\s*(?:mg|ml)\b", message, re.IGNORECASE) is None
    expected = (
        "Temperature is rising above this child's usual pattern (37.6 C). "
        "Keep monitoring. This is not a medical diagnosis."
        if level == "Watch"
        else "Temperature is high (38.4 C), well above this child's usual pattern. "
        "This is not a medical diagnosis. Consult a doctor if symptoms continue."
    )
    assert message == expected


def test_detector_config_returns_shared_constants(client):
    response = client.get("/config/detector")
    assert response.status_code == 200
    body = response.json()
    assert body["fixed_threshold_c"] == 38.0
    assert body["watch_z"] == 2.0
    assert body["fever_z"] == 3.0


def test_optional_result_endpoints_report_availability(client, monkeypatch, tmp_path):
    monkeypatch.setattr(data_api, "DATA_DIR", tmp_path)
    data_api._read_csv.cache_clear()
    assert client.get("/results/robustness").json() == {"available": False, "rows": []}
    assert client.get("/results/real").json() == {"available": False, "rows": []}
