from __future__ import annotations

import hashlib
import ipaddress
import math
import os
import secrets
import threading
import time
from collections import deque
from datetime import datetime, timedelta, timezone
from typing import Any, Callable
from urllib.parse import urlsplit

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from backend import db


PBKDF2_ITERATIONS = 200_000
ACCESS_TOKEN_MINUTES = int(os.getenv("JWT_ACCESS_MINUTES", "60"))
REFRESH_TOKEN_DAYS = int(os.getenv("JWT_REFRESH_DAYS", "14"))
JWT_ALGORITHM = "HS256"
MIN_PRODUCTION_JWT_SECRET_LEN = 32
COHORT_ACCESS_ROLES = frozenset({"admin", "clinician"})
DEFAULT_DEV_CORS_ORIGINS = (
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "http://localhost:8001",
    "http://127.0.0.1:8001",
)
_LOCALHOST_HOSTNAMES = frozenset({"localhost", "127.0.0.1", "::1", "0.0.0.0", ""})
_WEAK_JWT_SECRETS = frozenset(
    {
        "replace-with-long-random-secret",
        "changeme",
        "secret",
        "dev-secret",
        "default",
        "jwt_secret",
    }
)
_FORWARDED_HEADER_NAMES = (
    "x-forwarded-for",
    "forwarded",
    "x-real-ip",
    "x-forwarded-host",
    "cf-connecting-ip",
)
_EPHEMERAL_DEV_SECRET = secrets.token_urlsafe(48)

_bearer_scheme = HTTPBearer(auto_error=False)


def is_production_mode() -> bool:
    for var_name in ("APP_ENV", "ENVIRONMENT", "ENV"):
        val = os.getenv(var_name, "").strip().lower()
        if val in {"production", "prod"}:
            return True
    return os.getenv("RENDER", "").strip().lower() in {"1", "true", "yes"}


def _demo_auth_env_enabled() -> bool:
    return os.getenv("DEMO_AUTH_ENABLED", "0").strip().lower() in {"1", "true", "yes"}


def get_demo_auth_allowed_email() -> str:
    email = os.getenv("DEMO_AUTH_ALLOWED_EMAIL", "").strip().lower()
    if "@" not in email or "." not in email.split("@", 1)[-1] or any(ch.isspace() for ch in email):
        return ""
    return email


def is_demo_auth_enabled() -> bool:
    if not _demo_auth_env_enabled():
        return False
    if is_production_mode():
        return bool(get_demo_auth_allowed_email())
    return True


def _validate_jwt_secret() -> str:
    secret = os.getenv("JWT_SECRET", "").strip()
    if (
        not secret
        or secret.lower() in _WEAK_JWT_SECRETS
        or len(secret) < MIN_PRODUCTION_JWT_SECRET_LEN
    ):
        raise RuntimeError(
            "Production startup blocked: JWT_SECRET must be explicitly configured "
            f"with at least {MIN_PRODUCTION_JWT_SECRET_LEN} non-placeholder characters."
        )
    return secret


def _expose_reset_token_env_enabled() -> bool:
    return os.getenv("EXPOSE_RESET_TOKEN", "0").strip().lower() in {"1", "true", "yes"}


def is_reset_token_exposure_enabled() -> bool:
    if is_production_mode():
        return False
    return _expose_reset_token_env_enabled()


def trust_proxy_headers() -> bool:
    explicit = os.getenv("TRUST_PROXY_HEADERS", "").strip().lower()
    if explicit in {"1", "true", "yes"}:
        return True
    if explicit in {"0", "false", "no"}:
        return False
    return os.getenv("RENDER", "").strip().lower() in {"1", "true", "yes"}


def _validate_production_origin(origin: str) -> str:
    cleaned = origin.strip().rstrip("/")
    if cleaned == "*":
        raise RuntimeError(
            "Production startup blocked: ALLOWED_ORIGINS cannot contain wildcard '*'."
        )
    parsed = urlsplit(cleaned)
    hostname = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not parsed.netloc or hostname in _LOCALHOST_HOSTNAMES:
        raise RuntimeError(
            "Production startup blocked: ALLOWED_ORIGINS must contain only explicit https:// non-localhost origins."
        )
    return cleaned


