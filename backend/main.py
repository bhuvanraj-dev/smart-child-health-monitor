import asyncio
import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import AsyncIterator, Literal

from fastapi import FastAPI, Query, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend import db
from backend.assistant import router as assistant_router
from backend.auth_api import is_demo_auth_enabled
from backend.auth_api import router as auth_router
from backend.data_api import router as data_api_router
from backend.fcm import push_status, send_push, send_push_to_tokens
from backend.live import router as live_data_router
from backend.platform_api import router as platform_router
from backend.prediction import router as prediction_router
from backend.reports import router as reports_router
from backend.security import (
    get_allowed_origins,
    is_production_mode,
    rate_limiter,
    trust_proxy_headers,
    validate_security_config,
)
from backend.simulation_engine import engine as sim_engine
from backend.simulation_engine import router as simulation_router
from backend.ws import manager as ws_manager
from backend.ws import router as ws_router


PROJECT_ROOT = Path(__file__).resolve().parent.parent
APP_DIRECTORY = PROJECT_ROOT / "app"
PORT = int(os.getenv("PORT", "8001"))
COOLDOWN_MINUTES = int(os.getenv("COOLDOWN_MINUTES", "30"))
if COOLDOWN_MINUTES < 0:
    raise ValueError("COOLDOWN_MINUTES cannot be negative.")
MAX_REQUEST_BODY_BYTES = 1_048_576
ALLOWED_ORIGINS = get_allowed_origins()
REQUIRED_DATA_FILES = (
    PROJECT_ROOT / "data" / "children.csv",
    PROJECT_ROOT / "data" / "detections.csv",
    PROJECT_ROOT / "data" / "results.csv",
    PROJECT_ROOT / "data" / "results_per_child.csv",
    PROJECT_ROOT / "baseline" / "models.json",
)
DATA_API_PATHS = {
    "/children",
    "/readings",
    "/summary",
    "/demo-presets",
    "/advice",
    "/message",
}
DISCLAIMER = "This is not a medical diagnosis. Consult a doctor if symptoms continue."


def missing_required_data_files() -> list[str]:
    missing = []
    for path in REQUIRED_DATA_FILES:
        if path.is_file():
            continue
        try:
            missing.append(path.relative_to(PROJECT_ROOT).as_posix())
        except ValueError:
            missing.append(str(path))
    return missing


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    validate_security_config()
    rate_limiter.reset()
    ws_manager.reset()
    db.initialize_db()
    app.state.missing_data_files = missing_required_data_files()
    auto_sim = os.getenv(
        "SIMULATION_AUTO_START",
        "0" if os.getenv("PYTEST_CURRENT_TEST") else "1",
    )
    if auto_sim.strip().lower() in {"1", "true", "yes"} and not app.state.missing_data_files:
        sim_engine.start_background()
    warmup_task: "asyncio.Task | None" = None
    if not os.getenv("PYTEST_CURRENT_TEST") and not app.state.missing_data_files:
        from backend import prediction as pred_module

        warmup_task = asyncio.create_task(
            asyncio.to_thread(pred_module._load_and_train_cohort_models)
        )
    yield
    if warmup_task is not None and not warmup_task.done():
        warmup_task.cancel()
    await sim_engine.stop_background()


app = FastAPI(title="Smart Child Health Monitor Alerts", lifespan=lifespan)


class RequestSizeLimitMiddleware:
    def __init__(self, app: ASGIApp, max_body_size: int) -> None:
        self.app = app
        self.max_body_size = max_body_size

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers", []))
        content_length = headers.get(b"content-length")
        if content_length:
            try:
                if int(content_length) > self.max_body_size:
                    await self._reject(send)
                    return
            except ValueError:
                pass

        messages: list[Message] = []
        body_size = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            if message["type"] == "http.request":
                body_size += len(message.get("body", b""))
                if body_size > self.max_body_size:
                    await self._reject(send)
                    return
                messages.append(message)
                if not message.get("more_body", False):
                    break

        async def replay_receive() -> Message:
            if messages:
                return messages.pop(0)
            return await receive()

        await self.app(scope, replay_receive, send)

    async def _reject(self, send: Send) -> None:
        body = json.dumps(
            {"detail": f"Request body exceeds the {self.max_body_size}-byte limit."}
        ).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode("ascii")),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})


class EnvironmentAwareCORSMiddleware(CORSMiddleware):
    """Evaluate CORS origins per environment so production never falls back to localhost."""

    def is_allowed_origin(self, origin: str) -> bool:
        return origin.strip().rstrip("/") in get_allowed_origins()


