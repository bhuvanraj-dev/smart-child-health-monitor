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

DEFAULT_OFFLINE_TIMEOUT_SECONDS = int(os.getenv("DEVICE_OFFLINE_TIMEOUT_SECONDS", "300"))
DEFAULT_STALE_TIMEOUT_SECONDS = int(os.getenv("DEVICE_STALE_TIMEOUT_SECONDS", "120"))


def _connect() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout = 15000")
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA synchronous = NORMAL")
    return connection


def _ensure_column(
    connection: sqlite3.Connection, table: str, column: str, definition: str
) -> None:
    existing = {
        row["name"]
        for row in connection.execute(f"PRAGMA table_info({table})").fetchall()
    }
    if column not in existing:
        connection.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def initialize_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with _connect() as connection:
        if str(DB_PATH) != ":memory:":
            connection.execute("PRAGMA journal_mode = WAL")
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
        _ensure_column(connection, "alerts", "status", "TEXT NOT NULL DEFAULT 'active'")
        _ensure_column(connection, "alerts", "category", "TEXT NOT NULL DEFAULT 'alert'")
        _ensure_column(
            connection, "alerts", "data_source", "TEXT NOT NULL DEFAULT 'simulation'"
        )
        _ensure_column(connection, "alerts", "acknowledged_at", "TEXT")
        _ensure_column(connection, "alerts", "acknowledged_by", "INTEGER")
        _ensure_column(connection, "alerts", "resolved_at", "TEXT")
        _ensure_column(connection, "alerts", "resolved_by", "INTEGER")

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
        _ensure_column(connection, "live_readings", "device_id", "TEXT")
        _ensure_column(
            connection,
            "live_readings",
            "data_quality",
            "TEXT NOT NULL DEFAULT 'valid'",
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

        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL UNIQUE,
                full_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'parent',
                is_active INTEGER NOT NULL DEFAULT 1,
                reset_token_hash TEXT,
                reset_expires_at TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS children (
                child_id TEXT PRIMARY KEY,
                display_name TEXT NOT NULL,
                age_months INTEGER,
                notes TEXT,
                avatar_color TEXT NOT NULL DEFAULT '#0E6B7A',
                is_simulated INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS parent_children (
                parent_id INTEGER NOT NULL,
                child_id TEXT NOT NULL,
                relationship TEXT NOT NULL DEFAULT 'parent',
                created_at TEXT NOT NULL,
                PRIMARY KEY (parent_id, child_id),
                FOREIGN KEY (parent_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS fcm_tokens (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                token_key TEXT NOT NULL UNIQUE,
                user_id INTEGER,
                child_id TEXT,
                token TEXT NOT NULL,
                platform TEXT NOT NULL DEFAULT 'web',
                device_label TEXT,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                last_used_at TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS devices (
                device_id TEXT PRIMARY KEY,
                child_id TEXT,
                label TEXT NOT NULL,
                device_type TEXT NOT NULL DEFAULT 'thermometer',
                offline_timeout_seconds INTEGER NOT NULL DEFAULT 300,
                stale_timeout_seconds INTEGER NOT NULL DEFAULT 120,
                last_seen_at TEXT,
                last_valid_timestamp TEXT,
                last_valid_temperature_c REAL,
                last_source TEXT,
                sensor_error TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS notification_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                alert_id INTEGER,
                user_id INTEGER,
                child_id TEXT NOT NULL,
                token_id INTEGER,
                platform TEXT,
                status TEXT NOT NULL,
                provider_message_id TEXT,
                detail TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS data_quality_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                child_id TEXT,
                device_id TEXT,
                source TEXT,
                event_type TEXT NOT NULL,
                temperature_c REAL,
                reading_timestamp TEXT,
                detail TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS system_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_live_readings_child_ts_id "
            "ON live_readings(child_id, timestamp, id)"
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_alerts_child_id_desc "
            "ON alerts(child_id, id DESC)"
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_live_alerts_child_id_desc "
            "ON live_alerts(child_id, id DESC)"
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_devices_child_id ON devices(child_id)"
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_notification_logs_child_id_desc "
            "ON notification_logs(child_id, id DESC)"
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_data_quality_events_child_id_desc "
            "ON data_quality_events(child_id, id DESC)"
        )


# ---------------------------------------------------------------------------
# Legacy & Backward-Compatible Token / Alert / Live Helpers
# ---------------------------------------------------------------------------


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
    register_fcm_token(
        token=token,
        child_id=child_id,
        user_id=None,
        platform="web",
        device_label="legacy-web",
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
    category: str | None = None,
    data_source: str = "simulation",
) -> int:
    resolved_category = category or level.lower()
    with _connect() as connection:
        cursor = connection.execute(
            """
            INSERT INTO alerts (
                child_id, level, temperature, message, timestamp,
                status, category, data_source
            )
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
            """,
            (
                child_id,
                level,
                temperature,
                message,
                timestamp,
                resolved_category,
                data_source,
            ),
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


def list_alerts(
    child_id: str | None = None,
    limit: int = 100,
    status_filter: str | None = None,
    child_ids: list[str] | None = None,
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if child_id is not None:
        clauses.append("a.child_id = ?")
        params.append(child_id)
    elif child_ids is not None:
        if not child_ids:
            return []
        placeholders = ",".join("?" for _ in child_ids)
        clauses.append(f"a.child_id IN ({placeholders})")
        params.extend(child_ids)
    if status_filter:
        clauses.append("LOWER(a.status) = LOWER(?)")
        params.append(status_filter)

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.append(limit)
    with _connect() as connection:
        rows = connection.execute(
            f"""
            SELECT a.id, a.child_id, a.level, a.temperature, a.message, a.timestamp,
                   a.status, a.category, a.data_source,
                   a.acknowledged_at, a.acknowledged_by,
                   a.resolved_at, a.resolved_by,
                   c.display_name AS child_name
            FROM alerts a
            LEFT JOIN children c ON c.child_id = a.child_id
            {where}
            ORDER BY a.timestamp DESC, a.id DESC
            LIMIT ?
            """,
            params,
        ).fetchall()
    return [dict(row) for row in rows]


def get_alert_by_id(alert_id: int) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            """
            SELECT a.id, a.child_id, a.level, a.temperature, a.message, a.timestamp,
                   a.status, a.category, a.data_source,
                   a.acknowledged_at, a.acknowledged_by,
                   a.resolved_at, a.resolved_by,
                   c.display_name AS child_name
            FROM alerts a
            LEFT JOIN children c ON c.child_id = a.child_id
            WHERE a.id = ?
            """,
            (alert_id,),
        ).fetchone()
    return dict(row) if row else None


def acknowledge_alert(alert_id: int, user_id: int | None) -> dict[str, Any] | None:
    now = _utc_now_iso()
    with _connect() as connection:
        existing = connection.execute(
            "SELECT id, status FROM alerts WHERE id = ?", (alert_id,)
        ).fetchone()
        if existing is None:
            return None
        if existing["status"] != "resolved":
            connection.execute(
                """
                UPDATE alerts
                SET status = 'acknowledged',
                    acknowledged_at = COALESCE(acknowledged_at, ?),
                    acknowledged_by = COALESCE(acknowledged_by, ?)
                WHERE id = ?
                """,
                (now, user_id, alert_id),
            )
    return get_alert_by_id(alert_id)


def resolve_alert(alert_id: int, user_id: int | None) -> dict[str, Any] | None:
    now = _utc_now_iso()
    with _connect() as connection:
        existing = connection.execute(
            "SELECT id FROM alerts WHERE id = ?", (alert_id,)
        ).fetchone()
        if existing is None:
            return None
        connection.execute(
            """
            UPDATE alerts
            SET status = 'resolved',
                acknowledged_at = COALESCE(acknowledged_at, ?),
                acknowledged_by = COALESCE(acknowledged_by, ?),
                resolved_at = ?,
                resolved_by = ?
            WHERE id = ?
            """,
            (now, user_id, now, user_id, alert_id),
        )
    return get_alert_by_id(alert_id)


def save_live_reading(
    *,
    child_id: str,
    timestamp: str,
    temperature_c: float,
    source: str,
    note: str | None,
    device_id: str | None = None,
    data_quality: str = "valid",
    dedup_minutes: int = 1,
) -> dict[str, Any] | None:
    parsed_timestamp = datetime.fromisoformat(timestamp)
    window_start = (parsed_timestamp - timedelta(minutes=dedup_minutes)).isoformat(
        timespec="microseconds"
    )
    window_end = (parsed_timestamp + timedelta(minutes=dedup_minutes)).isoformat(
        timespec="microseconds"
    )
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        if dedup_minutes > 0:
            duplicate = connection.execute(
                """
                SELECT 1 FROM live_readings
                WHERE child_id = ? AND timestamp BETWEEN ? AND ?
                LIMIT 1
                """,
                (child_id, window_start, window_end),
            ).fetchone()
        else:
            duplicate = connection.execute(
                """
                SELECT 1 FROM live_readings
                WHERE child_id = ? AND timestamp = ?
                LIMIT 1
                """,
                (child_id, timestamp),
            ).fetchone()
        if duplicate is not None:
            return None
        cursor = connection.execute(
            """
            INSERT INTO live_readings
                (child_id, timestamp, temperature_c, source, note, device_id, data_quality)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (child_id, timestamp, temperature_c, source, note, device_id, data_quality),
        )
        return {
            "id": int(cursor.lastrowid),
            "child_id": child_id,
            "timestamp": timestamp,
            "temperature_c": temperature_c,
            "source": source,
            "note": note,
            "device_id": device_id,
            "data_quality": data_quality,
        }


def list_live_readings(child_id: str) -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT id, child_id, timestamp, temperature_c, source, note, device_id, data_quality
            FROM live_readings
            WHERE child_id = ?
            ORDER BY timestamp, id
            """,
            (child_id,),
        ).fetchall()
    return [dict(row) for row in rows]


def count_live_readings(child_id: str) -> int:
    with _connect() as connection:
        row = connection.execute(
            "SELECT COUNT(*) AS cnt FROM live_readings WHERE child_id = ?",
            (child_id,),
        ).fetchone()
    return int(row["cnt"]) if row else 0


def list_live_readings_tail(child_id: str, limit: int = 25) -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT id, child_id, timestamp, temperature_c, source, note, device_id, data_quality
            FROM (
                SELECT id, child_id, timestamp, temperature_c, source, note, device_id, data_quality
                FROM live_readings
                WHERE child_id = ?
                ORDER BY timestamp DESC, id DESC
                LIMIT ?
            )
            ORDER BY timestamp ASC, id ASC
            """,
            (child_id, limit),
        ).fetchall()
    return [dict(row) for row in rows]


def live_training_progress_counts(child_id: str) -> dict[str, int]:
    with _connect() as connection:
        row = connection.execute(
            """
            SELECT
                COUNT(*) AS cnt,
                COUNT(DISTINCT substr(timestamp, 1, 10)) AS distinct_days,
                COUNT(DISTINCT substr(timestamp, 12, 2)) AS distinct_hours
            FROM live_readings
            WHERE child_id = ?
            """,
            (child_id,),
        ).fetchone()
    return {
        "readings": int(row["cnt"]) if row else 0,
        "distinct_days": int(row["distinct_days"]) if row else 0,
        "distinct_hours": int(row["distinct_hours"]) if row else 0,
    }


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
            SELECT la.id, la.alert_id, la.child_id, la.level, la.temperature, la.message,
                   la.timestamp, la.detector, la.sent, la.delivery,
                   COALESCE(a.status, 'active') AS status,
                   a.acknowledged_at, a.resolved_at
            FROM live_alerts la
            LEFT JOIN alerts a ON a.id = la.alert_id
            WHERE la.child_id = ?
            ORDER BY la.timestamp DESC, la.id DESC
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
        connection.execute("DELETE FROM fcm_tokens WHERE child_id = ?", (child_id,))
        connection.execute(
            "DELETE FROM push_cooldowns WHERE child_id = ?", (child_id,)
        )
    return int(deleted)


# ---------------------------------------------------------------------------
# Users & Parent-Child Authorization Helpers
# ---------------------------------------------------------------------------


def create_user(
    *,
    email: str,
    full_name: str,
    password_hash: str,
    role: str = "parent",
) -> dict[str, Any]:
    now = _utc_now_iso()
    normalized_email = email.strip().lower()
    with _connect() as connection:
        cursor = connection.execute(
            """
            INSERT INTO users (email, full_name, password_hash, role, is_active, created_at)
            VALUES (?, ?, ?, ?, 1, ?)
            """,
            (normalized_email, full_name.strip(), password_hash, role, now),
        )
        user_id = int(cursor.lastrowid)
    user = get_user_by_id(user_id)
    assert user is not None
    return user


def get_user_by_email(email: str) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT * FROM users WHERE email = ?", (email.strip().lower(),)
        ).fetchone()
    return dict(row) if row else None


def get_user_by_id(user_id: int) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT * FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    return dict(row) if row else None


def update_user_role(user_id: int, role: str) -> dict[str, Any] | None:
    with _connect() as connection:
        connection.execute(
            "UPDATE users SET role = ? WHERE id = ?",
            (role, user_id),
        )
    return get_user_by_id(user_id)


def set_password_reset_token(
    user_id: int, reset_token_hash: str, expires_at: str
) -> None:
    with _connect() as connection:
        connection.execute(
            """
            UPDATE users
            SET reset_token_hash = ?, reset_expires_at = ?
            WHERE id = ?
            """,
            (reset_token_hash, expires_at, user_id),
        )


def reset_user_password(user_id: int, new_password_hash: str) -> None:
    with _connect() as connection:
        connection.execute(
            """
            UPDATE users
            SET password_hash = ?, reset_token_hash = NULL, reset_expires_at = NULL
            WHERE id = ?
            """,
            (new_password_hash, user_id),
        )


def upsert_child_profile(
    *,
    child_id: str,
    display_name: str | None = None,
    age_months: int | None = None,
    notes: str | None = None,
    avatar_color: str = "#0E6B7A",
    is_simulated: bool = False,
) -> dict[str, Any]:
    now = _utc_now_iso()
    name = (display_name or child_id).strip()
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO children (
                child_id, display_name, age_months, notes, avatar_color,
                is_simulated, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(child_id) DO UPDATE SET
                display_name = COALESCE(?, children.display_name),
                age_months = COALESCE(?, children.age_months),
                notes = COALESCE(?, children.notes),
                avatar_color = COALESCE(?, children.avatar_color),
                updated_at = excluded.updated_at
            """,
            (
                child_id,
                name,
                age_months,
                notes,
                avatar_color,
                int(is_simulated),
                now,
                now,
                display_name.strip() if display_name is not None else None,
                age_months,
                notes,
                avatar_color if display_name is not None else None,
            ),
        )
    profile = get_child_profile(child_id)
    assert profile is not None
    return profile


def get_child_profile(child_id: str) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT * FROM children WHERE child_id = ?", (child_id,)
        ).fetchone()
    return dict(row) if row else None


def link_parent_child(
    *, parent_id: int, child_id: str, relationship: str = "parent"
) -> None:
    now = _utc_now_iso()
    upsert_child_profile(child_id=child_id)
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO parent_children (parent_id, child_id, relationship, created_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(parent_id, child_id) DO UPDATE SET
                relationship = excluded.relationship
            """,
            (parent_id, child_id, relationship, now),
        )


def ensure_demo_children_linked(
    *, parent_id: int, count: int = 10, relationship: str = "demo_guardian"
) -> None:
    """Create simulated child profiles and parent links in one transaction."""
    now = _utc_now_iso()
    with _connect() as connection:
        for index in range(1, count + 1):
            child_id = f"child_{index}"
            display_name = f"Child {index}"
            connection.execute(
                """
                INSERT INTO children (
                    child_id, display_name, age_months, notes, avatar_color,
                    is_simulated, created_at, updated_at
                )
                VALUES (?, ?, NULL, NULL, '#0E6B7A', 1, ?, ?)
                ON CONFLICT(child_id) DO UPDATE SET
                    display_name = COALESCE(?, children.display_name),
                    updated_at = excluded.updated_at
                """,
                (child_id, display_name, now, now, display_name),
            )
            connection.execute(
                """
                INSERT INTO parent_children (parent_id, child_id, relationship, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(parent_id, child_id) DO UPDATE SET
                    relationship = excluded.relationship
                """,
                (parent_id, child_id, relationship, now),
            )


def list_user_child_ids(user_id: int) -> list[str]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT child_id FROM parent_children
            WHERE parent_id = ?
            ORDER BY child_id
            """,
            (user_id,),
        ).fetchall()
    return [str(row["child_id"]) for row in rows]


def is_parent_linked(user_id: int, child_id: str) -> bool:
    with _connect() as connection:
        row = connection.execute(
            """
            SELECT 1 FROM parent_children
            WHERE parent_id = ? AND child_id = ?
            LIMIT 1
            """,
            (user_id, child_id),
        ).fetchone()
    return row is not None


def list_all_child_profiles() -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT * FROM children
            ORDER BY child_id
            """
        ).fetchall()
    return [dict(row) for row in rows]


def list_parent_links_for_child(child_id: str) -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT u.id, u.email, u.full_name, pc.relationship, pc.created_at
            FROM parent_children pc
            JOIN users u ON u.id = pc.parent_id
            WHERE pc.child_id = ?
            ORDER BY u.id
            """,
            (child_id,),
        ).fetchall()
    return [dict(row) for row in rows]


# ---------------------------------------------------------------------------
# Multi-Parent / Multi-Device FCM Tokens & Notification Logs
# ---------------------------------------------------------------------------


def register_fcm_token(
    *,
    token: str,
    child_id: str | None = None,
    user_id: int | None = None,
    platform: str = "web",
    device_label: str | None = None,
) -> dict[str, Any]:
    now = _utc_now_iso()
    token_key = f"{user_id or 0}:{child_id or '*'}:{token}"
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO fcm_tokens (
                token_key, user_id, child_id, token, platform, device_label,
                is_active, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
            ON CONFLICT(token_key) DO UPDATE SET
                platform = excluded.platform,
                device_label = COALESCE(excluded.device_label, fcm_tokens.device_label),
                is_active = 1,
                updated_at = excluded.updated_at
            """,
            (token_key, user_id, child_id, token, platform, device_label, now, now),
        )
        row = connection.execute(
            "SELECT * FROM fcm_tokens WHERE token_key = ?", (token_key,)
        ).fetchone()
    return dict(row)


def remove_fcm_token(
    *,
    token: str,
    user_id: int | None = None,
    child_id: str | None = None,
) -> int:
    clauses = ["token = ?"]
    params: list[Any] = [token]
    if user_id is not None:
        clauses.append("user_id = ?")
        params.append(user_id)
    if child_id is not None:
        clauses.append("child_id = ?")
        params.append(child_id)
    with _connect() as connection:
        deleted = connection.execute(
            f"DELETE FROM fcm_tokens WHERE {' AND '.join(clauses)}",
            params,
        ).rowcount
    return int(deleted)


def deactivate_fcm_token(token: str) -> None:
    now = _utc_now_iso()
    with _connect() as connection:
        connection.execute(
            """
            UPDATE fcm_tokens
            SET is_active = 0, updated_at = ?
            WHERE token = ?
            """,
            (now, token),
        )
        connection.execute("DELETE FROM tokens WHERE token = ?", (token,))


def list_user_fcm_tokens(user_id: int) -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT id, user_id, child_id, token, platform, device_label,
                   is_active, created_at, updated_at, last_used_at
            FROM fcm_tokens
            WHERE user_id = ? AND is_active = 1
            ORDER BY updated_at DESC, id DESC
            """,
            (user_id,),
        ).fetchall()
    return [dict(row) for row in rows]


def get_target_fcm_tokens_for_child(child_id: str) -> list[dict[str, Any]]:
    """Return all active FCM token records authorized for a child.

    Includes:
    - Tokens registered specifically for ``child_id`` (user-owned or legacy).
    - Tokens registered by linked parents with ``child_id IS NULL`` (account-wide device tokens).
    - Fallback legacy token in ``tokens`` if not already present in ``fcm_tokens``.
    """
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT DISTINCT ft.id, ft.user_id, ft.child_id, ft.token, ft.platform, ft.device_label
            FROM fcm_tokens ft
            LEFT JOIN parent_children pc ON pc.parent_id = ft.user_id AND pc.child_id = ?
            WHERE ft.is_active = 1
              AND (
                    ft.child_id = ?
                    OR (ft.child_id IS NULL AND pc.parent_id IS NOT NULL)
                  )
            ORDER BY ft.updated_at DESC, ft.id DESC
            """,
            (child_id, child_id),
        ).fetchall()
        results = [dict(row) for row in rows]
        seen_tokens = {row["token"] for row in results}
        legacy = connection.execute(
            "SELECT token FROM tokens WHERE child_id = ?", (child_id,)
        ).fetchone()
        if legacy and legacy["token"] not in seen_tokens:
            results.append(
                {
                    "id": None,
                    "user_id": None,
                    "child_id": child_id,
                    "token": legacy["token"],
                    "platform": "web",
                    "device_label": "legacy-web",
                }
            )
    return results


def touch_fcm_token(token_id: int | None) -> None:
    if token_id is None:
        return
    now = _utc_now_iso()
    with _connect() as connection:
        connection.execute(
            "UPDATE fcm_tokens SET last_used_at = ?, updated_at = ? WHERE id = ?",
            (now, now, token_id),
        )


def log_notification(
    *,
    alert_id: int | None,
    user_id: int | None,
    child_id: str,
    token_id: int | None,
    platform: str | None,
    status: str,
    provider_message_id: str | None = None,
    detail: str | None = None,
) -> int:
    now = _utc_now_iso()
    with _connect() as connection:
        cursor = connection.execute(
            """
            INSERT INTO notification_logs (
                alert_id, user_id, child_id, token_id, platform,
                status, provider_message_id, detail, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                alert_id,
                user_id,
                child_id,
                token_id,
                platform,
                status,
                provider_message_id,
                detail,
                now,
            ),
        )
        return int(cursor.lastrowid)


def list_notification_logs(
    *,
    child_id: str | None = None,
    child_ids: list[str] | None = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if child_id is not None:
        clauses.append("child_id = ?")
        params.append(child_id)
    elif child_ids is not None:
        if not child_ids:
            return []
        placeholders = ",".join("?" for _ in child_ids)
        clauses.append(f"child_id IN ({placeholders})")
        params.extend(child_ids)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.append(limit)
    with _connect() as connection:
        rows = connection.execute(
            f"""
            SELECT id, alert_id, user_id, child_id, token_id, platform,
                   status, provider_message_id, detail, created_at
            FROM notification_logs
            {where}
            ORDER BY id DESC
            LIMIT ?
            """,
            params,
        ).fetchall()
    return [dict(row) for row in rows]


# ---------------------------------------------------------------------------
# Device Management & Status Computation
# ---------------------------------------------------------------------------


def compute_device_status(
    device: dict[str, Any],
    now: datetime | None = None,
) -> dict[str, Any]:
    ref_now = now or datetime.now(timezone.utc)
    offline_timeout = int(
        device.get("offline_timeout_seconds") or DEFAULT_OFFLINE_TIMEOUT_SECONDS
    )
    stale_timeout = int(
        device.get("stale_timeout_seconds") or DEFAULT_STALE_TIMEOUT_SECONDS
    )
    last_seen_raw = device.get("last_seen_at")
    last_valid_raw = device.get("last_valid_timestamp")

    last_seen = (
        datetime.fromisoformat(last_seen_raw) if last_seen_raw else None
    )
    last_valid = (
        datetime.fromisoformat(last_valid_raw) if last_valid_raw else None
    )

    if last_seen is None and last_valid is None:
        status_label = "No data received"
        is_current = False
        is_stale = True
    else:
        seen_ref = last_seen or last_valid
        assert seen_ref is not None
        seen_age = max(0.0, (ref_now - seen_ref).total_seconds())
        if seen_age > offline_timeout:
            status_label = "Disconnected"
            is_current = False
            is_stale = True
        elif last_valid is None:
            status_label = "No data received"
            is_current = False
            is_stale = True
        else:
            valid_age = max(0.0, (ref_now - last_valid).total_seconds())
            if valid_age > stale_timeout:
                status_label = "Stale data"
                is_current = False
                is_stale = True
            else:
                status_label = "Connected"
                is_current = True
                is_stale = False

    last_valid_temp = device.get("last_valid_temperature_c")
    return {
        **device,
        "status": status_label,
        "is_online": status_label in {"Connected", "Stale data"},
        "is_current": is_current,
        "is_stale": is_stale,
        "current_temperature_c": last_valid_temp if is_current else None,
        "last_valid_reading": (
            {
                "temperature_c": last_valid_temp,
                "timestamp": last_valid_raw,
                "source": device.get("last_source"),
            }
            if last_valid_raw is not None and last_valid_temp is not None
            else None
        ),
    }


def upsert_device(
    *,
    device_id: str,
    child_id: str | None = None,
    label: str | None = None,
    device_type: str = "thermometer",
    offline_timeout_seconds: int = DEFAULT_OFFLINE_TIMEOUT_SECONDS,
    stale_timeout_seconds: int = DEFAULT_STALE_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    now = _utc_now_iso()
    if child_id:
        upsert_child_profile(child_id=child_id)
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO devices (
                device_id, child_id, label, device_type,
                offline_timeout_seconds, stale_timeout_seconds,
                created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(device_id) DO UPDATE SET
                child_id = COALESCE(excluded.child_id, devices.child_id),
                label = COALESCE(?, devices.label),
                device_type = excluded.device_type,
                offline_timeout_seconds = excluded.offline_timeout_seconds,
                stale_timeout_seconds = excluded.stale_timeout_seconds,
                updated_at = excluded.updated_at
            """,
            (
                device_id,
                child_id,
                (label or device_id).strip(),
                device_type,
                offline_timeout_seconds,
                stale_timeout_seconds,
                now,
                now,
                label.strip() if label else None,
            ),
        )
    device = get_device(device_id)
    assert device is not None
    return device


def get_device(device_id: str) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT * FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
    return compute_device_status(dict(row)) if row else None


def list_devices(
    *,
    child_id: str | None = None,
    child_ids: list[str] | None = None,
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if child_id is not None:
        clauses.append("child_id = ?")
        params.append(child_id)
    elif child_ids is not None:
        if not child_ids:
            return []
        placeholders = ",".join("?" for _ in child_ids)
        clauses.append(f"child_id IN ({placeholders})")
        params.extend(child_ids)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with _connect() as connection:
        rows = connection.execute(
            f"SELECT * FROM devices {where} ORDER BY device_id", params
        ).fetchall()
    return [compute_device_status(dict(row)) for row in rows]


def record_device_reading(
    *,
    device_id: str,
    child_id: str,
    timestamp: str,
    temperature_c: float,
    source: str,
) -> dict[str, Any]:
    now = _utc_now_iso()
    upsert_device(device_id=device_id, child_id=child_id)
    with _connect() as connection:
        connection.execute(
            """
            UPDATE devices
            SET child_id = ?,
                last_seen_at = ?,
                last_valid_timestamp = CASE
                    WHEN last_valid_timestamp IS NULL OR ? >= last_valid_timestamp
                    THEN ?
                    ELSE last_valid_timestamp
                END,
                last_valid_temperature_c = CASE
                    WHEN last_valid_timestamp IS NULL OR ? >= last_valid_timestamp
                    THEN ?
                    ELSE last_valid_temperature_c
                END,
                last_source = ?,
                sensor_error = NULL,
                updated_at = ?
            WHERE device_id = ?
            """,
            (
                child_id,
                now,
                timestamp,
                timestamp,
                timestamp,
                temperature_c,
                source,
                now,
                device_id,
            ),
        )
    device = get_device(device_id)
    assert device is not None
    return device


def record_device_heartbeat(
    *,
    device_id: str,
    sensor_error: str | None = None,
    last_seen_at: str | None = None,
) -> dict[str, Any] | None:
    now = last_seen_at or _utc_now_iso()
    with _connect() as connection:
        existing = connection.execute(
            "SELECT device_id FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
        if existing is None:
            return None
        connection.execute(
            """
            UPDATE devices
            SET last_seen_at = ?,
                sensor_error = ?,
                updated_at = ?
            WHERE device_id = ?
            """,
            (now, sensor_error, _utc_now_iso(), device_id),
        )
    return get_device(device_id)


# ---------------------------------------------------------------------------
# Data Quality Logging
# ---------------------------------------------------------------------------


def log_data_quality_event(
    *,
    child_id: str | None,
    device_id: str | None,
    source: str | None,
    event_type: str,
    detail: str,
    temperature_c: float | None = None,
    reading_timestamp: str | None = None,
) -> int:
    now = _utc_now_iso()
    with _connect() as connection:
        cursor = connection.execute(
            """
            INSERT INTO data_quality_events (
                child_id, device_id, source, event_type,
                temperature_c, reading_timestamp, detail, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                child_id,
                device_id,
                source,
                event_type,
                temperature_c,
                reading_timestamp,
                detail,
                now,
            ),
        )
        return int(cursor.lastrowid)


def list_data_quality_events(
    *,
    child_id: str | None = None,
    child_ids: list[str] | None = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if child_id is not None:
        clauses.append("child_id = ?")
        params.append(child_id)
    elif child_ids is not None:
        if not child_ids:
            return []
        placeholders = ",".join("?" for _ in child_ids)
        clauses.append(f"child_id IN ({placeholders})")
        params.extend(child_ids)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.append(limit)
    with _connect() as connection:
        rows = connection.execute(
            f"""
            SELECT id, child_id, device_id, source, event_type,
                   temperature_c, reading_timestamp, detail, created_at
            FROM data_quality_events
            {where}
            ORDER BY id DESC
            LIMIT ?
            """,
            params,
        ).fetchall()
    return [dict(row) for row in rows]



def get_setting(key: str) -> str | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT value FROM system_settings WHERE key = ?",
            (key,),
        ).fetchone()
    return str(row["value"]) if row is not None else None


def set_setting(key: str, value: str) -> None:
    now = _utc_now_iso()
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO system_settings (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at
            """,
            (key, value, now),
        )


def get_notification_settings(default_cooldown_minutes: int) -> dict[str, Any]:
    auto_raw = get_setting("auto_notifications_enabled")
    auto_enabled = True if auto_raw is None else (auto_raw.strip().lower() in {"1", "true", "yes"})
    cd_raw = get_setting("cooldown_minutes")
    if cd_raw is not None:
        try:
            cooldown = max(0, int(cd_raw))
            source = "override"
        except ValueError:
            cooldown = int(default_cooldown_minutes)
            source = "default"
    else:
        cooldown = int(default_cooldown_minutes)
        source = "default"
    return {
        "auto_notifications_enabled": auto_enabled,
        "cooldown_minutes": cooldown,
        "cooldown_source": source,
    }


def update_notification_settings(
    *,
    auto_notifications_enabled: bool | None = None,
    cooldown_minutes: int | None = None,
    default_cooldown_minutes: int = 30,
) -> dict[str, Any]:
    if auto_notifications_enabled is not None:
        set_setting("auto_notifications_enabled", "1" if auto_notifications_enabled else "0")
    if cooldown_minutes is not None:
        set_setting("cooldown_minutes", str(max(0, int(cooldown_minutes))))
    return get_notification_settings(default_cooldown_minutes)
