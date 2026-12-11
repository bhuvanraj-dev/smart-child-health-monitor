"""Live-reading API, per-child baseline learning, and alert integration."""

from __future__ import annotations

import json
import os
import re
import threading
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator

from baseline.baseline import fit_baseline
from backend import db
from backend.security import require_admin
from backend.ws import manager as ws_manager
from detector.live_detector import evaluate_readings
from detector.personalized_detector import (
    FEVER_MIN_DEV,
    FEVER_Z,
    WATCH_MIN_DEV,
    WATCH_Z,
)


router = APIRouter(prefix="/live", tags=["live"])
PROJECT_ROOT = Path(__file__).resolve().parent.parent
_live_model_env = os.getenv("LIVE_MODEL_PATH", "").strip()
if _live_model_env:
    _parsed_model_path = Path(_live_model_env)
    MODEL_PATH = (
        _parsed_model_path
        if _parsed_model_path.is_absolute()
        else PROJECT_ROOT / _parsed_model_path
    )
else:
    MODEL_PATH = Path(__file__).with_name("live_models.json")

LIVE_MIN_READINGS = int(os.getenv("LIVE_MIN_READINGS", "18"))
LIVE_TRAIN_DAYS = int(os.getenv("LIVE_TRAIN_DAYS", "3"))
LIVE_MAX_GAP_HOURS = float(os.getenv("LIVE_MAX_GAP_HOURS", "6"))
if LIVE_MIN_READINGS < 1:
    raise ValueError("LIVE_MIN_READINGS must be positive.")
if LIVE_TRAIN_DAYS < 1:
    raise ValueError("LIVE_TRAIN_DAYS must be positive.")
if LIVE_MAX_GAP_HOURS <= 0:
    raise ValueError("LIVE_MAX_GAP_HOURS must be positive.")

CHILD_ID_PATTERN = re.compile(r"^[A-Za-z0-9_]{1,30}$")


def _validate_child_id(value: str) -> str:
    if not CHILD_ID_PATTERN.fullmatch(value):
        raise ValueError(
            "child_id must contain only letters, digits, or underscores "
            "and be at most 30 characters."
        )
    return value


class LiveReadingRequest(BaseModel):
    child_id: str = Field(min_length=1, max_length=30)
    temperature_c: float = Field(ge=34.0, le=42.0)
    timestamp: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    source: Literal["thermometer_manual", "device", "script", "test"]
    note: str | None = Field(default=None, max_length=500)
    device_id: str | None = Field(default=None, max_length=60)
    sensor_error: str | None = Field(default=None, max_length=250)

    @field_validator("child_id")
    @classmethod
    def validate_child_id(cls, value: str) -> str:
        return _validate_child_id(value)

    @field_validator("timestamp")
    @classmethod
    def validate_timestamp(cls, value: str) -> str:
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError as error:
            raise ValueError("timestamp must be an ISO 8601 datetime") from error
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        parsed = parsed.astimezone(timezone.utc)
        if parsed > datetime.now(timezone.utc) + timedelta(minutes=5):
            raise ValueError("timestamp cannot be more than 5 minutes in the future.")
        return parsed.isoformat(timespec="microseconds")


def _models() -> dict[str, dict[str, float | int]]:
    if not MODEL_PATH.is_file():
        return {}
    models = json.loads(MODEL_PATH.read_text(encoding="utf-8"))
    if not isinstance(models, dict):
        raise ValueError(f"Live model file {MODEL_PATH} must contain a JSON object.")
    return models


def _save_models(models: dict[str, dict[str, float | int]]) -> None:
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    MODEL_PATH.write_text(json.dumps(models, indent=2), encoding="utf-8")


def _frame(readings: list[dict[str, Any]]) -> pd.DataFrame:
    df = pd.DataFrame(
        [
            {
                **reading,
                "sleep_flag": 0,
            }
            for reading in readings
        ]
    )
    if not df.empty and "timestamp" in df.columns:
        df["timestamp"] = pd.to_datetime(df["timestamp"], format="ISO8601", utc=True)
    return df


