from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from backend import db, live, main
from backend.main import app


@pytest.fixture
def live_client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "live-test.db")
    monkeypatch.setattr(live, "MODEL_PATH", tmp_path / "live_models.json")
    monkeypatch.setattr(main, "COOLDOWN_MINUTES", 30)
    monkeypatch.setattr(main, "push_status", lambda: (True, None))
    monkeypatch.setattr(main, "send_push", lambda *args: "test-message")
    db.initialize_db()
    with TestClient(app) as test_client:
        yield test_client


def _payload(child_id="live_1", temperature=36.5, timestamp=None, **extra):
    return {
        "child_id": child_id,
        "temperature_c": temperature,
        "timestamp": timestamp or datetime.now(timezone.utc).isoformat(),
        "source": "thermometer_manual",
        **extra,
    }


def _add(live_client, payload):
    response = live_client.post("/live/readings", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def _training_readings(live_client, child_id="live_1"):
    start = datetime.now(timezone.utc).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    start -= timedelta(days=5)
    values = [36.30, 36.41, 36.55, 36.72, 36.36, 36.61]
    for day in range(3):
        for index, hour in enumerate((6, 9, 12, 15, 18, 21)):
            timestamp = start + timedelta(days=day, hours=hour)
            _add(
                live_client,
                _payload(
                    child_id,
                    values[(day * 2 + index) % len(values)],
                    timestamp.isoformat(),
                ),
            )


def test_live_reading_validation_and_duplicate_window(live_client):
    assert live_client.post(
        "/live/readings", json=_payload(child_id="child-name")
    ).status_code == 422
    assert live_client.post(
        "/live/readings", json=_payload(temperature=33.9)
    ).status_code == 422
    assert live_client.post(
        "/live/readings",
        json=_payload(timestamp=(datetime.now(timezone.utc) + timedelta(minutes=6)).isoformat()),
    ).status_code == 422

    timestamp = datetime.now(timezone.utc).isoformat()
    assert live_client.post(
        "/live/readings", json=_payload(timestamp=timestamp)
    ).status_code == 201
    duplicate_time = datetime.fromisoformat(timestamp) + timedelta(seconds=45)
    duplicate = live_client.post(
        "/live/readings", json=_payload(timestamp=duplicate_time.isoformat())
    )
    assert duplicate.status_code == 409


def test_live_baseline_learning_progress_and_readiness(live_client):
    start = datetime.now(timezone.utc) - timedelta(days=4)
    for index in range(live.LIVE_MIN_READINGS - 1):
        timestamp = start + timedelta(days=index // 6, hours=(index % 6) * 3)
        _add(
            live_client,
            _payload(timestamp=timestamp.isoformat(), temperature=36.5 + index % 2 * 0.1),
        )

    progress = live_client.get("/live/status", params={"child_id": "live_1"}).json()
    assert progress["baseline_status"] == "learning"
    assert progress["baseline_progress"]["readings"] == live.LIVE_MIN_READINGS - 1

    _training_readings(live_client, child_id="live_2")
    ready = live_client.get("/live/status", params={"child_id": "live_2"}).json()
    assert ready["baseline_status"] == "ready"
    assert ready["readings_count"] == live.LIVE_MIN_READINGS
    assert live.MODEL_PATH.is_file()
    assert live_client.get("/live/children").json() == [
        {"child_id": "live_1"},
        {"child_id": "live_2"},
    ]


def test_personalized_watch_fever_cooldown_and_privacy_delete(
    live_client, monkeypatch
):
    _training_readings(live_client)
    live_client.post("/register-token", json={"child_id": "live_1", "token": "test-token"})

    start = datetime.now(timezone.utc).replace(
        hour=9, minute=0, second=0, microsecond=0
    ) - timedelta(days=1) + timedelta(minutes=2)

    def add_at(minutes, temperature):
        return _add(
            live_client,
            _payload(
                temperature=temperature,
                timestamp=(start + timedelta(minutes=minutes)).isoformat(),
            ),
        )

    add_at(0, 37.1)
    watch = add_at(60, 37.1)
    assert watch["evaluation"]["personalized_state"] == "Watch"
    assert watch["alerts"][0]["level"] == "Watch"
    assert watch["alerts"][0]["sent"] is True

    add_at(120, 36.5)
    add_at(180, 36.5)
    cooldown_watch = add_at(240, 37.1)
    assert cooldown_watch["evaluation"]["personalized_state"] == "Watch"
    assert "Cooldown" in cooldown_watch["alerts"][0]["delivery"]
    repeated_watch = add_at(300, 37.1)
    assert repeated_watch["evaluation"]["personalized_state"] == "Watch"
    assert repeated_watch["alerts"] == []

    add_at(360, 37.4)
    fever = add_at(420, 37.4)
    assert fever["evaluation"]["personalized_state"] == "Fever"
    assert fever["alerts"][0]["level"] == "Fever"

    monkeypatch.setenv("ADMIN_TOKEN", "test-admin-token")
    deleted = live_client.delete(
        "/live/readings",
        params={"child_id": "live_1"},
        headers={"X-Admin-Token": "test-admin-token"},
    )
    assert deleted.json() == {
        "child_id": "live_1",
        "deleted_readings": 26,
        "deleted": True,
    }
    assert live_client.get("/live/children").json() == []
    assert live_client.get("/live/status", params={"child_id": "live_1"}).json()[
        "baseline_status"
    ] == "learning"
    assert live.MODEL_PATH.read_text(encoding="utf-8") == "{}"
    assert db.list_live_alerts("live_1") == []
    assert db.get_token("live_1") is None