def get_allowed_origins() -> list[str]:
    raw = os.getenv("ALLOWED_ORIGINS", "")
    configured = [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]
    if not is_production_mode():
        return configured or list(DEFAULT_DEV_CORS_ORIGINS)

    if configured:
        valid: list[str] = []
        for origin in configured:
            valid.append(_validate_production_origin(origin))
        return valid

    render_url = os.getenv("RENDER_EXTERNAL_URL", "").strip().rstrip("/")
    if render_url:
        try:
            return [_validate_production_origin(render_url)]
        except RuntimeError:
            return []
    return []


def validate_security_config() -> None:
    if not is_production_mode():
        return
    if _demo_auth_env_enabled() and not get_demo_auth_allowed_email():
        raise RuntimeError(
            "Production startup blocked: DEMO_AUTH_ENABLED requires "
            "DEMO_AUTH_ALLOWED_EMAIL to contain one valid email address."
        )
    if _expose_reset_token_env_enabled():
        raise RuntimeError(
            "Production startup blocked: EXPOSE_RESET_TOKEN cannot be enabled in production."
        )
    _validate_jwt_secret()
    if os.getenv("ALLOWED_ORIGINS", "").strip():
        get_allowed_origins()


def _jwt_secret() -> str:
    configured = os.getenv("JWT_SECRET", "").strip()
    if is_production_mode():
        return _validate_jwt_secret()
    # Development/test-only ephemeral fallback when JWT_SECRET is omitted locally.
    return configured or _EPHEMERAL_DEV_SECRET


def _has_forwarded_headers(request: Request) -> bool:
    return any(bool(request.headers.get(name, "").strip()) for name in _FORWARDED_HEADER_NAMES)


def _is_localhost(request: Request) -> bool:
    if request.client is None or _has_forwarded_headers(request):
        return False
    host = request.client.host
    if host.lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def require_admin(request: Request) -> None:
    admin_token = os.getenv("ADMIN_TOKEN", "").strip()
    if admin_token:
        provided_token = request.headers.get("X-Admin-Token", "")
        if secrets.compare_digest(provided_token, admin_token):
            return
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="A valid X-Admin-Token is required.",
        )
    if is_production_mode():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="ADMIN_TOKEN must be configured in production.",
        )
    if not _is_localhost(request):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This endpoint is available only from direct localhost until ADMIN_TOKEN is configured.",
        )


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        PBKDF2_ITERATIONS,
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        scheme, iterations_str, salt_hex, hash_hex = encoded.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iterations_str)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
    except (ValueError, TypeError):
        return False
    actual = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        iterations,
    )
    return secrets.compare_digest(actual, expected)


def create_access_token(user: dict[str, Any]) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user["id"]),
        "email": user["email"],
        "role": user["role"],
        "type": "access",
        "iat": now,
        "exp": now + timedelta(minutes=ACCESS_TOKEN_MINUTES),
    }
    return jwt.encode(payload, _jwt_secret(), algorithm=JWT_ALGORITHM)


def create_refresh_token(user: dict[str, Any]) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user["id"]),
        "type": "refresh",
        "jti": secrets.token_hex(12),
        "iat": now,
        "exp": now + timedelta(days=REFRESH_TOKEN_DAYS),
    }
    return jwt.encode(payload, _jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_token(token: str, *, expected_type: str = "access") -> dict[str, Any]:
    try:
        payload = jwt.decode(token, _jwt_secret(), algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError as error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token has expired.",
        ) from error
    except jwt.InvalidTokenError as error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
        ) from error

    if payload.get("type") != expected_type:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Expected {expected_type} token.",
        )
    return payload


def sanitize_user(user: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": int(user["id"]),
        "email": user["email"],
        "full_name": user["full_name"],
        "role": user["role"],
        "created_at": user["created_at"],
    }


def get_user_from_token(token: str) -> dict[str, Any]:
    payload = decode_token(token, expected_type="access")
    try:
        user_id = int(payload["sub"])
    except (KeyError, ValueError, TypeError) as error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token subject.",
        ) from error
    user = db.get_user_by_id(user_id)
    if user is None or not user.get("is_active", 1):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Account not found or inactive.",
        )
    return sanitize_user(user)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> dict[str, Any]:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    return get_user_from_token(credentials.credentials)


def get_optional_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> dict[str, Any] | None:
    if credentials is None or not credentials.credentials:
        return None
    return get_user_from_token(credentials.credentials)


def has_cohort_access(role: str) -> bool:
    return role in COHORT_ACCESS_ROLES


def is_authorized_for_child_identity(user_id: int, role: str, child_id: str) -> bool:
    if has_cohort_access(role):
        return True
    return db.is_parent_linked(user_id, child_id)


