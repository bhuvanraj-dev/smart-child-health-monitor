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


def test_production_jwt_validation_and_admin_localhost_proxy_bypass_blocked(
    monkeypatch, tmp_path
):
    from backend import live, security

    monkeypatch.setattr(db, "DB_PATH", tmp_path / "sec.db")
    monkeypatch.setattr(live, "MODEL_PATH", tmp_path / "sec_models.json")
    db.initialize_db()

    # Development mode allows omitted JWT_SECRET via ephemeral dev secret
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    monkeypatch.delenv("ENV", raising=False)
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.delenv("JWT_SECRET", raising=False)
    assert security.is_production_mode() is False
    security.validate_security_config()
    assert len(security._jwt_secret()) >= 32

    # Production mode blocks missing, placeholder, and short JWT_SECRET
    monkeypatch.setenv("APP_ENV", "production")
    assert security.is_production_mode() is True
    for bad_secret in ("", "replace-with-long-random-secret", "short-secret-123"):
        if bad_secret:
            monkeypatch.setenv("JWT_SECRET", bad_secret)
        else:
            monkeypatch.delenv("JWT_SECRET", raising=False)
        with pytest.raises(RuntimeError):
            security.validate_security_config()
        with pytest.raises(RuntimeError):
            security._jwt_secret()

    # Production startup fails safely when JWT_SECRET is invalid, succeeds when strong
    with pytest.raises(RuntimeError):
        with TestClient(app):
            pass

    monkeypatch.setenv("JWT_SECRET", "prod-strong-jwt-signing-key-at-least-32-chars")
    security.validate_security_config()

    # Reverse-proxy headers on 127.0.0.1 must block implicit localhost admin bypass in dev
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.delenv("ADMIN_TOKEN", raising=False)
    with TestClient(app, client=("127.0.0.1", 50002)) as local_client:
        assert local_client.delete("/live/readings", params={"child_id": "child_1"}).status_code == 200
        assert (
            local_client.delete(
                "/live/readings",
                params={"child_id": "child_1"},
                headers={"X-Forwarded-For": "203.0.113.10"},
            ).status_code
            == 403
        )
        assert (
            local_client.delete(
                "/live/readings",
                params={"child_id": "child_1"},
                headers={"Forwarded": "for=203.0.113.10"},
            ).status_code
            == 403
        )
        assert (
            local_client.delete(
                "/live/readings",
                params={"child_id": "child_1"},
                headers={"X-Real-IP": "10.0.0.5"},
            ).status_code
            == 403
        )

    # Production mode blocks ALL implicit localhost bypass even without forwarded headers
    monkeypatch.setenv("APP_ENV", "production")
    with TestClient(app, client=("127.0.0.1", 50003)) as prod_local_client:
        assert (
            prod_local_client.delete("/live/readings", params={"child_id": "child_1"}).status_code
            == 403
        )
        monkeypatch.setenv("ADMIN_TOKEN", "strong-prod-admin-token")
        assert (
            prod_local_client.delete(
                "/live/readings",
                params={"child_id": "child_1"},
                headers={"X-Admin-Token": "wrong-token"},
            ).status_code
            == 403
        )
        assert (
            prod_local_client.delete(
                "/live/readings",
                params={"child_id": "child_1"},
                headers={"X-Admin-Token": "strong-prod-admin-token"},
            ).status_code
            == 200
        )


