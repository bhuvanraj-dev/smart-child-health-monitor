from __future__ import annotations

import json
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from backend import db, live, main, simulation_engine
from backend.main import app
from backend.prediction import _load_and_train_cohort_models


@pytest.fixture
def master_client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "master.db")
    monkeypatch.setattr(live, "MODEL_PATH", tmp_path / "master_live_models.json")
    monkeypatch.setattr(main, "COOLDOWN_MINUTES", 30)
    monkeypatch.setenv("JWT_SECRET", "master-upgrade-test-secret-32-bytes-long")
    monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")
    simulation_engine.engine.running = False
    simulation_engine.engine.paused = False
    simulation_engine.engine.reset()
    db.initialize_db()
    with TestClient(app) as client:
        yield client


def test_demo_auth_guard_and_10_child_linking(master_client, monkeypatch):
    monkeypatch.setenv("DEMO_AUTH_ENABLED", "0")
    disabled = master_client.post(
        "/auth/demo-login",
        json={"email": "demo_parent@example.com", "password": "any-password"},
    )
    assert disabled.status_code == 403

    monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")
    enabled = master_client.post(
        "/auth/demo-login",
        json={"email": "demo_parent@example.com", "password": "demo"},
    )
    assert enabled.status_code == 200
    body = enabled.json()
    assert body["demo_mode"] is True
    assert len(body["child_ids"]) == 10
    assert "child_1" in body["child_ids"]
    assert "child_10" in body["child_ids"]

    # Production login still rejects wrong passwords
    bad_prod = master_client.post(
        "/auth/login",
        json={"email": "demo_parent@example.com", "password": "wrong-password"},
    )
    assert bad_prod.status_code == 401


def test_simulation_playback_ws_and_automatic_fcm_dispatch(master_client, monkeypatch):
    auth = master_client.post(
        "/auth/demo-login",
        json={"email": "sim_parent@example.com", "password": "secret"},
    ).json()
    headers = {"Authorization": f"Bearer {auth['access_token']}"}

    # Register parent mobile device FCM token
    tok_resp = master_client.post(
        "/api/notifications/tokens",
        json={
            "token": "android-device-fcm-token-1",
            "platform": "android",
            "device_label": "Pixel 8",
        },
        headers=headers,
    )
    assert tok_resp.status_code == 200

    dispatched: list[tuple] = []
    monkeypatch.setattr(main, "push_status", lambda: (True, None))
    monkeypatch.setattr(
        main,
        "send_push",
        lambda token, title, body, data: dispatched.append((token, title, data)) or "fcm-msg-1",
    )

    # Jump to first fever window and step forward while listening over WebSocket
    jump = master_client.post(
        "/api/simulation/jump", json={"target": "first_fever"}, headers=headers
    )
    assert jump.status_code == 200

    with master_client.websocket_connect(f"/ws?token={auth['access_token']}") as ws:
        ready = ws.receive_json()
        assert ready["type"] == "connection.ready"

        step = master_client.post(
            "/api/simulation/step", json={"steps": 6}, headers=headers
        )
        assert step.status_code == 200
        status_payload = step.json()["status"]
        assert status_payload["simulated"] is True
        assert status_payload["ticks_processed"] == 6

        event_types = set()
        for _ in range(30):
            try:
                msg = ws.receive_json()
                event_types.add(msg["type"])
                if msg["type"] == "simulation.tick" and msg["payload"]["ticks_processed"] == 6:
                    break
            except Exception:
                break
        assert "reading.created" in event_types
        assert "device.updated" in event_types

    # Verify automatic FCM notification was dispatched for alert transition (not for every normal reading)
    assert len(dispatched) >= 1
    assert dispatched[0][0] == "android-device-fcm-token-1"
    assert "child_id" in dispatched[0][2]

    # Verify notification history recorded automatic dispatch
    notif_hist = master_client.get("/api/notifications/history", headers=headers).json()
    assert any(row["status"] == "sent" for row in notif_hist)

    # Verify speed, pause, resume controls
    assert master_client.post("/api/simulation/speed", json={"speed": 5.0}, headers=headers).json()["speed"] == 5.0
    assert master_client.post("/api/simulation/pause", headers=headers).json()["paused"] is True


