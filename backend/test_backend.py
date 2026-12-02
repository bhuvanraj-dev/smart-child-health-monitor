from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from backend import db
from backend.main import app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "alerts.db")
    db.initialize_db()
    with TestClient(app) as test_client:
        yield test_client


def alert_payload(**overrides):
    payload = {
        "child_id": "child_1",
        "level": "Fever",
        "temperature": 38.2,
        "message": "Temperature is elevated.",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    payload.update(overrides)
    return payload


def test_health_and_token_registration(client):
    health = client.get("/health").json()
    assert health["status"] == "ok"
    assert health["push"] in {"enabled", "disabled"}
    assert health["data"] == "ok"
    assert isinstance(health["cooldown_minutes"], int)
    assert health["advice"] in {"template", "llm"}
    preflight = client.options(
        "/register-token",
        headers={
            "Origin": "http://localhost:8000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert preflight.headers["access-control-allow-origin"] == "http://localhost:8000"

    response = client.post(
        "/register-token", json={"child_id": "child_1", "token": "first-token"}
    )
    assert response.status_code == 200
    assert response.json()["registered"] is True
    client.post(
        "/register-token", json={"child_id": "child_1", "token": "updated-token"}
    )
    assert db.get_token("child_1") == "updated-token"


def test_frontend_is_served_and_service_worker_has_root_scope(client):
    root = client.get("/")
    dashboard = client.get("/dashboard.html")
    worker = client.get("/firebase-messaging-sw.js")

    assert root.status_code == 200
    assert b"FCM test" in root.content
    assert dashboard.status_code == 200
    assert b"Live monitor" in dashboard.content
    assert worker.status_code == 200
    assert worker.headers["content-type"].startswith("application/javascript")
    assert worker.headers["service-worker-allowed"] == "/"


def test_alert_reports_missing_firebase_credentials(client, monkeypatch):
    from backend import main

    monkeypatch.delenv("FIREBASE_CREDENTIALS_JSON", raising=False)
    monkeypatch.delenv("GOOGLE_APPLICATION_CREDENTIALS", raising=False)
    monkeypatch.setattr(main, "COOLDOWN_MINUTES", 0)
    assert client.get("/health").json()["push"] == "disabled"
    client.post(
        "/register-token", json={"child_id": "child_1", "token": "test-token"}
    )

    response = client.post("/alert", json=alert_payload())

    assert response.status_code == 200
    assert response.json()["sent"] is False
    assert "Push is disabled" in response.json()["reason"]


def test_destructive_endpoint_requires_admin_or_localhost(
    client, monkeypatch, tmp_path
):
    from backend import live

    monkeypatch.setattr(live, "MODEL_PATH", tmp_path / "live_models.json")
    monkeypatch.delenv("ADMIN_TOKEN", raising=False)
    assert client.delete("/live/readings", params={"child_id": "child_1"}).status_code == 403

    with TestClient(app, client=("127.0.0.1", 50001)) as local_client:
        assert local_client.delete(
            "/live/readings", params={"child_id": "child_1"}
        ).status_code == 200

    monkeypatch.setenv("ADMIN_TOKEN", "test-admin-token")
    assert client.delete(
        "/live/readings", params={"child_id": "child_1"}
    ).status_code == 403
    authorized = client.delete(
        "/live/readings",
        params={"child_id": "child_1"},
        headers={"X-Admin-Token": "test-admin-token"},
    )
    assert authorized.status_code == 200


def test_request_body_limit_and_child_id_validation(client):
    too_large = client.post(
        "/alert",
        content=b"x" * (1024 * 1024 + 1),
        headers={"Content-Type": "application/json"},
    )
    invalid_child = client.post(
        "/alert", json=alert_payload(child_id="child-name")
    )

    assert too_large.status_code == 413
    assert invalid_child.status_code == 422


def test_missing_required_runtime_data_is_reported_as_503(
    client, monkeypatch, tmp_path
):
    from backend import main

    monkeypatch.setattr(main, "REQUIRED_DATA_FILES", (tmp_path / "missing.csv",))

    health = client.get("/health")
    data_response = client.get("/children")

    assert health.json()["data"] == "missing"
    assert data_response.status_code == 503
    assert "missing.csv" in data_response.json()["detail"]


def test_alert_sends_push_and_adds_neutral_disclaimer(client, monkeypatch):
    from backend import main

    sent = []
    monkeypatch.setattr(main, "push_status", lambda: (True, None))
    monkeypatch.setattr(main, "send_push", lambda *args: sent.append(args))
    client.post(
        "/register-token", json={"child_id": "child_1", "token": "test-token"}
    )

    response = client.post("/alert", json=alert_payload())

    assert response.json() == {"sent": True, "reason": "Push notification sent."}
    assert len(sent) == 1
    assert sent[0][0:2] == ("test-token", "Fever alert")
    assert sent[0][2].endswith(
        "This is not a medical diagnosis. Consult a doctor if symptoms continue."
    )


def test_alert_cooldown_is_per_child_and_level(client, monkeypatch):
    from backend import main

    sent = []
    monkeypatch.setattr(main, "push_status", lambda: (True, None))
    monkeypatch.setattr(main, "send_push", lambda *args: sent.append(args))
    client.post(
        "/register-token", json={"child_id": "child_1", "token": "test-token"}
    )
    now = datetime.now(timezone.utc)

    first = client.post("/alert", json=alert_payload(timestamp=now.isoformat()))
    repeated = client.post(
        "/alert",
        json=alert_payload(timestamp=(now + timedelta(minutes=1)).isoformat()),
    )
    different_level = client.post(
        "/alert",
        json=alert_payload(
            level="Watch", timestamp=(now + timedelta(minutes=1)).isoformat()
        ),
    )

    assert first.json()["sent"] is True
    assert repeated.json()["sent"] is False
    assert "Cooldown" in repeated.json()["reason"]
    assert different_level.json()["sent"] is True
    assert len(sent) == 2


def test_missing_token_and_firebase_failure_are_reported(client, monkeypatch):
    missing = client.post("/alert", json=alert_payload())
    assert missing.json() == {
        "sent": False,
        "reason": "No FCM token is registered for this child.",
    }

    from backend import main

    monkeypatch.setattr(main, "push_status", lambda: (True, None))
    monkeypatch.setattr(
        main, "send_push", lambda *args: (_ for _ in ()).throw(RuntimeError("bad credentials"))
    )
    client.post(
        "/register-token", json={"child_id": "child_2", "token": "test-token"}
    )
    failed = client.post(
        "/alert", json=alert_payload(child_id="child_2")
    )
    assert failed.json() == {
        "sent": False,
        "reason": "Firebase push failed: bad credentials",
    }

    monkeypatch.setattr(main, "send_push", lambda *args: "message-id")
    retry = client.post(
        "/alert",
        json=alert_payload(child_id="child_2", timestamp=(
            datetime.now(timezone.utc) + timedelta(seconds=1)
        ).isoformat()),
    )
    assert retry.json()["sent"] is True


def test_alert_history_is_newest_first(client):
    older = datetime.now(timezone.utc) - timedelta(minutes=2)
    newer = datetime.now(timezone.utc)
    client.post("/alert", json=alert_payload(timestamp=older.isoformat()))
    client.post(
        "/alert",
        json=alert_payload(level="Watch", timestamp=newer.isoformat()),
    )

    response = client.get("/alerts", params={"child_id": "child_1"})

    assert response.status_code == 200
    assert [alert["level"] for alert in response.json()] == ["Watch", "Fever"]
