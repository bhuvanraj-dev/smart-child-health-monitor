"""Authorized platform APIs: child profiles, overview, analytics, alerts, devices, notifications, data quality, and widget summary."""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator

from backend import db
from backend.live import LIVE_MAX_GAP_HOURS, _evaluations, _models, _training_progress
from backend.security import (
    authorized_child_ids,
    get_current_user,
    require_child_access,
)
from backend.ws import manager as ws_manager


router = APIRouter(prefix="/api", tags=["platform"])
CHILD_ID_PATTERN = re.compile(r"^[A-Za-z0-9_]{1,30}$")
DEVICE_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{2,60}$")


def _validate_child_id(value: str) -> str:
    if not CHILD_ID_PATTERN.fullmatch(value):
        raise ValueError(
            "child_id must contain only letters, digits, or underscores (max 30)."
        )
    return value


def _validate_device_id(value: str) -> str:
    if not DEVICE_ID_PATTERN.fullmatch(value):
        raise ValueError(
            "device_id must contain only letters, digits, underscores, or hyphens (2-60 chars)."
        )
    return value


class ChildProfileCreate(BaseModel):
    child_id: str = Field(min_length=1, max_length=30)
    display_name: str = Field(min_length=1, max_length=80)
    age_months: int | None = Field(default=None, ge=0, le=240)
    notes: str | None = Field(default=None, max_length=500)
    avatar_color: str = Field(default="#0E6B7A", pattern=r"^#[0-9A-Fa-f]{6}$")
    relationship: str = Field(default="parent", max_length=40)

    @field_validator("child_id")
    @classmethod
    def check_child_id(cls, value: str) -> str:
        return _validate_child_id(value)


class ChildProfileUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=80)
    age_months: int | None = Field(default=None, ge=0, le=240)
    notes: str | None = Field(default=None, max_length=500)
    avatar_color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")


class LinkGuardianRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    relationship: str = Field(default="guardian", max_length=40)


class DeviceRegisterRequest(BaseModel):
    device_id: str = Field(min_length=2, max_length=60)
    child_id: str | None = Field(default=None, max_length=30)
    label: str = Field(min_length=1, max_length=80)
    device_type: Literal["thermometer", "wearable", "gateway", "simulator"] = "thermometer"
    offline_timeout_seconds: int = Field(default=300, ge=10, le=86400)
    stale_timeout_seconds: int = Field(default=120, ge=5, le=86400)

    @field_validator("device_id")
    @classmethod
    def check_device_id(cls, value: str) -> str:
        return _validate_device_id(value)

    @field_validator("child_id")
    @classmethod
    def check_child_id(cls, value: str | None) -> str | None:
        return _validate_child_id(value) if value is not None else None


class DevicePatchRequest(BaseModel):
    child_id: str | None = Field(default=None, max_length=30)
    label: str | None = Field(default=None, min_length=1, max_length=80)
    offline_timeout_seconds: int | None = Field(default=None, ge=10, le=86400)
    stale_timeout_seconds: int | None = Field(default=None, ge=5, le=86400)

    @field_validator("child_id")
    @classmethod
    def check_child_id(cls, value: str | None) -> str | None:
        return _validate_child_id(value) if value is not None else None


class DeviceHeartbeatRequest(BaseModel):
    sensor_error: str | None = Field(default=None, max_length=250)


class PlatformTokenRequest(BaseModel):
    token: str = Field(min_length=1, max_length=4096)
    platform: Literal["web", "android", "ios"] = "web"
    device_label: str | None = Field(default=None, max_length=80)
    child_id: str | None = Field(default=None, max_length=30)

    @field_validator("child_id")
    @classmethod
    def check_child_id(cls, value: str | None) -> str | None:
        return _validate_child_id(value) if value is not None else None


class PlatformTokenDeleteRequest(BaseModel):
    token: str = Field(min_length=1, max_length=4096)
    child_id: str | None = Field(default=None, max_length=30)


def _visible_child_ids(user: dict[str, Any]) -> list[str]:
    allowed = authorized_child_ids(user)
    if allowed is not None:
        return allowed
    profiles = {row["child_id"] for row in db.list_all_child_profiles()}
    live = set(db.list_live_children())
    return sorted(profiles | live)