app.add_middleware(
    RequestSizeLimitMiddleware,
    max_body_size=MAX_REQUEST_BODY_BYTES,
)
app.add_middleware(
    EnvironmentAwareCORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    if request.url.path == "/live/readings":
        body = exc.body if isinstance(exc.body, dict) else {}
        temp_val = body.get("temperature_c")
        try:
            temp_float = float(temp_val) if temp_val is not None else None
        except (TypeError, ValueError):
            temp_float = None
        db.log_data_quality_event(
            child_id=str(body["child_id"]) if body.get("child_id") else None,
            device_id=str(body["device_id"]) if body.get("device_id") else None,
            source=str(body["source"]) if body.get("source") else None,
            event_type="invalid_reading",
            temperature_c=temp_float,
            reading_timestamp=str(body["timestamp"]) if body.get("timestamp") else None,
            detail="; ".join(
                f"{'.'.join(str(part) for part in err.get('loc', []))}: {err.get('msg', 'invalid')}"
                for err in exc.errors()
            ),
        )
    return await request_validation_exception_handler(request, exc)


app.include_router(auth_router)
app.include_router(data_api_router)
app.include_router(live_data_router)
app.include_router(platform_router)
app.include_router(simulation_router)
app.include_router(prediction_router)
app.include_router(assistant_router)
app.include_router(reports_router)
app.include_router(ws_router)


class TokenRegistration(BaseModel):
    child_id: str = Field(pattern=r"^[A-Za-z0-9_]{1,30}$")
    token: str = Field(min_length=1, max_length=4096)


class AlertRequest(BaseModel):
    child_id: str = Field(pattern=r"^[A-Za-z0-9_]{1,30}$")
    level: Literal["Watch", "Fever"]
    temperature: float
    message: str = Field(min_length=1, max_length=2000)
    timestamp: str = Field(max_length=64)
    data_source: str = Field(default="simulation", max_length=40)

    @field_validator("timestamp")
    @classmethod
    def validate_timestamp(cls, value: str) -> str:
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError as error:
            raise ValueError("timestamp must be an ISO 8601 datetime") from error
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).isoformat(timespec="microseconds")


@app.post("/register-token")
def register_token(request: TokenRegistration) -> dict[str, bool | str]:
    db.save_token(request.child_id, request.token)
    return {"registered": True, "child_id": request.child_id}


@app.post("/alert")
def create_alert(request: AlertRequest) -> dict[str, bool | str]:
    result, _ = deliver_alert(request)
    return result


def create_alert_record(request: AlertRequest) -> tuple[int, str]:
    """Persist an alert independently of notification dispatch."""
    message = request.message.strip()
    if DISCLAIMER.lower() not in message.lower():
        message = f"{message} {DISCLAIMER}".strip()

    alert_id = db.save_alert(
        child_id=request.child_id,
        level=request.level,
        temperature=request.temperature,
        message=message,
        timestamp=request.timestamp,
        category=request.level.lower(),
        data_source=request.data_source,
    )
    ws_manager.emit_sync(
        event_type="alert.created",
        child_id=request.child_id,
        payload={
            "id": alert_id,
            "child_id": request.child_id,
            "level": request.level,
            "temperature": request.temperature,
            "message": message,
            "timestamp": request.timestamp,
            "status": "active",
            "data_source": request.data_source,
        },
        dedup_key=f"alert:{alert_id}",
    )
    return alert_id, message