def test_production_blocks_demo_auth_and_preserves_standard_login(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from backend import db, security
    from backend.main import app

    monkeypatch.setattr(db, "DB_PATH", tmp_path / "demo_prod.db")
    monkeypatch.setenv("JWT_SECRET", "prod-strong-jwt-signing-key-at-least-32-chars")
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")

    # Production startup must refuse to start when DEMO_AUTH_ENABLED=1
    with pytest.raises(RuntimeError):
        with TestClient(app):
            pass

    # Disable demo auth -> production starts, /auth/demo-login stays blocked even if flipped dynamically
    monkeypatch.setenv("DEMO_AUTH_ENABLED", "0")
    with TestClient(app) as client:
        assert client.get("/health").json()["demo_auth_enabled"] is False
        monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")
        assert client.get("/health").json()["demo_auth_enabled"] is False
        assert (
            client.post(
                "/auth/demo-login",
                json={"email": "demo_blocked@example.com", "password": "pw", "role": "parent"},
            ).status_code
            == 403
        )

        # Normal registered parent & clinician authentication continues working in production
        parent_reg = client.post(
            "/auth/register",
            json={
                "email": "real_parent@example.com",
                "full_name": "Real Parent",
                "password": "RealPassword123!",
                "child_ids": ["child_1"],
            },
        )
        assert parent_reg.status_code == 201
        assert (
            client.post(
                "/auth/login",
                json={"email": "real_parent@example.com", "password": "RealPassword123!"},
            ).status_code
            == 200
        )

        db.create_user(
            email="real_clinician@example.com",
            full_name="Real Clinician",
            password_hash=security.hash_password("ClinicianPass123!"),
            role="clinician",
        )
        clin_login = client.post(
            "/auth/login",
            json={"email": "real_clinician@example.com", "password": "ClinicianPass123!"},
        )
        assert clin_login.status_code == 200
        assert clin_login.json()["user"]["role"] == "clinician"

    # Development mode allows demo login when explicitly enabled
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DEMO_AUTH_ENABLED", "1")
    with TestClient(app) as dev_client:
        dev_res = dev_client.post(
            "/auth/demo-login",
            json={"email": "dev_demo@example.com", "password": "dev", "role": "parent"},
        )
        assert dev_res.status_code == 200
        assert dev_res.json()["demo_mode"] is True


def test_auth_and_demo_notification_rate_limiting(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from backend import db, fcm, security
    from backend.main import app

    monkeypatch.setattr(db, "DB_PATH", tmp_path / "ratelimit.db")
    monkeypatch.setenv("JWT_SECRET", "rate-limit-test-secret-key-at-least-32-chars")
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("EXPOSE_RESET_TOKEN", "1")
    monkeypatch.setenv("RATE_LIMIT_LOGIN_MAX", "2")
    monkeypatch.setenv("RATE_LIMIT_LOGIN_WINDOW_SECONDS", "60")
    monkeypatch.setenv("RATE_LIMIT_REFRESH_MAX", "4")
    monkeypatch.setenv("RATE_LIMIT_REFRESH_WINDOW_SECONDS", "60")
    monkeypatch.setenv("RATE_LIMIT_RESET_REQUEST_MAX", "2")
    monkeypatch.setenv("RATE_LIMIT_RESET_REQUEST_WINDOW_SECONDS", "60")
    monkeypatch.setenv("RATE_LIMIT_RESET_CONFIRM_MAX", "2")
    monkeypatch.setenv("RATE_LIMIT_RESET_CONFIRM_WINDOW_SECONDS", "60")
    monkeypatch.setenv("RATE_LIMIT_DEMO_NOTIF_MAX", "2")
    monkeypatch.setenv("RATE_LIMIT_DEMO_NOTIF_WINDOW_SECONDS", "60")

    monkeypatch.setattr(fcm, "push_status", lambda: (True, None))
    sent_calls: list[dict] = []

    def fake_send_push(token: str, title: str, body: str, data: dict) -> str:
        sent_calls.append({"token": token, "title": title, "body": body, "data": data})
        return "projects/test/messages/rl-1"

    monkeypatch.setattr(fcm, "send_push", fake_send_push)

    with TestClient(app) as client:
        user_a = client.post(
            "/auth/register",
            json={
                "email": "rl_user_a@example.com",
                "full_name": "Rate User A",
                "password": "Password123!",
                "child_ids": ["child_1"],
            },
        ).json()
        user_b = client.post(
            "/auth/register",
            json={
                "email": "rl_user_b@example.com",
                "full_name": "Rate User B",
                "password": "Password123!",
                "child_ids": ["child_2"],
            },
        ).json()

        # 1. /auth/login rate limit (2 allowed, 3rd -> 429 + Retry-After)
        for _ in range(2):
            assert (
                client.post(
                    "/auth/login",
                    json={"email": "rl_user_a@example.com", "password": "wrong-password"},
                ).status_code
                == 401
            )
        blocked_login = client.post(
            "/auth/login",
            json={"email": "rl_user_a@example.com", "password": "Password123!"},
        )
        assert blocked_login.status_code == 429
        assert int(blocked_login.headers["Retry-After"]) >= 1

        # 2. /auth/refresh allows configured burst (4) before returning 429
        for _ in range(4):
            assert (
                client.post(
                    "/auth/refresh",
                    json={"refresh_token": user_a["refresh_token"]},
                ).status_code
                == 200
            )
        blocked_refresh = client.post(
            "/auth/refresh",
            json={"refresh_token": user_a["refresh_token"]},
        )
        assert blocked_refresh.status_code == 429
        assert int(blocked_refresh.headers["Retry-After"]) >= 1

        # 3. /auth/password-reset/request & /confirm limits
        reset_tokens: list[str] = []
        for _ in range(2):
            res = client.post(
                "/auth/password-reset/request",
                json={"email": "rl_user_a@example.com"},
            )
            assert res.status_code == 200
            reset_tokens.append(res.json()["reset_token"])
        blocked_reset_req = client.post(
            "/auth/password-reset/request",
            json={"email": "rl_user_a@example.com"},
        )
        assert blocked_reset_req.status_code == 429
        assert int(blocked_reset_req.headers["Retry-After"]) >= 1

        for _ in range(2):
            assert (
                client.post(
                    "/auth/password-reset/confirm",
                    json={
                        "email": "rl_user_a@example.com",
                        "reset_token": "wrong-token-value",
                        "new_password": "NewPassword123!",
                    },
                ).status_code
                == 400
            )
        blocked_reset_confirm = client.post(
            "/auth/password-reset/confirm",
            json={
                "email": "rl_user_a@example.com",
                "reset_token": reset_tokens[-1],
                "new_password": "NewPassword123!",
            },
        )
        assert blocked_reset_confirm.status_code == 429
        assert int(blocked_reset_confirm.headers["Retry-After"]) >= 1

        # 4. /api/notifications/demo has separate per-user limit and mocks FCM
        headers_a = {"Authorization": f"Bearer {user_a['access_token']}"}
        headers_b = {"Authorization": f"Bearer {user_b['access_token']}"}
        client.post(
            "/api/notifications/tokens",
            json={"token": "mock-fcm-token-user-a-0001", "platform": "android"},
            headers=headers_a,
        )
        client.post(
            "/api/notifications/tokens",
            json={"token": "mock-fcm-token-user-b-0002", "platform": "android"},
            headers=headers_b,
        )

        for _ in range(2):
            ok_a = client.post("/api/notifications/demo", json={}, headers=headers_a)
            assert ok_a.status_code == 200
            assert ok_a.json()["sent"] is True
        blocked_a = client.post("/api/notifications/demo", json={}, headers=headers_a)
        assert blocked_a.status_code == 429
        assert int(blocked_a.headers["Retry-After"]) >= 1
        assert len(sent_calls) == 2

        # User B is isolated in its own per-user bucket and is NOT blocked by User A
        ok_b = client.post("/api/notifications/demo", json={}, headers=headers_b)
        assert ok_b.status_code == 200
        assert ok_b.json()["sent"] is True
        assert len(sent_calls) == 3

        # Rate-limit keys never store raw secrets, tokens, emails, or raw client IPs
        bucket_keys = " ".join(security.rate_limiter._buckets.keys())
        for sensitive in (
            "rl_user_a@example.com",
            "Password123!",
            "wrong-password",
            "wrong-token-value",
            user_a["refresh_token"],
            user_a["access_token"],
            "testclient",
        ):
            assert sensitive not in bucket_keys


def test_production_cors_https_and_reset_token_exposure_protection(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from backend import db
    from backend.main import app

    monkeypatch.setattr(db, "DB_PATH", tmp_path / "deploy_prod.db")
    monkeypatch.setenv("JWT_SECRET", "deploy-prod-jwt-signing-key-at-least-32-chars")
    monkeypatch.setenv("APP_ENV", "production")

    # EXPOSE_RESET_TOKEN=1 must block production startup
    monkeypatch.setenv("EXPOSE_RESET_TOKEN", "1")
    with pytest.raises(RuntimeError):
        with TestClient(app):
            pass
    monkeypatch.setenv("EXPOSE_RESET_TOKEN", "0")

    # Unsafe ALLOWED_ORIGINS values must block production startup
    for bad_origin in ("*", "http://example.com", "https://localhost:8001", "http://127.0.0.1:8000"):
        monkeypatch.setenv("ALLOWED_ORIGINS", bad_origin)
        with pytest.raises(RuntimeError):
            with TestClient(app):
                pass

    # Valid explicit HTTPS origin works, rejects localhost CORS, sets HSTS, and blocks proxied http
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://monitor.example.com")
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "1")
    with TestClient(app) as prod_client:
        allowed = prod_client.get(
            "/health",
            headers={"Origin": "https://monitor.example.com", "X-Forwarded-Proto": "https"},
        )
        assert allowed.status_code == 200
        assert allowed.headers.get("access-control-allow-origin") == "https://monitor.example.com"
        assert "strict-transport-security" in {k.lower(): v for k, v in allowed.headers.items()}
        assert allowed.headers.get("x-content-type-options") == "nosniff"

        disallowed = prod_client.get(
            "/health",
            headers={"Origin": "http://localhost:8000", "X-Forwarded-Proto": "https"},
        )
        assert disallowed.status_code == 200
        assert "access-control-allow-origin" not in {
            k.lower(): v for k, v in disallowed.headers.items()
        }

        plain_http = prod_client.get(
            "/api/overview",
            headers={"X-Forwarded-Proto": "http"},
        )
        assert plain_http.status_code == 403

        # Even if EXPOSE_RESET_TOKEN flips at runtime, production never exposes reset tokens
        monkeypatch.setenv("EXPOSE_RESET_TOKEN", "1")
        prod_client.post(
            "/auth/register",
            json={
                "email": "reset_prod@example.com",
                "full_name": "Reset Prod",
                "password": "Password123!",
                "child_ids": ["child_1"],
            },
        )
        reset_res = prod_client.post(
            "/auth/password-reset/request",
            json={"email": "reset_prod@example.com"},
            headers={"X-Forwarded-Proto": "https"},
        )
        assert reset_res.status_code == 200
        assert "reset_token" not in reset_res.json()

    # Development origins remain available in development mode
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "0")
    with TestClient(app) as dev_client:
        dev_res = dev_client.get("/health", headers={"Origin": "http://localhost:8001"})
        assert dev_res.status_code == 200
        assert dev_res.headers.get("access-control-allow-origin") == "http://localhost:8001"
