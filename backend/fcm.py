import json
import os
from pathlib import Path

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
        token=token,
    )
    return messaging.send(message, app=app)