def test_prediction_chronological_validation_and_insufficient_data_guard(master_client):
    auth = master_client.post(
        "/auth/demo-login",
        json={"email": "pred_parent@example.com", "password": "secret"},
    ).json()
    headers = {"Authorization": f"Bearer {auth['access_token']}"}

    # Insufficient data guard before readings exist
    early = master_client.get("/api/predictions/child_1", headers=headers)
    assert early.status_code == 200
    assert early.json()["status"] == "insufficient_data"
    assert early.json()["risk_category"] == "Insufficient data"

    # Chronological validation on Days 8-20 train -> Days 21-30 eval
    val = master_client.get("/api/predictions/validation", headers=headers).json()
    assert val["available"] is True
    assert "Days 8-20 train, Days 21-30 held-out test" in val["scheme"]
    for h in ("6h", "12h", "24h"):
        assert val["horizons"][h]["train_samples"] > 0
        assert val["horizons"][h]["eval_samples"] > 0
        assert val["horizons"][h]["auroc"] is not None
        assert val["horizons"][h]["auroc"] > 0.5

    # Populate 18 simulated steps -> full prediction works across all 10 children
    master_client.post("/api/simulation/jump", json={"target": "first_fever"}, headers=headers)
    master_client.post("/api/simulation/step", json={"steps": 18}, headers=headers)

    cohort_pred = master_client.get(
        "/api/predictions", params={"horizon_hours": 12}, headers=headers
    ).json()
    assert cohort_pred["experimental"] is True
    assert len(cohort_pred["children"]) == 10
    top = cohort_pred["highest_risk_child"]
    assert top is not None
    assert top["estimated_risk"] is not None
    assert len(top["contributing_factors"]) >= 1
    assert len(top["trajectory"]) >= 3
    assert set(top["horizons"].keys()) == {"6h", "12h", "24h"}


def test_multilingual_assistant_uses_actual_db_and_prediction_values(master_client):
    auth = master_client.post(
        "/auth/demo-login",
        json={"email": "ai_parent@example.com", "password": "secret"},
    ).json()
    headers = {"Authorization": f"Bearer {auth['access_token']}"}

    master_client.post("/api/simulation/jump", json={"target": "first_fever"}, headers=headers)
    master_client.post("/api/simulation/step", json={"steps": 18}, headers=headers)

    # 1. Overall monitoring overview
    overview_q = master_client.post(
        "/api/assistant/query",
        json={"query": "Give me an overview of all 10 children.", "language": "en"},
        headers=headers,
    ).json()
    assert overview_q["data_snapshot"]["total_children"] == 10
    assert "monitoring system" in overview_q["answer"].lower()

    # 2. Child-specific reading grounded in live DB
    child3_summary = master_client.get("/api/children/child_3", headers=headers).json()
    expected_temp = f"{child3_summary['last_valid_reading']['temperature_c']:.1f}"
    child_q = master_client.post(
        "/api/assistant/query",
        json={"query": "What is the current temperature of child 3?", "language": "en"},
        headers=headers,
    ).json()
    assert expected_temp in child_q["answer"]
    assert child_q["child_id"] == "child_3"

    # 3. Prediction question
    pred_q = master_client.post(
        "/api/assistant/query",
        json={"query": "Which child has the highest fever risk?", "language": "en"},
        headers=headers,
    ).json()
    assert pred_q["intent"] == "prediction"
    assert "highest_risk_child" in pred_q["data_snapshot"]

    # 4. Multilingual support (Hindi & Kannada)
    hi_q = master_client.post(
        "/api/assistant/query",
        json={"query": "Give me an overview of all 10 children.", "language": "hi"},
        headers=headers,
    ).json()
    assert hi_q["language"] == "hi"
    assert "निगरानी" in hi_q["answer"]

    kn_q = master_client.post(
        "/api/assistant/query",
        json={"query": "Give me an overview of all 10 children.", "language": "kn"},
        headers=headers,
    ).json()
    assert kn_q["language"] == "kn"
    assert "ಮಕ್ಕಳ" in kn_q["answer"]

    # 5. Widget summary aggregation
    widget = master_client.get("/api/widget/summary", headers=headers).json()
    assert widget["total_children"] == 10
    assert widget["highest_temp_child"] is not None
    assert widget["highest_risk_child"] is not None