def _training_progress(readings: list[dict[str, Any]]) -> dict[str, int | bool]:
    timestamps = [datetime.fromisoformat(row["timestamp"]) for row in readings]
    distinct_days = len({timestamp.date() for timestamp in timestamps})
    distinct_hours = len({timestamp.hour for timestamp in timestamps})
    ready = (
        len(readings) >= LIVE_MIN_READINGS
        and distinct_days >= LIVE_TRAIN_DAYS
        and distinct_hours >= 3
    )
    return {
        "readings": len(readings),
        "required_readings": LIVE_MIN_READINGS,
        "distinct_days": distinct_days,
        "required_days": LIVE_TRAIN_DAYS,
        "distinct_hours": distinct_hours,
        "required_hours": 3,
        "ready": ready,
    }


def _model_for(
    child_id: str,
    readings: list[dict[str, Any]],
    models: dict[str, dict[str, float | int]],
) -> dict[str, float | int] | None:
    if child_id in models:
        return models[child_id]
    progress = _training_progress(readings)
    if not progress["ready"]:
        return None

    model = fit_baseline(_frame(readings), train_days=LIVE_TRAIN_DAYS)
    models[child_id] = model
    _save_models(models)
    return model


_EVAL_CACHE_LOCK = threading.Lock()
_EVAL_CACHE: OrderedDict[tuple[Any, ...], list[dict[str, Any]]] = OrderedDict()
_EVAL_CACHE_MAX = 32


def _evaluations(
    readings: list[dict[str, Any]],
    model: dict[str, float | int] | None,
) -> list[dict[str, Any]]:
    if not readings:
        return []

    cache_key: tuple[Any, ...] | None = None
    if len(readings) >= 50:
        first = readings[0]
        last = readings[-1]
        model_sig = (
            tuple(sorted((str(k), round(float(v), 8)) for k, v in model.items()))
            if model is not None
            else None
        )
        cache_key = (
            str(db.DB_PATH),
            str(first.get("child_id", "")),
            len(readings),
            first.get("id"),
            last.get("id"),
            first.get("timestamp"),
            last.get("timestamp"),
            float(last["temperature_c"]),
            model_sig,
        )
        with _EVAL_CACHE_LOCK:
            cached = _EVAL_CACHE.get(cache_key)
            if cached is not None:
                _EVAL_CACHE.move_to_end(cache_key)
                return cached

    personalized = (
        evaluate_readings(_frame(readings), model, LIVE_MAX_GAP_HOURS)
        if model is not None
        else [
            {
                "expected_temp": None,
                "z": None,
                "personalized_state": "Learning",
                "personalized_limit": None,
            }
            for _ in readings
        ]
    )
    result = [
        {
            **reading,
            "fixed_state": (
                "Fever" if float(reading["temperature_c"]) >= 38.0 else "Normal"
            ),
            **personalized[index],
        }
        for index, reading in enumerate(readings)
    ]
    if cache_key is not None:
        with _EVAL_CACHE_LOCK:
            _EVAL_CACHE[cache_key] = result
            _EVAL_CACHE.move_to_end(cache_key)
            while len(_EVAL_CACHE) > _EVAL_CACHE_MAX:
                _EVAL_CACHE.popitem(last=False)
    return result


def _transitioned(previous: str, current: str) -> bool:
    return current in {"Watch", "Fever"} and (
        previous in {"Learning", "Normal"}
        or (previous == "Watch" and current == "Fever")
    )


def _send_transition_alert(
    *,
    child_id: str,
    reading: dict[str, Any],
    level: str,
    detector: str,
) -> dict[str, Any]:
    from backend.advice import generate_advice
    from backend.main import AlertRequest, deliver_alert

    timestamp = datetime.fromisoformat(reading["timestamp"])
    time_of_day = (
        "morning"
        if timestamp.hour < 12
        else "afternoon"
        if timestamp.hour < 18
        else "evening"
    )
    advice = generate_advice(
        level=level,
        temperature=float(reading["temperature_c"]),
        expected_temp=reading.get("expected_temp"),
        deviation=(
            float(reading["temperature_c"]) - float(reading["expected_temp"])
            if reading.get("expected_temp") is not None
            else None
        ),
        time_of_day=time_of_day,
        trend="steady",
    )
    message = advice["text"]
    result, alert_id = deliver_alert(
        AlertRequest(
            child_id=child_id,
            level=level,
            temperature=float(reading["temperature_c"]),
            message=message,
            timestamp=reading["timestamp"],
            data_source=str(reading.get("source") or "live"),
        )
    )
    delivery = str(result["reason"])
    db.save_live_alert(
        alert_id=alert_id,
        child_id=child_id,
        level=level,
        temperature=float(reading["temperature_c"]),
        message=message,
        timestamp=reading["timestamp"],
        detector=detector,
        sent=bool(result["sent"]),
        delivery=delivery,
    )
    alert_record = {
        "alert_id": alert_id,
        "level": level,
        "detector": detector,
        "temperature": float(reading["temperature_c"]),
        "timestamp": reading["timestamp"],
        "message": message,
        "sent": bool(result["sent"]),
        "delivery": delivery,
        "status": "active",
    }
    ws_manager.emit_sync(
        event_type="alert.created",
        child_id=child_id,
        payload=alert_record,
        dedup_key=f"alert:{alert_id}",
    )
    return alert_record


