import os
import json
from pathlib import Path
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import AsyncIterator, Literal

from fastapi import FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend import db
from backend.data_api import router as data_api_router
from backend.fcm import push_status, send_push
from backend.live import router as live_data_router


PROJECT_ROOT = Path(__file__).resolve().parent.parent
APP_DIRECTORY = PROJECT_ROOT / "app"
PORT = int(os.getenv("PORT", "8001"))
COOLDOWN_MINUTES = int(os.getenv("COOLDOWN_MINUTES", "30"))
if COOLDOWN_MINUTES < 0:
    raise ValueError("COOLDOWN_MINUTES cannot be negative.")
MAX_REQUEST_BODY_BYTES = 1_048_576
ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("ALLOWED_ORIGINS", "http://localhost:8000").split(",")
    if origin.strip()
]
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
    db.initialize_db()
    app.state.missing_data_files = missing_required_data_files()
    yield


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


app.add_middleware(
    RequestSizeLimitMiddleware,
    max_body_size=MAX_REQUEST_BODY_BYTES,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


app.include_router(data_api_router)
app.include_router(live_data_router)


class TokenRegistration(BaseModel):
    child_id: str = Field(pattern=r"^[A-Za-z0-9_]{1,30}$")
    token: str = Field(min_length=1, max_length=4096)


class AlertRequest(BaseModel):
    child_id: str = Field(pattern=r"^[A-Za-z0-9_]{1,30}$")
    level: Literal["Watch", "Fever"]
    temperature: float
    message: str = Field(min_length=1, max_length=2000)
    timestamp: str = Field(max_length=64)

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


def deliver_alert(request: AlertRequest) -> tuple[dict[str, bool | str], int]:
    message = request.message.strip()
    if DISCLAIMER.lower() not in message.lower():
        message = f"{message} {DISCLAIMER}".strip()

    alert_id = db.save_alert(
        child_id=request.child_id,
        level=request.level,
        temperature=request.temperature,
        message=message,
        timestamp=request.timestamp,
    )

    token = db.get_token(request.child_id)
    if token is None:
        return (
            {"sent": False, "reason": "No FCM token is registered for this child."},
            alert_id,
        )

    push_enabled, credential_error = push_status()
    if not push_enabled:
        reason = "Push is disabled because Firebase credentials are not configured."
        if credential_error:
            reason = f"{reason} {credential_error}"
        return ({"sent": False, "reason": reason}, alert_id)

    reservation = db.reserve_push_cooldown(
        request.child_id, request.level, COOLDOWN_MINUTES
    )
    if reservation is None:
        return (
            {
                "sent": False,
                "reason": "Cooldown active for this child and alert level.",
            },
            alert_id,
        )

    title = "Fever alert" if request.level == "Fever" else "Temperature watch"
    data = {
        "child_id": request.child_id,
        "level": request.level,
        "temperature": str(request.temperature),
        "message": message,
        "timestamp": request.timestamp,
    }
    try:
        send_push(token, title, message, data)
    except Exception as error:
        db.release_push_cooldown(request.child_id, request.level, reservation)
        return ({"sent": False, "reason": f"Firebase push failed: {error}"}, alert_id)

    return ({"sent": True, "reason": "Push notification sent."}, alert_id)


@app.get("/alerts")
def get_alerts(
    child_id: str = Query(pattern=r"^[A-Za-z0-9_]{1,30}$"),
) -> list[dict]:
    return db.list_alerts(child_id)


@app.get("/health")
def health() -> dict[str, str | int]:
    push_enabled, _ = push_status()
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
        "cooldown_minutes": COOLDOWN_MINUTES,
        "advice": advice_status,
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
    if request.url.path == "/firebase-messaging-sw.js":
        response.headers["Service-Worker-Allowed"] = "/"
        response.headers["Content-Type"] = "application/javascript"
    return response


app.mount("/", StaticFiles(directory=APP_DIRECTORY, html=True), name="frontend")