def require_child_access(child_id: str, user: dict[str, Any]) -> None:
    if is_authorized_for_child_identity(int(user["id"]), str(user["role"]), child_id):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=f"You are not authorized to access child '{child_id}'.",
    )


def authorized_child_ids(user: dict[str, Any]) -> list[str] | None:
    """Return list of allowed child_ids for parents, or None for admins/clinicians (all children)."""
    if has_cohort_access(str(user["role"])):
        return None
    return db.list_user_child_ids(int(user["id"]))


def _int_env(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        return default


def _rate_limiting_enabled() -> bool:
    return os.getenv("RATE_LIMIT_ENABLED", "1").strip().lower() not in {"0", "false", "no"}


def _client_ip_identifier(request: Request) -> str:
    """Resolve client IP without storing raw forwarding chains or PII in rate-limit keys."""
    raw_ip = request.client.host if request.client and request.client.host else "unknown"
    if trust_proxy_headers():
        forwarded_for = request.headers.get("x-forwarded-for", "").strip()
        if forwarded_for:
            raw_ip = forwarded_for.split(",", 1)[0].strip() or raw_ip
        elif request.headers.get("cf-connecting-ip", "").strip():
            raw_ip = request.headers.get("cf-connecting-ip", "").strip()
        elif request.headers.get("x-real-ip", "").strip():
            raw_ip = request.headers.get("x-real-ip", "").strip()
    return hashlib.sha256(raw_ip.encode("utf-8")).hexdigest()[:16]


class SlidingWindowRateLimiter:
    """In-memory per-process sliding-window rate limiter (single-worker safe)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()

    def check(self, *, key: str, max_requests: int, window_seconds: int) -> None:
        if not _rate_limiting_enabled():
            return
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._buckets.get(key)
            if bucket is None:
                bucket = deque()
                self._buckets[key] = bucket
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= max_requests:
                retry_after = max(1, math.ceil((bucket[0] + window_seconds) - now))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many requests. Please wait before trying again.",
                    headers={"Retry-After": str(retry_after)},
                )
            bucket.append(now)


rate_limiter = SlidingWindowRateLimiter()


def ip_rate_limit(
    *,
    scope: str,
    max_env_var: str,
    default_max: int,
    window_env_var: str,
    default_window_seconds: int,
) -> Callable[[Request], None]:
    def _dependency(request: Request) -> None:
        limit = _int_env(max_env_var, default_max)
        window = _int_env(window_env_var, default_window_seconds)
        ip_hash = _client_ip_identifier(request)
        rate_limiter.check(
            key=f"{scope}:ip:{ip_hash}",
            max_requests=limit,
            window_seconds=window,
        )

    return _dependency


rate_limit_login = ip_rate_limit(
    scope="auth_login",
    max_env_var="RATE_LIMIT_LOGIN_MAX",
    default_max=10,
    window_env_var="RATE_LIMIT_LOGIN_WINDOW_SECONDS",
    default_window_seconds=60,
)
rate_limit_refresh = ip_rate_limit(
    scope="auth_refresh",
    max_env_var="RATE_LIMIT_REFRESH_MAX",
    default_max=30,
    window_env_var="RATE_LIMIT_REFRESH_WINDOW_SECONDS",
    default_window_seconds=60,
)
rate_limit_password_reset_request = ip_rate_limit(
    scope="auth_reset_request",
    max_env_var="RATE_LIMIT_RESET_REQUEST_MAX",
    default_max=5,
    window_env_var="RATE_LIMIT_RESET_REQUEST_WINDOW_SECONDS",
    default_window_seconds=300,
)
rate_limit_password_reset_confirm = ip_rate_limit(
    scope="auth_reset_confirm",
    max_env_var="RATE_LIMIT_RESET_CONFIRM_MAX",
    default_max=5,
    window_env_var="RATE_LIMIT_RESET_CONFIRM_WINDOW_SECONDS",
    default_window_seconds=300,
)


def require_demo_notification_rate_limit(
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    limit = _int_env("RATE_LIMIT_DEMO_NOTIF_MAX", 5)
    window = _int_env("RATE_LIMIT_DEMO_NOTIF_WINDOW_SECONDS", 60)
    rate_limiter.check(
        key=f"demo_notif:user:{int(user['id'])}",
        max_requests=limit,
        window_seconds=window,
    )
    return user