def _compute_trend(evaluated: list[dict[str, Any]]) -> str:
    if len(evaluated) < 2:
        return "steady"
    diff = float(evaluated[-1]["temperature_c"]) - float(evaluated[-2]["temperature_c"])
    if diff > 0.1:
        return "rising"
    if diff < -0.1:
        return "falling"
    return "steady"


def _build_child_summary(child_id: str) -> dict[str, Any]:
    profile = db.get_child_profile(child_id) or db.upsert_child_profile(child_id=child_id)
    readings = db.list_live_readings(child_id)
    models = _models()
    model = models.get(child_id)
    evaluated = _evaluations(readings, model)
    progress = _training_progress(readings)
    latest = evaluated[-1] if evaluated else None
    devices = db.list_devices(child_id=child_id)
    primary_device = devices[0] if devices else None
    alerts = db.list_alerts(child_id=child_id, limit=25)
    active_alerts = [a for a in alerts if a["status"] == "active"]

    stale_seconds = (
        int(primary_device["stale_timeout_seconds"])
        if primary_device
        else db.DEFAULT_STALE_TIMEOUT_SECONDS
    )
    is_stale = True
    if latest is not None:
        age = (
            datetime.now(timezone.utc) - datetime.fromisoformat(latest["timestamp"])
        ).total_seconds()
        is_stale = age > stale_seconds or (
            primary_device is not None and primary_device["status"] != "Connected"
        )

    health_status = "No data"
    if latest is not None:
        health_status = str(latest["personalized_state"])

    return {
        "child_id": child_id,
        "display_name": profile["display_name"],
        "age_months": profile["age_months"],
        "notes": profile["notes"],
        "avatar_color": profile["avatar_color"],
        "baseline_status": "ready" if model is not None else "learning",
        "baseline_model": model,
        "baseline_progress": progress,
        "health_status": health_status,
        "fixed_status": latest["fixed_state"] if latest else "No data",
        "trend": _compute_trend(evaluated),
        "is_stale": is_stale,
        "current_reading": None if is_stale else latest,
        "last_valid_reading": latest,
        "last_valid_timestamp": latest["timestamp"] if latest else None,
        "data_source": latest["source"] if latest else "none",
        "readings_count": len(readings),
        "device": primary_device,
        "device_status": primary_device["status"] if primary_device else "No data received",
        "active_alerts_count": len(active_alerts),
        "recent_alerts": alerts[:5],
    }


