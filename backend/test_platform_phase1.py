from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from backend import db, live, main
from backend.main import app


@pytest.fixture
def phase1_client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "phase1.db")
    monkeypatch.setattr(live, "MODEL_PATH", tmp_path / "phase1_live_models.json")
    monkeypatch.setattr(main, "COOLDOWN_MINUTES", 30)
    monkeypatch.setenv("JWT_SECRET", "phase1-test-secret-key-at-least-32-bytes")
    monkeypatch.setenv("EXPOSE_RESET_TOKEN", "1")
    db.initialize_db()
    with TestClient(app) as client:
        yield client


def _register(client: TestClient, email: str, full_name: str, child_ids=None, password="Password123!"):
    resp = client.post(
        "/auth/register",
        json={
            "email": email,
            "full_name": full_name,
            "password": password,
            "child_ids": child_ids or [],
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_parent_auth_lifecycle_and_password_reset(phase1_client):
    reg = _register(phase1_client, "parent1@example.com", "Parent One", ["child_p1"])
    assert reg["user"]["email"] == "parent1@example.com"
    assert reg["child_ids"] == ["child_p1"]

    # Duplicate email rejected
    dup = phase1_client.post(
        "/auth/register",
        json={"email": "parent1@example.com", "full_name": "Dup", "password": "Password123!"},
    )
    assert dup.status_code == 409

    # Wrong password rejected
    bad_login = phase1_client.post(
        "/auth/login", json={"email": "parent1@example.com", "password": "wrong"}
    )
    assert bad_login.status_code == 401

    # Refresh token works
    refreshed = phase1_client.post(
        "/auth/refresh", json={"refresh_token": reg["refresh_token"]}
    )
    assert refreshed.status_code == 200
    access_token = refreshed.json()["access_token"]

    me = phase1_client.get("/auth/me", headers=_auth_header(access_token))
    assert me.status_code == 200
    assert me.json()["child_ids"] == ["child_p1"]

    # Password reset flow
    reset_req = phase1_client.post(
        "/auth/password-reset/request", json={"email": "parent1@example.com"}
    )
    assert reset_req.status_code == 200
    reset_token = reset_req.json()["reset_token"]

    confirm = phase1_client.post(
        "/auth/password-reset/confirm",
        json={
            "email": "parent1@example.com",
            "reset_token": reset_token,
            "new_password": "NewPassword456!",
        },
    )
    assert confirm.status_code == 200

    old_login = phase1_client.post(
        "/auth/login", json={"email": "parent1@example.com", "password": "Password123!"}
    )
    assert old_login.status_code == 401
    new_login = phase1_client.post(
        "/auth/login", json={"email": "parent1@example.com", "password": "NewPassword456!"}
    )
    assert new_login.status_code == 200


def test_parent_child_authorization_isolation_and_pdf_report(phase1_client):
    parent_a = _register(phase1_client, "a@example.com", "Parent A", ["child_alpha"])
    parent_b = _register(phase1_client, "b@example.com", "Parent B", ["child_beta"])

    headers_a = _auth_header(parent_a["access_token"])
    headers_b = _auth_header(parent_b["access_token"])

    # Ingest reading for child_alpha
    now = datetime.now(timezone.utc).isoformat()
    post = phase1_client.post(
        "/live/readings",
        json={
            "child_id": "child_alpha",
            "temperature_c": 37.2,
            "timestamp": now,
            "source": "thermometer_manual",
        },
    )
    assert post.status_code == 201

    # Parent A can access child_alpha and its PDF report
    assert phase1_client.get("/api/children/child_alpha", headers=headers_a).status_code == 200
    pdf_resp = phase1_client.get("/api/reports/child/child_alpha/pdf", headers=headers_a)
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert pdf_resp.content.startswith(b"%PDF-")

    # Parent B is strictly forbidden from child_alpha
    assert phase1_client.get("/api/children/child_alpha", headers=headers_b).status_code == 403
    assert phase1_client.get("/api/reports/child/child_alpha/pdf", headers=headers_b).status_code == 403
    assert phase1_client.get("/api/analytics", params={"child_id": "child_alpha"}, headers=headers_b).status_code == 403

    # Parent A can invite Parent B as guardian for child_alpha
    link = phase1_client.post(
        "/api/children/child_alpha/parents",
        json={"email": "b@example.com", "relationship": "co-parent"},
        headers=headers_a,
    )
    assert link.status_code == 200
    assert phase1_client.get("/api/children/child_alpha", headers=headers_b).status_code == 200


def test_multi_parent_multi_device_fcm_and_expired_token_handling(phase1_client, monkeypatch):
    parent_a = _register(phase1_client, "mom@example.com", "Mom", ["child_shared"])
    parent_b = _register(phase1_client, "dad@example.com", "Dad", ["child_shared"])
    headers_a = _auth_header(parent_a["access_token"])
    headers_b = _auth_header(parent_b["access_token"])

    # Mom registers Android phone + web browser; Dad registers iOS phone
    assert phase1_client.post(
        "/api/notifications/tokens",
        json={"token": "mom-android-token", "platform": "android", "device_label": "Pixel"},
        headers=headers_a,
    ).status_code == 200
    assert phase1_client.post(
        "/api/notifications/tokens",
        json={"token": "mom-web-token", "platform": "web", "device_label": "Chrome", "child_id": "child_shared"},
        headers=headers_a,
    ).status_code == 200
    assert phase1_client.post(
        "/api/notifications/tokens",
        json={"token": "dad-ios-expired", "platform": "ios", "device_label": "iPhone"},
        headers=headers_b,
    ).status_code == 200

    assert len(phase1_client.get("/api/notifications/tokens", headers=headers_a).json()) == 2

    sent_tokens = []

    def fake_send(token, title, body, data):
        if token == "dad-ios-expired":
            raise RuntimeError("Requested entity was not found (registration-token-not-registered)")
        sent_tokens.append(token)
        return f"msg-{token}"

    monkeypatch.setattr(main, "push_status", lambda: (True, None))
    monkeypatch.setattr(main, "send_push", fake_send)

    alert_resp = phase1_client.post(
        "/alert",
        json={
            "child_id": "child_shared",
            "level": "Fever",
            "temperature": 38.6,
            "message": "Fever detected.",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data_source": "test",
        },
    )
    assert alert_resp.status_code == 200
    assert alert_resp.json()["sent"] is True
    assert set(sent_tokens) == {"mom-android-token", "mom-web-token"}

    # Expired iOS token should now be deactivated
    assert phase1_client.get("/api/notifications/tokens", headers=headers_b).json() == []

    # Notification history reflects both sent and expired_token
    history = phase1_client.get("/api/notifications/history", headers=headers_a).json()
    statuses = {row["status"] for row in history}
    assert {"sent", "expired_token"}.issubset(statuses)

    # Mom can remove her web token
    del_resp = phase1_client.request(
        "DELETE",
        "/api/notifications/tokens",
        json={"token": "mom-web-token", "child_id": "child_shared"},
        headers=headers_a,
    )
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] == 1


def test_alert_acknowledge_resolve_and_device_statuses(phase1_client):
    parent = _register(phase1_client, "dev@example.com", "Dev Parent", ["child_dev"])
    headers = _auth_header(parent["access_token"])

    # Register device: initially No data received
    dev_resp = phase1_client.post(
        "/api/devices",
        json={
            "device_id": "therm_01",
            "child_id": "child_dev",
            "label": "Bedroom Thermometer",
            "device_type": "thermometer",
            "offline_timeout_seconds": 300,
            "stale_timeout_seconds": 120,
        },
        headers=headers,
    )
    assert dev_resp.status_code == 201
    assert dev_resp.json()["status"] == "No data received"
    assert dev_resp.json()["current_temperature_c"] is None

    # Post fresh reading -> Connected
    fresh_ts = datetime.now(timezone.utc).isoformat()
    post_fresh = phase1_client.post(
        "/live/readings",
        json={
            "child_id": "child_dev",
            "device_id": "therm_01",
            "temperature_c": 36.8,
            "timestamp": fresh_ts,
            "source": "device",
        },
    )
    assert post_fresh.status_code == 201
    devices = phase1_client.get("/api/devices", headers=headers).json()
    assert devices[0]["status"] == "Connected"
    assert devices[0]["current_temperature_c"] == 36.8

    # Stale reading calculation: seen recently, but last valid reading is 10 minutes old
    now = datetime.now(timezone.utc)
    stale_device = db.compute_device_status(
        {
            "device_id": "therm_01",
            "last_seen_at": now.isoformat(),
            "last_valid_timestamp": (now - timedelta(minutes=10)).isoformat(),
            "last_valid_temperature_c": 36.8,
            "offline_timeout_seconds": 300,
            "stale_timeout_seconds": 120,
        },
        now=now,
    )
    assert stale_device["status"] == "Stale data"
    assert stale_device["is_stale"] is True
    assert stale_device["current_temperature_c"] is None
    assert stale_device["last_valid_reading"]["temperature_c"] == 36.8

    # Offline calculation: seen 10 minutes ago
    offline_device = db.compute_device_status(
        {
            "device_id": "therm_01",
            "last_seen_at": (now - timedelta(minutes=10)).isoformat(),
            "last_valid_timestamp": (now - timedelta(minutes=10)).isoformat(),
            "last_valid_temperature_c": 36.8,
            "offline_timeout_seconds": 300,
            "stale_timeout_seconds": 120,
        },
        now=now,
    )
    assert offline_device["status"] == "Disconnected"
    assert offline_device["current_temperature_c"] is None

    # Create alert & test acknowledge -> resolve lifecycle
    phase1_client.post(
        "/alert",
        json={
            "child_id": "child_dev",
            "level": "Watch",
            "temperature": 37.7,
            "message": "Watch alert",
            "timestamp": now.isoformat(),
            "data_source": "test",
        },
    )
    alerts = phase1_client.get("/api/alerts", headers=headers).json()
    assert len(alerts) == 1
    alert_id = alerts[0]["id"]
    assert alerts[0]["status"] == "active"

    ack = phase1_client.post(f"/api/alerts/{alert_id}/acknowledge", headers=headers).json()
    assert ack["status"] == "acknowledged"
    assert ack["acknowledged_at"] is not None

    res = phase1_client.post(f"/api/alerts/{alert_id}/resolve", headers=headers).json()
    assert res["status"] == "resolved"
    assert res["resolved_at"] is not None


def test_data_quality_logging_and_analytics_overview(phase1_client):
    parent = _register(phase1_client, "dq@example.com", "DQ Parent", ["child_dq"])
    headers = _auth_header(parent["access_token"])

    # Invalid temperature (422) logged
    bad_temp = phase1_client.post(
        "/live/readings",
        json={
            "child_id": "child_dq",
            "temperature_c": 46.5,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "source": "device",
        },
    )
    assert bad_temp.status_code == 422

    # Sensor error logged
    err_reading = phase1_client.post(
        "/live/readings",
        json={
            "child_id": "child_dq",
            "temperature_c": 36.5,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "source": "device",
            "sensor_error": "Thermistor open circuit",
        },
    )
    assert err_reading.status_code == 422

    # Valid reading + duplicate within 1 min
    ts = datetime.now(timezone.utc).isoformat()
    assert phase1_client.post(
        "/live/readings",
        json={"child_id": "child_dq", "temperature_c": 36.6, "timestamp": ts, "source": "test"},
    ).status_code == 201
    assert phase1_client.post(
        "/live/readings",
        json={"child_id": "child_dq", "temperature_c": 36.7, "timestamp": ts, "source": "test"},
    ).status_code == 409

    dq = phase1_client.get("/api/data-quality", headers=headers).json()
    assert dq["summary"]["invalid_readings"] >= 1
    assert dq["summary"]["sensor_errors"] >= 1
    assert dq["summary"]["duplicate_readings"] >= 1

    overview = phase1_client.get("/api/overview", headers=headers).json()
    assert overview["total_children"] == 1
    assert overview["recent_readings_count"] == 1

    analytics = phase1_client.get(
        "/api/analytics", params={"child_id": "child_dq", "period": "daily"}, headers=headers
    ).json()
    assert analytics["total_readings"] == 1
    assert analytics["trends"][0]["avg_temp"] == 36.6

    widget = phase1_client.get("/api/widget/summary", headers=headers).json()
    assert widget["children"][0]["child_id"] == "child_dq"
    assert widget["children"][0]["temperature_c"] == 36.6


def test_websocket_auth_authorization_validation_and_broadcasts(phase1_client):
    parent_a = _register(phase1_client, "wsa@example.com", "WS A", ["child_wsa"])
    parent_b = _register(phase1_client, "wsb@example.com", "WS B", ["child_wsb"])

    # Unauthenticated WS connection is rejected
    with pytest.raises(Exception):
        with phase1_client.websocket_connect("/ws"):
            pass

    with (
        phase1_client.websocket_connect(f"/ws?token={parent_a['access_token']}") as ws_a,
        phase1_client.websocket_connect(f"/ws?token={parent_b['access_token']}") as ws_b,
    ):
        ready_a = ws_a.receive_json()
        ready_b = ws_b.receive_json()
        assert ready_a["type"] == "connection.ready"
        assert ready_b["type"] == "connection.ready"

        # Ping/pong + invalid message handling
        ws_a.send_json({"action": "ping"})
        assert ws_a.receive_json()["type"] == "pong"

        ws_a.send_text('{"action": "invalid_action"}')
        err_msg = ws_a.receive_json()
        assert err_msg["type"] == "error"

        # Unauthorized child subscription rejected
        ws_a.send_json({"action": "subscribe", "child_ids": ["child_wsb"]})
        sub_err = ws_a.receive_json()
        assert sub_err["type"] == "error"
        sub_ok = ws_a.receive_json()
        assert sub_ok["payload"]["child_ids"] == []

        # Reset subscription to all authorized
        ws_a.send_json({"action": "subscribe", "child_ids": []})
        assert ws_a.receive_json()["type"] == "subscription.updated"

        # Post live reading for child_wsa -> ws_a receives reading.created, ws_b does NOT
        resp = phase1_client.post(
            "/live/readings",
            json={
                "child_id": "child_wsa",
                "temperature_c": 37.0,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "source": "test",
            },
        )
        assert resp.status_code == 201
        event = ws_a.receive_json()
        assert event["type"] == "reading.created"
        assert event["child_id"] == "child_wsa"
        assert event["payload"]["reading"]["temperature_c"] == 37.0

        # Ensure ws_b still responds to ping without receiving child_wsa's event
        ws_b.send_json({"action": "ping"})
        ws_b_msg = ws_b.receive_json()
        assert ws_b_msg["type"] == "pong"


def test_websocket_role_authorization_for_parent_clinician_admin_and_invalid_tokens(phase1_client):
    import jwt as pyjwt
    from backend import security

    parent = _register(phase1_client, "ws_parent@example.com", "WS Parent", ["child_p1"])

    clinician_user = db.create_user(
        email="ws_clinician@example.com",
        full_name="WS Clinician",
        password_hash=security.hash_password("ClinicianPass123!"),
        role="clinician",
    )
    clinician_token = security.create_access_token(clinician_user)

    admin_user = db.create_user(
        email="ws_admin@example.com",
        full_name="WS Admin",
        password_hash=security.hash_password("AdminPass123!"),
        role="admin",
    )
    admin_token = security.create_access_token(admin_user)

    # Reject invalid and expired tokens cleanly
    with pytest.raises(Exception):
        with phase1_client.websocket_connect("/ws?token=invalid.jwt.token"):
            pass

    expired_token = pyjwt.encode(
        {
            "sub": str(clinician_user["id"]),
            "email": clinician_user["email"],
            "role": "clinician",
            "type": "access",
            "iat": datetime.now(timezone.utc) - timedelta(hours=2),
            "exp": datetime.now(timezone.utc) - timedelta(hours=1),
        },
        security._jwt_secret(),
        algorithm=security.JWT_ALGORITHM,
    )
    with pytest.raises(Exception):
        with phase1_client.websocket_connect(f"/ws?token={expired_token}"):
            pass

    with (
        phase1_client.websocket_connect(f"/ws?token={parent['access_token']}") as ws_parent,
        phase1_client.websocket_connect(f"/ws?token={clinician_token}") as ws_clinician,
        phase1_client.websocket_connect(f"/ws?token={admin_token}") as ws_admin,
    ):
        ready_parent = ws_parent.receive_json()
        ready_clinician = ws_clinician.receive_json()
        ready_admin = ws_admin.receive_json()
        assert ready_parent["payload"]["authorized_children"] == ["child_p1"]
        assert ready_clinician["payload"]["authorized_children"] is None
        assert ready_admin["payload"]["authorized_children"] is None

        # Parent cannot subscribe to unlinked child_unlinked; clinician & admin can
        ws_parent.send_json({"action": "subscribe", "child_ids": ["child_unlinked"]})
        assert ws_parent.receive_json()["type"] == "error"
        assert ws_parent.receive_json()["payload"]["child_ids"] == []
        ws_parent.send_json({"action": "subscribe", "child_ids": []})
        assert ws_parent.receive_json()["type"] == "subscription.updated"

        ws_clinician.send_json({"action": "subscribe", "child_ids": ["child_unlinked"]})
        assert ws_clinician.receive_json()["payload"]["child_ids"] == ["child_unlinked"]

        ws_admin.send_json({"action": "subscribe", "child_ids": ["child_unlinked"]})
        assert ws_admin.receive_json()["payload"]["child_ids"] == ["child_unlinked"]

        # Broadcast for child_unlinked reaches clinician & admin, NEVER unlinked parent
        resp = phase1_client.post(
            "/live/readings",
            json={
                "child_id": "child_unlinked",
                "temperature_c": 37.2,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "source": "test",
            },
        )
        assert resp.status_code == 201
        assert ws_clinician.receive_json()["child_id"] == "child_unlinked"
        assert ws_admin.receive_json()["child_id"] == "child_unlinked"

        ws_parent.send_json({"action": "ping"})
        assert ws_parent.receive_json()["type"] == "pong"