def dispatch_alert_notifications(
    request: AlertRequest, alert_id: int, message: str
) -> dict[str, bool | str]:
    """Dispatch notifications to all authorized parent/device tokens with cooldown and logging."""
    notif_settings = db.get_notification_settings(COOLDOWN_MINUTES)
    if not notif_settings["auto_notifications_enabled"]:
        db.log_notification(
            alert_id=alert_id,
            user_id=None,
            child_id=request.child_id,
            token_id=None,
            platform=None,
            status="auto_disabled",
            detail="Automatic push notifications are paused by notification settings.",
        )
        return {"sent": False, "reason": "Automatic push notifications are paused."}

    tokens = db.get_target_fcm_tokens_for_child(request.child_id)
    if not tokens:
        db.log_notification(
            alert_id=alert_id,
            user_id=None,
            child_id=request.child_id,
            token_id=None,
            platform=None,
            status="no_tokens",
            detail="No FCM token is registered for this child.",
        )
        return {"sent": False, "reason": "No FCM token is registered for this child."}

    push_enabled, credential_error = push_status()
    if not push_enabled:
        reason = "Push is disabled because Firebase credentials are not configured."
        if credential_error:
            reason = f"{reason} {credential_error}"
        db.log_notification(
            alert_id=alert_id,
            user_id=None,
            child_id=request.child_id,
            token_id=None,
            platform=None,
            status="push_disabled",
            detail=reason,
        )
        return {"sent": False, "reason": reason}

    reservation = db.reserve_push_cooldown(
        request.child_id, request.level, int(notif_settings["cooldown_minutes"])
    )
    if reservation is None:
        db.log_notification(
            alert_id=alert_id,
            user_id=None,
            child_id=request.child_id,
            token_id=None,
            platform=None,
            status="cooldown_suppressed",
            detail="Cooldown active for this child and alert level.",
        )
        return {
            "sent": False,
            "reason": "Cooldown active for this child and alert level.",
        }

    title = "Fever alert" if request.level == "Fever" else "Temperature watch"
    data = {
        "alert_id": str(alert_id),
        "child_id": request.child_id,
        "level": request.level,
        "temperature": str(request.temperature),
        "message": message,
        "timestamp": request.timestamp,
    }
    outcomes = send_push_to_tokens(
        tokens=tokens,
        title=title,
        body=message,
        data=data,
        sender=send_push,
    )

    sent_count = 0
    first_error: str | None = None
    for outcome in outcomes:
        if outcome["sent"]:
            sent_count += 1
            db.touch_fcm_token(outcome["token_id"])
            db.log_notification(
                alert_id=alert_id,
                user_id=outcome["user_id"],
                child_id=request.child_id,
                token_id=outcome["token_id"],
                platform=outcome["platform"],
                status="sent",
                provider_message_id=outcome["message_id"],
                detail="Push notification sent.",
            )
        else:
            if first_error is None:
                first_error = outcome["error"] or "Unknown error"
            if outcome["expired"]:
                db.deactivate_fcm_token(outcome["token"])
            db.log_notification(
                alert_id=alert_id,
                user_id=outcome["user_id"],
                child_id=request.child_id,
                token_id=outcome["token_id"],
                platform=outcome["platform"],
                status="expired_token" if outcome["expired"] else "failed",
                detail=outcome["error"],
            )

    if sent_count == 0:
        db.release_push_cooldown(request.child_id, request.level, reservation)
        return {"sent": False, "reason": f"Firebase push failed: {first_error}"}

    return {"sent": True, "reason": "Push notification sent."}


def deliver_alert(request: AlertRequest) -> tuple[dict[str, bool | str], int]:
    alert_id, message = create_alert_record(request)
    result = dispatch_alert_notifications(request, alert_id, message)
    return result, alert_id


@app.get("/alerts")
def get_alerts(
    child_id: str = Query(pattern=r"^[A-Za-z0-9_]{1,30}$"),
) -> list[dict]:
    return db.list_alerts(child_id)


@app.get("/health")
def health() -> dict[str, str | int | bool]:
    push_enabled, _ = push_status()
    notif_settings = db.get_notification_settings(COOLDOWN_MINUTES)
    advice_mode = os.getenv("ADVICE_MODE", "template").strip().lower()
    advice_status = (
        "llm"
        if advice_mode == "llm" and os.getenv("ANTHROPIC_API_KEY", "").strip()
        else "template"
    )
    return {
        "status": "ok",
        "push": "enabled" if push_enabled else "disabled",
        "data": "missing" if missing_required_data_files() else "ok",
        "cooldown_minutes": int(notif_settings["cooldown_minutes"]),
        "auto_notifications_enabled": bool(notif_settings["auto_notifications_enabled"]),
        "advice": advice_status,
        "ws_connections": ws_manager.active_connection_count(),
        "demo_auth_enabled": is_demo_auth_enabled(),
        "simulation_running": sim_engine.running and not sim_engine.paused,
    }


@app.get("/firebase-messaging-sw.js")
def firebase_messaging_service_worker() -> FileResponse:
    return FileResponse(
        APP_DIRECTORY / "firebase-messaging-sw.js",
        media_type="application/javascript",
        headers={"Service-Worker-Allowed": "/"},
    )


@app.middleware("http")
async def deployment_guards(request: Request, call_next):
    if is_production_mode() and trust_proxy_headers() and request.url.path != "/health":
        forwarded_proto = request.headers.get("x-forwarded-proto", "").strip().lower()
        if forwarded_proto == "http":
            return JSONResponse(
                status_code=403,
                content={"detail": "HTTPS is required in production."},
            )
    if request.url.path in DATA_API_PATHS:
        missing = missing_required_data_files()
        if missing:
            return JSONResponse(
                status_code=503,
                content={
                    "detail": (
                        "Required runtime data is missing: "
                        + ", ".join(missing)
                        + ". Run `python scripts/build_data.py`."
                    )
                },
            )
    response = await call_next(request)
    if is_production_mode():
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
    if request.url.path == "/firebase-messaging-sw.js":
        response.headers["Service-Worker-Allowed"] = "/"
        response.headers["Content-Type"] = "application/javascript"
    return response


app.mount("/", StaticFiles(directory=APP_DIRECTORY, html=True), name="frontend")