@router.get("/overview")
def get_overview(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    child_ids = _visible_child_ids(user)
    children_summaries = [_build_child_summary(cid) for cid in child_ids]

    allowed = authorized_child_ids(user)
    devices = db.list_devices(child_ids=allowed)
    alerts = db.list_alerts(child_ids=allowed, limit=200)

    online_devices = sum(1 for d in devices if d["status"] == "Connected")
    stale_devices = sum(1 for d in devices if d["status"] == "Stale data")
    offline_devices = sum(
        1 for d in devices if d["status"] in {"Disconnected", "No data received"}
    )
    active_alerts = sum(1 for a in alerts if a["status"] == "active")
    acknowledged_alerts = sum(1 for a in alerts if a["status"] == "acknowledged")

    cutoff_24h = datetime.now(timezone.utc) - timedelta(hours=24)
    recent_readings_count = 0
    recent_feed: list[dict[str, Any]] = []
    for summary in children_summaries:
        cid = summary["child_id"]
        for row in db.list_live_readings(cid):
            if datetime.fromisoformat(row["timestamp"]) >= cutoff_24h:
                recent_readings_count += 1
        if summary["last_valid_reading"] is not None:
            recent_feed.append(
                {
                    "child_id": cid,
                    "display_name": summary["display_name"],
                    "temperature_c": summary["last_valid_reading"]["temperature_c"],
                    "timestamp": summary["last_valid_timestamp"],
                    "source": summary["data_source"],
                    "health_status": summary["health_status"],
                    "device_status": summary["device_status"],
                    "is_stale": summary["is_stale"],
                }
            )

    recent_feed.sort(key=lambda item: item["timestamp"] or "", reverse=True)

    return {
        "total_children": len(child_ids),
        "active_monitoring_devices": len(devices),
        "online_devices": online_devices,
        "stale_devices": stale_devices,
        "offline_devices": offline_devices,
        "active_alerts": active_alerts,
        "acknowledged_alerts": acknowledged_alerts,
        "recent_readings_count": recent_readings_count,
        "recent_readings": recent_feed,
        "children": children_summaries,
        "ws_connections": ws_manager.active_connection_count(),
    }


@router.get("/children")
def list_children(user: dict[str, Any] = Depends(get_current_user)) -> list[dict[str, Any]]:
    return [_build_child_summary(cid) for cid in _visible_child_ids(user)]


@router.post("/children", status_code=status.HTTP_201_CREATED)
def create_or_link_child(
    payload: ChildProfileCreate,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    db.upsert_child_profile(
        child_id=payload.child_id,
        display_name=payload.display_name,
        age_months=payload.age_months,
        notes=payload.notes,
        avatar_color=payload.avatar_color,
    )
    db.link_parent_child(
        parent_id=int(user["id"]),
        child_id=payload.child_id,
        relationship=payload.relationship,
    )
    return _build_child_summary(payload.child_id)


@router.get("/children/{child_id}")
def get_child_detail(
    child_id: str,
    days: int = Query(default=30, ge=1, le=365),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    _validate_child_id(child_id)
    require_child_access(child_id, user)
    summary = _build_child_summary(child_id)
    readings = db.list_live_readings(child_id)
    model = _models().get(child_id)
    evaluated = _evaluations(readings, model)
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    history = [
        item
        for item in evaluated
        if datetime.fromisoformat(item["timestamp"]) >= cutoff
    ]
    return {
        **summary,
        "readings": history,
        "guardians": db.list_parent_links_for_child(child_id),
        "alerts": db.list_alerts(child_id=child_id, limit=100),
        "devices": db.list_devices(child_id=child_id),
    }


@router.patch("/children/{child_id}")
def update_child_profile(
    child_id: str,
    payload: ChildProfileUpdate,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    _validate_child_id(child_id)
    require_child_access(child_id, user)
    db.upsert_child_profile(
        child_id=child_id,
        display_name=payload.display_name,
        age_months=payload.age_months,
        notes=payload.notes,
        avatar_color=payload.avatar_color or "#0E6B7A",
    )
    return _build_child_summary(child_id)


@router.post("/children/{child_id}/parents")
def add_child_guardian(
    child_id: str,
    payload: LinkGuardianRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    _validate_child_id(child_id)
    require_child_access(child_id, user)
    target_user = db.get_user_by_email(payload.email)
    if target_user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No user account found with that email address.",
        )
    db.link_parent_child(
        parent_id=int(target_user["id"]),
        child_id=child_id,
        relationship=payload.relationship,
    )
    return {
        "child_id": child_id,
        "guardians": db.list_parent_links_for_child(child_id),
    }


@router.get("/analytics")
def get_analytics(
    child_id: str = Query(min_length=1, max_length=30, pattern=r"^[A-Za-z0-9_]+$"),
    period: Literal["daily", "weekly", "monthly"] = "daily",
    start_date: str | None = Query(default=None),
    end_date: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    require_child_access(child_id, user)
    readings = db.list_live_readings(child_id)
    model = _models().get(child_id)
    evaluated = _evaluations(readings, model)

    start_dt = (
        datetime.fromisoformat(start_date.replace("Z", "+00:00"))
        if start_date
        else None
    )
    end_dt = (
        datetime.fromisoformat(end_date.replace("Z", "+00:00"))
        if end_date
        else None
    )
    if start_dt and start_dt.tzinfo is None:
        start_dt = start_dt.replace(tzinfo=timezone.utc)
    if end_dt and end_dt.tzinfo is None:
        end_dt = end_dt.replace(tzinfo=timezone.utc)

    filtered = []
    for item in evaluated:
        ts = datetime.fromisoformat(item["timestamp"])
        if start_dt and ts < start_dt:
            continue
        if end_dt and ts > end_dt:
            continue
        filtered.append(item)

    alerts = [
        a
        for a in db.list_alerts(child_id=child_id, limit=500)
        if (not start_dt or datetime.fromisoformat(a["timestamp"]) >= start_dt)
        and (not end_dt or datetime.fromisoformat(a["timestamp"]) <= end_dt)
    ]

    def bucket_key(ts_str: str) -> str:
        dt = datetime.fromisoformat(ts_str)
        if period == "monthly":
            return dt.strftime("%Y-%m")
        if period == "weekly":
            iso_year, iso_week, _ = dt.isocalendar()
            return f"{iso_year}-W{iso_week:02d}"
        return dt.strftime("%Y-%m-%d")

    trend_groups: dict[str, list[float]] = defaultdict(list)
    status_counts: Counter[str] = Counter()
    reading_freq: Counter[str] = Counter()
    alert_freq: Counter[str] = Counter()

    for item in filtered:
        key = bucket_key(item["timestamp"])
        trend_groups[key].append(float(item["temperature_c"]))
        status_counts[str(item["personalized_state"])] += 1
        reading_freq[key] += 1

    for alert in alerts:
        alert_freq[bucket_key(alert["timestamp"])] += 1

    buckets = sorted(set(trend_groups.keys()) | set(alert_freq.keys()))
    trends = []
    for bucket in buckets:
        vals = trend_groups.get(bucket, [])
        trends.append(
            {
                "bucket": bucket,
                "avg_temp": round(sum(vals) / len(vals), 2) if vals else None,
                "min_temp": round(min(vals), 2) if vals else None,
                "max_temp": round(max(vals), 2) if vals else None,
                "reading_count": reading_freq.get(bucket, 0),
                "alert_count": alert_freq.get(bucket, 0),
            }
        )

    return {
        "child_id": child_id,
        "period": period,
        "total_readings": len(filtered),
        "total_alerts": len(alerts),
        "trends": trends,
        "status_distribution": dict(status_counts),
        "data_sources": sorted({str(item["source"]) for item in filtered}),
    }


@router.get("/alerts")
def list_platform_alerts(
    child_id: str | None = Query(default=None, pattern=r"^[A-Za-z0-9_]{1,30}$"),
    status_filter: Literal["active", "acknowledged", "resolved"] | None = Query(
        default=None, alias="status"
    ),
    limit: int = Query(default=100, ge=1, le=500),
    user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    if child_id is not None:
        require_child_access(child_id, user)
        return db.list_alerts(
            child_id=child_id, limit=limit, status_filter=status_filter
        )
    return db.list_alerts(
        child_ids=authorized_child_ids(user),
        limit=limit,
        status_filter=status_filter,
    )


@router.post("/alerts/{alert_id}/acknowledge")
def acknowledge_platform_alert(
    alert_id: int,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    existing = db.get_alert_by_id(alert_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Alert not found.")
    require_child_access(existing["child_id"], user)
    updated = db.acknowledge_alert(alert_id, int(user["id"]))
    assert updated is not None
    ws_manager.emit_sync(
        event_type="alert.updated",
        child_id=updated["child_id"],
        payload=updated,
        dedup_key=f"alert_ack:{alert_id}:{updated['status']}",
    )
    return updated


@router.post("/alerts/{alert_id}/resolve")
def resolve_platform_alert(
    alert_id: int,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    existing = db.get_alert_by_id(alert_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Alert not found.")
    require_child_access(existing["child_id"], user)
    updated = db.resolve_alert(alert_id, int(user["id"]))
    assert updated is not None
    ws_manager.emit_sync(
        event_type="alert.updated",
        child_id=updated["child_id"],
        payload=updated,
        dedup_key=f"alert_res:{alert_id}:{updated['status']}",
    )
    return updated


@router.get("/devices")
def list_platform_devices(
    child_id: str | None = Query(default=None, pattern=r"^[A-Za-z0-9_]{1,30}$"),
    user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    if child_id is not None:
        require_child_access(child_id, user)
        return db.list_devices(child_id=child_id)
    return db.list_devices(child_ids=authorized_child_ids(user))


@router.post("/devices", status_code=status.HTTP_201_CREATED)
def register_platform_device(
    payload: DeviceRegisterRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if payload.child_id is not None:
        require_child_access(payload.child_id, user)
    device = db.upsert_device(
        device_id=payload.device_id,
        child_id=payload.child_id,
        label=payload.label,
        device_type=payload.device_type,
        offline_timeout_seconds=payload.offline_timeout_seconds,
        stale_timeout_seconds=payload.stale_timeout_seconds,
    )
    ws_manager.emit_sync(
        event_type="device.updated",
        child_id=device["child_id"],
        payload=device,
    )
    return device


@router.patch("/devices/{device_id}")
def update_platform_device(
    device_id: str,
    payload: DevicePatchRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    existing = db.get_device(device_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Device not found.")
    if existing.get("child_id"):
        require_child_access(str(existing["child_id"]), user)
    if payload.child_id is not None:
        require_child_access(payload.child_id, user)
    device = db.upsert_device(
        device_id=device_id,
        child_id=payload.child_id if payload.child_id is not None else existing["child_id"],
        label=payload.label or existing["label"],
        device_type=existing["device_type"],
        offline_timeout_seconds=(
            payload.offline_timeout_seconds
            if payload.offline_timeout_seconds is not None
            else int(existing["offline_timeout_seconds"])
        ),
        stale_timeout_seconds=(
            payload.stale_timeout_seconds
            if payload.stale_timeout_seconds is not None
            else int(existing["stale_timeout_seconds"])
        ),
    )
    ws_manager.emit_sync(
        event_type="device.updated",
        child_id=device["child_id"],
        payload=device,
    )
    return device


@router.post("/devices/{device_id}/heartbeat")
def device_heartbeat(
    device_id: str,
    payload: DeviceHeartbeatRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    existing = db.get_device(device_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Device not found.")
    if existing.get("child_id"):
        require_child_access(str(existing["child_id"]), user)
    if payload.sensor_error:
        db.log_data_quality_event(
            child_id=existing.get("child_id"),
            device_id=device_id,
            source="device",
            event_type="sensor_error",
            detail=payload.sensor_error,
        )
    device = db.record_device_heartbeat(
        device_id=device_id,
        sensor_error=payload.sensor_error,
    )
    assert device is not None
    ws_manager.emit_sync(
        event_type="device.updated",
        child_id=device.get("child_id"),
        payload=device,
    )
    return device


@router.post("/notifications/tokens")
def register_notification_token(
    payload: PlatformTokenRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if payload.child_id is not None:
        require_child_access(payload.child_id, user)
    record = db.register_fcm_token(
        token=payload.token,
        child_id=payload.child_id,
        user_id=int(user["id"]),
        platform=payload.platform,
        device_label=payload.device_label,
    )
    return {"registered": True, "token_record": record}


@router.delete("/notifications/tokens")
def delete_notification_token(
    payload: PlatformTokenDeleteRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    deleted = db.remove_fcm_token(
        token=payload.token,
        user_id=int(user["id"]),
        child_id=payload.child_id,
    )
    return {"deleted": deleted}


@router.get("/notifications/tokens")
def list_my_notification_tokens(
    user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    return db.list_user_fcm_tokens(int(user["id"]))


@router.get("/notifications/history")
def list_notification_history(
    child_id: str | None = Query(default=None, pattern=r"^[A-Za-z0-9_]{1,30}$"),
    limit: int = Query(default=100, ge=1, le=500),
    user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    if child_id is not None:
        require_child_access(child_id, user)
        return db.list_notification_logs(child_id=child_id, limit=limit)
    return db.list_notification_logs(
        child_ids=authorized_child_ids(user),
        limit=limit,
    )


@router.get("/data-quality")
def get_data_quality(
    child_id: str | None = Query(default=None, pattern=r"^[A-Za-z0-9_]{1,30}$"),
    limit: int = Query(default=100, ge=1, le=500),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if child_id is not None:
        require_child_access(child_id, user)
        child_ids = [child_id]
        events = db.list_data_quality_events(child_id=child_id, limit=limit)
    else:
        child_ids = _visible_child_ids(user)
        events = db.list_data_quality_events(
            child_ids=authorized_child_ids(user), limit=limit
        )

    counts: Counter[str] = Counter(event["event_type"] for event in events)
    stale_count = 0
    sources: Counter[str] = Counter()
    recent_timestamps: list[dict[str, Any]] = []
    now = datetime.now(timezone.utc)
    for cid in child_ids:
        readings = db.list_live_readings(cid)
        for row in readings[-5:]:
            recent_timestamps.append(
                {
                    "child_id": cid,
                    "timestamp": row["timestamp"],
                    "source": row["source"],
                    "temperature_c": row["temperature_c"],
                    "quality": row.get("data_quality", "valid"),
                }
            )
        for row in readings:
            sources[str(row["source"])] += 1
        if readings:
            latest_ts = datetime.fromisoformat(readings[-1]["timestamp"])
            if (now - latest_ts).total_seconds() > db.DEFAULT_STALE_TIMEOUT_SECONDS:
                stale_count += 1

    recent_timestamps.sort(key=lambda item: item["timestamp"], reverse=True)
    return {
        "summary": {
            "missing_readings": counts.get("missing_gap", 0),
            "invalid_readings": counts.get("invalid_reading", 0),
            "duplicate_readings": counts.get("duplicate_reading", 0),
            "stale_readings": stale_count + counts.get("stale_reading", 0),
            "sensor_errors": counts.get("sensor_error", 0),
        },
        "sources": dict(sources),
        "recent_readings": recent_timestamps[:25],
        "events": events,
    }


@router.get("/widget/summary")
def get_widget_summary(
    child_id: str | None = Query(default=None, pattern=r"^[A-Za-z0-9_]{1,30}$"),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    from backend.prediction import predict_for_child
    from backend.simulation_engine import engine as sim_engine

    if child_id is not None:
        require_child_access(child_id, user)
        target_ids = [child_id]
    else:
        target_ids = _visible_child_ids(user)

    items = []
    total_active_alerts = 0
    for cid in target_ids:
        summary = _build_child_summary(cid)
        last_valid = summary["last_valid_reading"]
        pred = predict_for_child(cid, horizon_hours=12)
        total_active_alerts += int(summary["active_alerts_count"])
        pred_summary = (
            f"{pred['risk_percent']:.0f}% ({pred['risk_category']}) in {pred['horizon_hours']}h"
            if pred.get("risk_percent") is not None
            else "Insufficient data"
        )
        items.append(
            {
                "child_id": cid,
                "display_name": summary["display_name"],
                "avatar_color": summary["avatar_color"],
                "temperature_c": last_valid["temperature_c"] if last_valid else None,
                "is_current": not summary["is_stale"] and last_valid is not None,
                "is_stale": summary["is_stale"],
                "is_offline": summary["device_status"] in {"Disconnected", "No data received"},
                "health_status": summary["health_status"],
                "trend": summary["trend"],
                "device_status": summary["device_status"],
                "last_updated": summary["last_valid_timestamp"],
                "data_source": summary["data_source"],
                "active_alerts_count": summary["active_alerts_count"],
                "fever_risk": pred.get("estimated_risk"),
                "risk_percent": pred.get("risk_percent"),
                "risk_category": pred.get("risk_category", "Insufficient data"),
                "forecast_horizon_hours": pred.get("horizon_hours", 12),
                "prediction_summary": pred_summary,
            }
        )

    with_temp = [item for item in items if item["temperature_c"] is not None]
    highest_temp_child = (
        max(with_temp, key=lambda item: float(item["temperature_c"])) if with_temp else None
    )
    with_risk = [item for item in items if item["fever_risk"] is not None]
    highest_risk_child = (
        max(with_risk, key=lambda item: float(item["fever_risk"])) if with_risk else None
    )

    overall_status = "Normal"
    if any(item["health_status"] == "Fever" for item in items):
        overall_status = "Fever"
    elif any(item["health_status"] == "Watch" for item in items):
        overall_status = "Watch"
    elif not items:
        overall_status = "No data"

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "simulation_active": sim_engine.running and not sim_engine.paused,
        "overall_status": overall_status,
        "total_children": len(items),
        "total_active_alerts": total_active_alerts,
        "highest_temp_child": highest_temp_child,
        "highest_risk_child": highest_risk_child,
        "children": items,
    }
