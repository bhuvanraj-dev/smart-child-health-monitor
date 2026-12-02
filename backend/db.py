import os
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any


PROJECT_ROOT = Path(__file__).resolve().parent.parent
_database_path = Path(os.getenv("DATABASE_PATH", "backend/alerts.db"))
DB_PATH = (
    _database_path
    if _database_path.is_absolute()
    else PROJECT_ROOT / _database_path
)


def _connect() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    return connection


def initialize_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with _connect() as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS tokens (
                child_id TEXT PRIMARY KEY,
                token TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS alerts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                child_id TEXT NOT NULL,
                level TEXT NOT NULL,
                temperature REAL NOT NULL,
                message TEXT NOT NULL,
                timestamp TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS push_cooldowns (
                child_id TEXT NOT NULL,
                level TEXT NOT NULL,
                sent_at TEXT NOT NULL,
                PRIMARY KEY (child_id, level)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS live_readings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                child_id TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                temperature_c REAL NOT NULL,
                source TEXT NOT NULL,
                note TEXT
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS live_alerts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                alert_id INTEGER NOT NULL,
                child_id TEXT NOT NULL,
                level TEXT NOT NULL,
                temperature REAL NOT NULL,
                message TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                detector TEXT NOT NULL,
                sent INTEGER NOT NULL,
                delivery TEXT NOT NULL
            )
            """
        )


def save_token(child_id: str, token: str) -> None:
    created_at = datetime.now(timezone.utc).isoformat()
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO tokens (child_id, token, created_at)
            VALUES (?, ?, ?)
            ON CONFLICT(child_id) DO UPDATE SET
                token = excluded.token,
                created_at = excluded.created_at
            """,
            (child_id, token, created_at),
        )


def get_token(child_id: str) -> str | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT token FROM tokens WHERE child_id = ?", (child_id,)
        ).fetchone()
    return row["token"] if row else None


def save_alert(
    *,
    child_id: str,
    level: str,
    temperature: float,
    message: str,
    timestamp: str,
) -> int:
    with _connect() as connection:
        cursor = connection.execute(
            """
            INSERT INTO alerts (child_id, level, temperature, message, timestamp)
            VALUES (?, ?, ?, ?, ?)
            """,
            (child_id, level, temperature, message, timestamp),
        )
        return int(cursor.lastrowid)


def reserve_push_cooldown(child_id: str, level: str, cooldown_minutes: int) -> str | None:
    current_time = datetime.now(timezone.utc)
    now = current_time.isoformat(timespec="microseconds")
    cutoff = (current_time - timedelta(minutes=cooldown_minutes)).isoformat(
        timespec="microseconds"
    )
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        previous = connection.execute(
            """
            SELECT sent_at FROM push_cooldowns
            WHERE child_id = ? AND level = ?
            """,
            (child_id, level),
        ).fetchone()
        if previous is not None and previous["sent_at"] >= cutoff:
            return None
        connection.execute(
            """
            INSERT INTO push_cooldowns (child_id, level, sent_at)
            VALUES (?, ?, ?)
            ON CONFLICT(child_id, level) DO UPDATE SET sent_at = excluded.sent_at
            """,
            (child_id, level, now),
        )
    return now


def release_push_cooldown(child_id: str, level: str, reservation: str) -> None:
    with _connect() as connection:
        connection.execute(
            """
            DELETE FROM push_cooldowns
            WHERE child_id = ? AND level = ? AND sent_at = ?
            """,
            (child_id, level, reservation),
        )


def list_alerts(child_id: str, limit: int = 100) -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT id, child_id, level, temperature, message, timestamp
            FROM alerts
            WHERE child_id = ?
            ORDER BY timestamp DESC, id DESC
            LIMIT ?
            """,
            (child_id, limit),
        ).fetchall()
    return [dict(row) for row in rows]


def save_live_reading(
    *,
    child_id: str,
    timestamp: str,
    temperature_c: float,
    source: str,
    note: str | None,
) -> dict[str, Any] | None:
    parsed_timestamp = datetime.fromisoformat(timestamp)
    window_start = (parsed_timestamp - timedelta(minutes=1)).isoformat(
        timespec="microseconds"
    )
    window_end = (parsed_timestamp + timedelta(minutes=1)).isoformat(
        timespec="microseconds"
    )
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        duplicate = connection.execute(
            """
            SELECT 1 FROM live_readings
            WHERE child_id = ? AND timestamp BETWEEN ? AND ?
            LIMIT 1
            """,
            (child_id, window_start, window_end),
        ).fetchone()
        if duplicate is not None:
            return None
        cursor = connection.execute(
            """
            INSERT INTO live_readings
                (child_id, timestamp, temperature_c, source, note)
            VALUES (?, ?, ?, ?, ?)
            """,
            (child_id, timestamp, temperature_c, source, note),
        )
        return {
            "id": int(cursor.lastrowid),
            "child_id": child_id,
            "timestamp": timestamp,
            "temperature_c": temperature_c,
            "source": source,
            "note": note,
        }


def list_live_readings(child_id: str) -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT id, child_id, timestamp, temperature_c, source, note
            FROM live_readings
            WHERE child_id = ?
            ORDER BY timestamp, id
            """,
            (child_id,),
        ).fetchall()
    return [dict(row) for row in rows]


def list_live_children() -> list[str]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT DISTINCT child_id FROM live_readings ORDER BY child_id"
        ).fetchall()
    return [str(row["child_id"]) for row in rows]


def save_live_alert(
    *,
    alert_id: int,
    child_id: str,
    level: str,
    temperature: float,
    message: str,
    timestamp: str,
    detector: str,
    sent: bool,
    delivery: str,
) -> None:
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO live_alerts
                (alert_id, child_id, level, temperature, message, timestamp,
                 detector, sent, delivery)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                alert_id,
                child_id,
                level,
                temperature,
                message,
                timestamp,
                detector,
                int(sent),
                delivery,
            ),
        )


def list_live_alerts(child_id: str, limit: int = 100) -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT id, child_id, level, temperature, message, timestamp,
                   detector, sent, delivery
            FROM live_alerts
            WHERE child_id = ?
            ORDER BY timestamp DESC, id DESC
            LIMIT ?
            """,
            (child_id, limit),
        ).fetchall()
    return [dict(row) for row in rows]


def delete_live_child(child_id: str) -> int:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        live_alerts = connection.execute(
            "SELECT alert_id FROM live_alerts WHERE child_id = ?", (child_id,)
        ).fetchall()
        alert_ids = [int(row["alert_id"]) for row in live_alerts]
        if alert_ids:
            placeholders = ",".join("?" for _ in alert_ids)
            connection.execute(
                f"DELETE FROM alerts WHERE id IN ({placeholders})", alert_ids
            )
        connection.execute("DELETE FROM live_alerts WHERE child_id = ?", (child_id,))
        deleted = connection.execute(
            "DELETE FROM live_readings WHERE child_id = ?", (child_id,)
        ).rowcount
        connection.execute("DELETE FROM tokens WHERE child_id = ?", (child_id,))
        connection.execute(
            "DELETE FROM push_cooldowns WHERE child_id = ?", (child_id,)
        )
    return int(deleted)
