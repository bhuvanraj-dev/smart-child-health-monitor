"""Live-reading API, per-child baseline learning, and alert integration."""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator

from baseline.baseline import fit_baseline
from backend import db
from backend.security import require_admin
from detector.live_detector import evaluate_readings
from detector.personalized_detector import (
    FEVER_MIN_DEV,
    FEVER_Z,
    WATCH_MIN_DEV,
    WATCH_Z,
)


router = APIRouter(prefix="/live", tags=["live"])
PROJECT_ROOT = Path(__file__).resolve().parent.parent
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
    source: Literal["thermometer_manual", "device", "script"]
    note: str | None = Field(default=None, max_length=500)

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
    MODEL_PATH.write_text(json.dumps(models, indent=2), encoding="utf-8")


def _frame(readings: list[dict[str, Any]]) -> pd.DataFrame:
    return pd.DataFrame(
        [
            {
                **reading,
                "sleep_flag": 0,
            }
            for reading in readings
        ]
    )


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


def _evaluations(
    readings: list[dict[str, Any]],
    model: dict[str, float | int] | None,
) -> list[dict[str, Any]]:
    if not readings:
        return []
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
    return [
        {
            **reading,
            "fixed_state": (
                "Fever" if float(reading["temperature_c"]) >= 38.0 else "Normal"
            ),
            **personalized[index],
        }
        for index, reading in enumerate(readings)
    ]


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
    from backend.main import AlertRequest, deliver_alert
    from backend.advice import generate_advice

    timestamp = datetime.fromisoformat(reading["timestamp"])
    time_of_day = (
        "morning" if timestamp.hour < 12
        else "afternoon" if timestamp.hour < 18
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
    return {
        "level": level,
        "detector": detector,
        "temperature": float(reading["temperature_c"]),
        "timestamp": reading["timestamp"],
        "message": message,
        "sent": bool(result["sent"]),
        "delivery": delivery,
    }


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
    reading = db.save_live_reading(
        child_id=request.child_id,
        timestamp=request.timestamp,
        temperature_c=request.temperature_c,
        source=request.source,
        note=request.note,
    )
    if reading is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A reading for this child already exists within one minute.",
        )

    readings = db.list_live_readings(request.child_id)
    models = _models()
    model = _model_for(request.child_id, readings, models)
    evaluated = _evaluations(readings, model)
    current = evaluated[-1]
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
    return {
        "child_id": child_id,
        "readings_count": len(readings),
        "days_covered": days_covered,
        "baseline_status": "ready" if model is not None else "learning",
        "baseline_progress": progress,
        "config": _config(),
        "current": latest,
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
