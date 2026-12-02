from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from dotenv import load_dotenv


load_dotenv(Path(__file__).with_name(".env"), override=False)


def push_status() -> tuple[bool, str | None]:
    credentials_json = os.getenv("FIREBASE_CREDENTIALS_JSON")
    if credentials_json:
        try:
            service_account = json.loads(credentials_json)
        except json.JSONDecodeError:
            return False, "FIREBASE_CREDENTIALS_JSON must contain valid service-account JSON."
        if not isinstance(service_account, dict):
            return False, "FIREBASE_CREDENTIALS_JSON must contain a service-account JSON object."
        return True, None

    credentials_path = os.getenv("GOOGLE_APPLICATION_CREDENTIALS")
    if credentials_path and Path(credentials_path).expanduser().is_file():
        return True, None
    if credentials_path:
        return False, "The file set by GOOGLE_APPLICATION_CREDENTIALS was not found."
    return False, None


def _is_expired_token_error(error: Exception) -> bool:
    name = type(error).__name__.lower()
    message = str(error).lower()
    return (
        "unregistered" in name
        or "registration-token-not-registered" in message
        or "requested entity was not found" in message
        or "not a valid fcm registration token" in message
    )


def send_push(token: str, title: str, body: str, data: dict) -> str:
    import firebase_admin
    from firebase_admin import credentials, messaging

    try:
        app = firebase_admin.get_app()
    except ValueError:
        credentials_json = os.getenv("FIREBASE_CREDENTIALS_JSON")
        if credentials_json:
            certificate = credentials.Certificate(json.loads(credentials_json))
        else:
            credentials_path = os.getenv("GOOGLE_APPLICATION_CREDENTIALS")
            if not credentials_path:
                raise RuntimeError("Firebase credentials are not configured.")
            credentials_file = Path(credentials_path).expanduser()
            if not credentials_file.is_file():
                raise RuntimeError("The configured Firebase credentials file was not found.")
            certificate = credentials.Certificate(str(credentials_file))
        app = firebase_admin.initialize_app(certificate)

    message = messaging.Message(
        notification=messaging.Notification(title=title, body=body),
        data={key: str(value) for key, value in data.items()},
        android=messaging.AndroidConfig(
            priority="high",
            notification=messaging.AndroidNotification(
                channel_id="fever-alerts",
                click_action="OPEN_ALERTS",
            ),
        ),
        apns=messaging.APNSConfig(
            payload=messaging.APNSPayload(
                aps=messaging.Aps(sound="default", badge=1),
            ),
        ),
        token=token,
    )
    return messaging.send(message, app=app)


def send_push_to_tokens(
    *,
    tokens: list[dict[str, Any]],
    title: str,
    body: str,
    data: dict[str, Any],
    sender=send_push,
) -> list[dict[str, Any]]:
    """Send a push notification across multiple device tokens and classify failures."""
    results: list[dict[str, Any]] = []
    for entry in tokens:
        token = str(entry["token"])
        try:
            message_id = sender(token, title, body, data)
            results.append(
                {
                    "token_id": entry.get("id"),
                    "user_id": entry.get("user_id"),
                    "platform": entry.get("platform"),
                    "token": token,
                    "sent": True,
                    "expired": False,
                    "message_id": str(message_id) if message_id is not None else None,
                    "error": None,
                }
            )
        except Exception as error:
            results.append(
                {
                    "token_id": entry.get("id"),
                    "user_id": entry.get("user_id"),
                    "platform": entry.get("platform"),
                    "token": token,
                    "sent": False,
                    "expired": _is_expired_token_error(error),
                    "message_id": None,
                    "error": str(error),
                }
            )
    return results