def _config() -> dict[str, float | int]:
    return {
        "min_readings": LIVE_MIN_READINGS,
        "train_days": LIVE_TRAIN_DAYS,
        "max_gap_hours": LIVE_MAX_GAP_HOURS,
        "fixed_fever_c": 38.0,
        "watch_z": WATCH_Z,
        "watch_min_dev_c": WATCH_MIN_DEV,
        "fever_z": FEVER_Z,
        "fever_min_dev_c": FEVER_MIN_DEV,
    }


def _child_id_query() -> str:
    return Query(min_length=1, max_length=30, pattern=r"^[A-Za-z0-9_]+$")


@router.post("/readings", status_code=status.HTTP_201_CREATED)
def post_reading(request: LiveReadingRequest) -> dict[str, Any]:
    if request.sensor_error:
        db.log_data_quality_event(
            child_id=request.child_id,
            device_id=request.device_id,
            source=request.source,
            event_type="sensor_error",
            temperature_c=request.temperature_c,
            reading_timestamp=request.timestamp,
            detail=request.sensor_error,
        )
        if request.device_id:
            device = db.record_device_heartbeat(
                device_id=request.device_id,
                sensor_error=request.sensor_error,
            )
            if device:
                ws_manager.emit_sync(
                    event_type="device.updated",
                    child_id=request.child_id,
                    payload=device,
                )
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Sensor error reported: {request.sensor_error}",
        )

    reading = db.save_live_reading(
        child_id=request.child_id,
        timestamp=request.timestamp,
        temperature_c=request.temperature_c,
        source=request.source,
        note=request.note,
        device_id=request.device_id,
    )
    if reading is None:
        db.log_data_quality_event(
            child_id=request.child_id,
            device_id=request.device_id,
            source=request.source,
            event_type="duplicate_reading",
            temperature_c=request.temperature_c,
            reading_timestamp=request.timestamp,
            detail="A reading for this child already exists within one minute.",
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A reading for this child already exists within one minute.",
        )

    db.upsert_child_profile(child_id=request.child_id)

    device_record = None
    if request.device_id:
        device_record = db.record_device_reading(
            device_id=request.device_id,
            child_id=request.child_id,
            timestamp=request.timestamp,
            temperature_c=request.temperature_c,
            source=request.source,
        )
        ws_manager.emit_sync(
            event_type="device.updated",
            child_id=request.child_id,
            payload=device_record,
        )

    readings = db.list_live_readings(request.child_id)
    models = _models()
    model = _model_for(request.child_id, readings, models)
    evaluated = _evaluations(readings, model)
    current = evaluated[-1]

    if len(evaluated) > 1:
        previous_ts = datetime.fromisoformat(evaluated[-2]["timestamp"])
        current_ts = datetime.fromisoformat(current["timestamp"])
        gap_hours = (current_ts - previous_ts).total_seconds() / 3600
        if gap_hours > LIVE_MAX_GAP_HOURS:
            db.log_data_quality_event(
                child_id=request.child_id,
                device_id=request.device_id,
                source=request.source,
                event_type="missing_gap",
                temperature_c=request.temperature_c,
                reading_timestamp=request.timestamp,
                detail=f"Reading gap of {gap_hours:.1f} hours exceeded {LIVE_MAX_GAP_HOURS}h threshold.",
            )

    alerts: list[dict[str, Any]] = []
    if len(evaluated) > 1:
        previous = evaluated[-2]
        transitions = (
            ("fixed_state", "Fever", "Fixed 38 C"),
            ("personalized_state", "Watch", "Personalized"),
            ("personalized_state", "Fever", "Personalized"),
        )
        emitted_levels: set[str] = set()
        for field, level, detector in transitions:
            if (
                current[field] == level
                and _transitioned(str(previous[field]), str(current[field]))
                and level not in emitted_levels
            ):
                alerts.append(
                    _send_transition_alert(
                        child_id=request.child_id,
                        reading=current,
                        level=level,
                        detector=detector,
                    )
                )
                emitted_levels.add(level)

        if (
            previous["personalized_state"] != current["personalized_state"]
            or previous["fixed_state"] != current["fixed_state"]
        ):
            ws_manager.emit_sync(
                event_type="status.changed",
                child_id=request.child_id,
                payload={
                    "child_id": request.child_id,
                    "previous_personalized_state": previous["personalized_state"],
                    "personalized_state": current["personalized_state"],
                    "previous_fixed_state": previous["fixed_state"],
                    "fixed_state": current["fixed_state"],
                    "temperature_c": current["temperature_c"],
                    "timestamp": current["timestamp"],
                },
                dedup_key=f"status:{request.child_id}:{reading['id']}",
            )

    ws_manager.emit_sync(
        event_type="reading.created",
        child_id=request.child_id,
        payload={
            "reading": reading,
            "evaluation": current,
            "baseline_status": "ready" if model is not None else "learning",
            "device": device_record,
        },
        dedup_key=f"reading:{reading['id']}",
    )

    return {"reading": reading, "evaluation": current, "alerts": alerts}


