from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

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



def test_notification_settings_toggle_and_cooldown_override(
    master_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")
    auth = master_client.post(
        "/auth/demo-login",
        json={"email": "notif_ctrl@example.com", "password": "secret"},
    ).json()
    headers = {"Authorization": f"Bearer {auth['access_token']}"}

    # Unauthenticated access rejected
    assert master_client.get("/api/notifications/settings").status_code == 401
    assert master_client.post("/api/notifications/demo", json={}).status_code == 401

    initial = master_client.get("/api/notifications/settings", headers=headers).json()
    assert initial["auto_notifications_enabled"] is True

    updated = master_client.post(
        "/api/notifications/settings",
        json={"auto_notifications_enabled": False, "cooldown_minutes": 45},
        headers=headers,
    ).json()
    assert updated["auto_notifications_enabled"] is False
    assert updated["cooldown_minutes"] == 45

    health = master_client.get("/health").json()
    assert health["auto_notifications_enabled"] is False
    assert health["cooldown_minutes"] == 45

    # Simulation alerts still trigger and persist in DB, while automatic FCM dispatch is paused
    master_client.post("/api/simulation/jump", json={"target": "first_fever"}, headers=headers)
    step = master_client.post("/api/simulation/step", json={"steps": 4}, headers=headers).json()
    assert step["last_step"]["stepped"] is True

    history = master_client.get("/api/notifications/history", headers=headers).json()
    assert any(item["status"] == "auto_disabled" for item in history)


def test_demo_notification_endpoint_validates_tokens_and_masks_secret(
    master_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend import fcm

    monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")
    auth = master_client.post(
        "/auth/demo-login",
        json={"email": "demo_push_parent@example.com", "password": "secret"},
    ).json()
    headers = {"Authorization": f"Bearer {auth['access_token']}"}

    # Without registered devices -> honest failure
    empty_res = master_client.post("/api/notifications/demo", json={}, headers=headers).json()
    assert empty_res["sent"] is False
    assert empty_res["total_tokens"] == 0

    raw_token = "fcm-real-secret-token-998877"
    master_client.post(
        "/api/notifications/tokens",
        json={"token": raw_token, "platform": "android", "device_label": "Pixel Test"},
        headers=headers,
    )

    sent_payloads: list[dict] = []

    def fake_send_push(token: str, title: str, body: str, data: dict) -> str:
        sent_payloads.append({"token": token, "title": title, "body": body, "data": data})
        return "projects/demo/messages/msg-101"

    monkeypatch.setattr(fcm, "push_status", lambda: (True, None))
    monkeypatch.setattr(fcm, "send_push", fake_send_push)

    ok_res = master_client.post(
        "/api/notifications/demo",
        json={
            "title": "Smart Child Health Monitor",
            "body": "Demo push test.",
            "child_id": "child_2",
        },
        headers=headers,
    ).json()
    assert ok_res["sent"] is True
    assert ok_res["sent_count"] == 1
    assert ok_res["deliveries"][0]["token_hint"] == "...998877"
    assert raw_token not in str(ok_res)
    assert len(sent_payloads) == 1
    assert sent_payloads[0]["data"]["type"] == "demo_notification"
    assert sent_payloads[0]["data"]["child_id"] == "child_2"

    # Default demo notification body matches dashboard UX expectation
    default_res = master_client.post("/api/notifications/demo", json={}, headers=headers).json()
    assert default_res["sent"] is True
    assert sent_payloads[-1]["body"] == "Demo notification received successfully. Your mobile alert connection is active."

    dash_html = master_client.get("/dashboard.html").text
    assert 'id="nav-drawer-toggle"' in dash_html
    assert 'id="nav-drawer"' in dash_html
    assert "Send Demo Notification to Mobile" in dash_html
    assert 'id="sim-stop-btn"' in dash_html
    assert 'id="pred-loading"' in dash_html
    assert 'id="an-range-presets"' in dash_html


def test_simulation_stop_step_conflict_analytics_continuity_and_multi_alert_pdf(
    master_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")
    auth = master_client.post(
        "/auth/demo-login",
        json={"email": "ops_fix_parent@example.com", "password": "secret"},
    ).json()
    headers = {"Authorization": f"Bearer {auth['access_token']}"}

    # Start -> conflict on Step +1 while actively running -> Pause -> Step +1 -> Stop -> Reset
    started = master_client.post("/api/simulation/start", headers=headers).json()
    assert started["running"] is True
    assert started["paused"] is False

    conflict = master_client.post("/api/simulation/step", json={"steps": 1}, headers=headers)
    assert conflict.status_code == 409

    paused = master_client.post("/api/simulation/pause", headers=headers).json()
    assert paused["running"] is True
    assert paused["paused"] is True

    stepped = master_client.post("/api/simulation/step", json={"steps": 1}, headers=headers)
    assert stepped.status_code == 200

    stopped = master_client.post("/api/simulation/stop", headers=headers).json()
    assert stopped["running"] is False
    assert stopped["paused"] is False

    reset = master_client.post("/api/simulation/reset", headers=headers).json()
    assert reset["running"] is False
    assert reset["cursor"] == 0
    assert reset["ticks_processed"] == 0

    # Seed multi-day readings with a gap and multiple alerts to verify honest analytics gaps & multi-alert PDF rendering
    for ts, temp in [
        ("2026-12-01T10:00:00+00:00", 36.8),
        ("2026-12-04T10:00:00+00:00", 38.6),
        ("2026-12-04T11:00:00+00:00", 39.1),
    ]:
        db.save_live_reading(
            child_id="child_1",
            timestamp=ts,
            temperature_c=temp,
            source="thermometer_manual",
            note="manual analytics gap test",
        )
    for idx, ts in enumerate(
        ["2026-12-04T10:00:00+00:00", "2026-12-04T11:00:00+00:00", "2026-12-04T12:00:00+00:00"],
        start=1,
    ):
        db.save_alert(
            child_id="child_1",
            level="Fever",
            temperature=38.5 + idx * 0.1,
            message="Fever alert test. This is not a medical diagnosis.",
            timestamp=ts,
            data_source="thermometer_manual",
        )

    # Analytics continuity fills missing calendar days (Dec 2, Dec 3) with null temps rather than skipping them
    daily_window = master_client.get(
        "/api/analytics",
        params={
            "child_id": "child_1",
            "period": "daily",
            "start_date": "2026-12-01T00:00:00Z",
            "end_date": "2026-12-04T23:59:59Z",
        },
        headers=headers,
    )
    assert daily_window.status_code == 200
    body = daily_window.json()
    assert body["missing_buckets"] == 2
    assert [t["bucket"] for t in body["trends"]] == [
        "2026-12-01",
        "2026-12-02",
        "2026-12-03",
        "2026-12-04",
    ]
    assert body["trends"][1]["avg_temp"] is None

    daily_all = master_client.get(
        "/api/analytics", params={"child_id": "child_1", "period": "daily"}, headers=headers
    )
    assert daily_all.status_code == 200
    assert daily_all.json()["missing_buckets"] >= 2

    hourly_24 = master_client.get(
        "/api/analytics",
        params={"child_id": "child_1", "period": "hourly", "range_preset": "24h"},
        headers=headers,
    )
    assert hourly_24.status_code == 200
    assert hourly_24.json()["total_readings"] >= 2
    assert hourly_24.json()["missing_buckets"] == 0
    assert len(hourly_24.json()["trends"]) >= 1

    weekly_7d = master_client.get(
        "/api/analytics",
        params={"child_id": "child_1", "period": "daily", "range_preset": "7d"},
        headers=headers,
    )
    assert weekly_7d.status_code == 200
    assert weekly_7d.json()["missing_buckets"] == 0

    # Swapped dates rejected cleanly
    assert (
        master_client.get(
            "/api/analytics",
            params={"child_id": "child_1", "start_date": "2026-12-05T00:00:00Z", "end_date": "2026-12-01T00:00:00Z"},
            headers=headers,
        ).status_code
        == 422
    )

    # PDF with 3 alerts renders cleanly (no fpdf2 FPDFException crash)
    pdf_resp = master_client.get("/api/reports/child/child_1/pdf", headers=headers)
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert pdf_resp.content.startswith(b"%PDF-")

    # Empty date range returns explicit 422 instead of empty PDF
    empty_pdf = master_client.get(
        "/api/reports/child/child_1/pdf",
        params={"start_date": "2020-01-01T00:00:00Z", "end_date": "2020-01-02T00:00:00Z"},
        headers=headers,
    )
    assert empty_pdf.status_code == 422


def test_clinical_and_parent_demo_login_plus_non_zero_horizon_predictions(master_client, monkeypatch):
    monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")
    clinic_auth = master_client.post(
        "/auth/demo-login",
        json={"email": "clinic_tester@example.com", "password": "x", "role": "clinician"},
    )
    assert clinic_auth.status_code == 200
    clinic_body = clinic_auth.json()
    assert clinic_body["user"]["role"] == "clinician"
    headers = {"Authorization": f"Bearer {clinic_body['access_token']}"}
    assert master_client.get("/api/overview", headers=headers).status_code == 200

    # Jump to fever window and step enough ticks to evaluate realistic multi-horizon risks
    master_client.post("/api/simulation/jump", json={"target": "first_fever"}, headers=headers)
    master_client.post("/api/simulation/step", json={"steps": 12}, headers=headers)
    pred = master_client.get("/api/predictions", params={"horizon_hours": 12}, headers=headers)
    assert pred.status_code == 200
    children = pred.json()["children"]
    assert len(children) == 10
    assert any((c.get("horizons", {}).get("6h", {}).get("risk_percent") or 0) > 0 for c in children)
    assert any((c.get("horizons", {}).get("12h", {}).get("risk_percent") or 0) > 0 for c in children)
    assert any((c.get("horizons", {}).get("24h", {}).get("risk_percent") or 0) > 0 for c in children)

    html = (Path(__file__).resolve().parent.parent / "app" / "dashboard.html").read_text(encoding="utf-8")
    assert 'id="report-preview-modal"' in html
    assert 'id="auth-role"' in html
    assert 'id="rt-ingest-btn"' not in html


def test_notification_settings_update_broadcasts_ws_event(master_client, monkeypatch):
    monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")
    auth = master_client.post(
        "/auth/demo-login",
        json={"email": "ws_settings_sync@example.com", "password": "secret"},
    ).json()
    headers = {"Authorization": f"Bearer {auth['access_token']}"}

    with master_client.websocket_connect(f"/ws?token={auth['access_token']}") as ws:
        ready = ws.receive_json()
        assert ready["type"] == "connection.ready"

        upd = master_client.post(
            "/api/notifications/settings",
            json={"auto_notifications_enabled": False, "cooldown_minutes": 45},
            headers=headers,
        )
        assert upd.status_code == 200
        assert upd.json()["auto_notifications_enabled"] is False
        assert upd.json()["cooldown_minutes"] == 45

        ev = ws.receive_json()
        assert ev["type"] == "notification_settings.updated"
        assert ev["payload"]["auto_notifications_enabled"] is False
        assert ev["payload"]["cooldown_minutes"] == 45


def test_db_wal_mode_indexes_and_batch_demo_linking(master_client, monkeypatch):
    monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")
    with db._connect() as conn:
        mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
        assert str(mode).lower() == "wal"
        indexes = {
            row["name"]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='index'").fetchall()
        }
    assert "idx_live_readings_child_ts_id" in indexes
    assert "idx_alerts_child_id_desc" in indexes
    assert "idx_live_alerts_child_id_desc" in indexes
    assert "idx_devices_child_id" in indexes

    auth = master_client.post(
        "/auth/demo-login",
        json={"email": "wal_demo_parent@example.com", "password": "secret", "role": "parent"},
    )
    assert auth.status_code == 200
    headers = {"Authorization": f"Bearer {auth.json()['access_token']}"}
    children = master_client.get("/api/children", headers=headers)
    assert children.status_code == 200
    assert len(children.json()) == 10