@router.get("/readings")
def get_live_readings(
    child_id: str = _child_id_query(),
    days: int = Query(default=14, ge=1, le=365),
) -> dict[str, Any]:
    child_id = _validate_child_id(child_id)
    readings = db.list_live_readings(child_id)
    if not readings:
        raise HTTPException(status_code=404, detail=f"No live data found for {child_id}.")
    model = _models().get(child_id)
    evaluated = _evaluations(readings, model)
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    window = [
        item
        for item in evaluated
        if datetime.fromisoformat(item["timestamp"]) >= cutoff
    ]
    return {
        "child_id": child_id,
        "days": days,
        "readings": window,
        "model": model,
        "alerts": db.list_live_alerts(child_id),
    }


@router.get("/status")
def get_live_status(child_id: str = _child_id_query()) -> dict[str, Any]:
    child_id = _validate_child_id(child_id)
    readings = db.list_live_readings(child_id)
    model = _models().get(child_id)
    progress = _training_progress(readings)
    evaluated = _evaluations(readings, model)
    days_covered = len(
        {
            datetime.fromisoformat(reading["timestamp"]).date()
            for reading in readings
        }
    )
    latest = evaluated[-1] if evaluated else None
    devices = db.list_devices(child_id=child_id)
    primary_device = devices[0] if devices else None
    is_stale = True
    if latest is not None:
        age = (
            datetime.now(timezone.utc) - datetime.fromisoformat(latest["timestamp"])
        ).total_seconds()
        stale_limit = (
            int(primary_device["stale_timeout_seconds"])
            if primary_device
            else db.DEFAULT_STALE_TIMEOUT_SECONDS
        )
        is_stale = age > stale_limit or (
            primary_device is not None and primary_device["status"] != "Connected"
        )

    return {
        "child_id": child_id,
        "readings_count": len(readings),
        "days_covered": days_covered,
        "baseline_status": "ready" if model is not None else "learning",
        "baseline_progress": progress,
        "config": _config(),
        "current": latest,
        "data_source": latest["source"] if latest else "none",
        "last_valid_timestamp": latest["timestamp"] if latest else None,
        "is_stale": is_stale,
        "device": primary_device,
        "alerts": db.list_live_alerts(child_id),
    }


@router.get("/children")
def get_live_children() -> list[dict[str, str]]:
    return [{"child_id": child_id} for child_id in db.list_live_children()]


@router.delete("/readings", dependencies=[Depends(require_admin)])
def delete_live_readings(child_id: str = _child_id_query()) -> dict[str, Any]:
    child_id = _validate_child_id(child_id)
    deleted = db.delete_live_child(child_id)
    models = _models()
    models.pop(child_id, None)
    _save_models(models)
    return {"child_id": child_id, "deleted_readings": deleted, "deleted": True}
