"""Unified background real-time simulation engine driven by the 10-child cohort."""

from __future__ import annotations

import asyncio
import json
import os
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend import db, live
from backend.advice import generate_advice
from backend.security import get_current_user, get_optional_user
from backend.ws import manager as ws_manager
from baseline.baseline import predict
from detector.live_detector import evaluate_readings


PROJECT_ROOT = Path(__file__).resolve().parent.parent
CHILDREN_CSV = PROJECT_ROOT / "data" / "children.csv"
DETECTIONS_CSV = PROJECT_ROOT / "data" / "detections.csv"
MODELS_JSON = PROJECT_ROOT / "baseline" / "models.json"

router = APIRouter(prefix="/api/simulation", tags=["simulation"])


class SpeedRequest(BaseModel):
    speed: float = Field(ge=0.25, le=20.0)


class StepRequest(BaseModel):
    steps: int = Field(default=1, ge=1, le=200)


class JumpRequest(BaseModel):
    target: Literal["start", "first_fever"] | int


def _transitioned(previous: str, current: str) -> bool:
    return current in {"Watch", "Fever"} and (
        previous in {"Learning", "Normal"}
        or (previous == "Watch" and current == "Fever")
    )


class SimulationEngine:
    """Replays and extends the 10-child dataset continuously in the backend."""

    def __init__(self) -> None:
        self.running: bool = False
        self.paused: bool = False
        self.speed: float = float(os.getenv("SIMULATION_SPEED", "2.0"))
        self._base_tick_seconds: float = float(os.getenv("SIMULATION_BASE_TICK_SECONDS", "10.0"))
        self.cursor: int = 0
        self.ticks_processed: int = 0
        self.last_tick_at: str | None = None
        self.mode: str = "historical_replay"
        self.alerts_generated: int = 0
        self._task: asyncio.Task | None = None
        self._lock = asyncio.Lock()
        self._sync_lock = threading.RLock()
        self._rng = np.random.default_rng(42)

        self._timestamps: list[str] = []
        self._by_slot: dict[str, dict[str, dict[str, Any]]] = {}
        self._models: dict[str, dict[str, float | int]] = {}
        self._last_states: dict[str, dict[str, str]] = {}
        self._last_temps: dict[str, float] = {}
        self._last_wall_ts: datetime | None = None
        self._loaded: bool = False

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        if not DETECTIONS_CSV.is_file() or not MODELS_JSON.is_file():
            return

        self._models = json.loads(MODELS_JSON.read_text(encoding="utf-8"))
        detections = pd.read_csv(DETECTIONS_CSV)
        detections["parsed_ts"] = pd.to_datetime(detections["timestamp"])
        detections = detections.sort_values(["parsed_ts", "child_id"]).reset_index(drop=True)

        children_df = (
            pd.read_csv(CHILDREN_CSV)[["child_id", "timestamp", "sleep_flag"]]
            if CHILDREN_CSV.is_file()
            else None
        )
        if children_df is not None:
            children_df["parsed_ts"] = pd.to_datetime(children_df["timestamp"])
            detections = detections.merge(
                children_df[["child_id", "parsed_ts", "sleep_flag"]],
                on=["child_id", "parsed_ts"],
                how="left",
            )
        else:
            detections["sleep_flag"] = 0
        detections["sleep_flag"] = detections["sleep_flag"].fillna(0).astype(int)

        for child_id, group in detections.groupby("child_id", sort=False):
            model = self._models.get(str(child_id))
            if model is not None:
                temp_frame = pd.DataFrame(
                    {
                        "timestamp": group["parsed_ts"],
                        "sleep_flag": group["sleep_flag"],
                    },
                    index=group.index,
                )
                detections.loc[group.index, "expected_temp"] = predict(model, temp_frame)
            else:
                detections.loc[group.index, "expected_temp"] = group["temperature_c"]

        slots: dict[str, dict[str, dict[str, Any]]] = {}
        for row in detections.itertuples(index=False):
            ts_str = row.parsed_ts.isoformat()
            cid = str(row.child_id)
            slots.setdefault(ts_str, {})[cid] = {
                "child_id": cid,
                "sim_timestamp": ts_str,
                "temperature_c": float(row.temperature_c),
                "expected_temp": float(row.expected_temp),
                "personalized_score": float(row.personalized_score),
                "fixed_state": str(row.fixed_state),
                "personalized_state": str(row.personalized_state),
                "fever_label": int(row.fever_label),
                "sleep_flag": int(row.sleep_flag),
            }

        self._timestamps = sorted(slots.keys())
        self._by_slot = slots
        self._loaded = True

    def seed_cohort_profiles_and_models(self) -> None:
        self._ensure_loaded()
        if not self._models:
            return

        live_models = live._models()
        changed = False
        for child_id, model in self._models.items():
            idx = child_id.split("_")[-1]
            display_name = f"Child {idx}" if idx.isdigit() else child_id
            db.upsert_child_profile(
                child_id=child_id,
                display_name=display_name,
                is_simulated=True,
            )
            db.upsert_device(
                device_id=f"sim_device_{child_id}",
                child_id=child_id,
                label=f"Simulated Sensor ({display_name})",
                device_type="simulator",
                offline_timeout_seconds=300,
                stale_timeout_seconds=120,
            )
            if child_id not in live_models:
                live_models[child_id] = model
                changed = True
        if changed:
            live._save_models(live_models)

    def _next_wall_timestamp(self) -> datetime:
        now = datetime.now(timezone.utc)
        if self._last_wall_ts is not None and now <= self._last_wall_ts:
            now = self._last_wall_ts + timedelta(milliseconds=10)
        self._last_wall_ts = now
        return now

    def _generate_sequential_row(self, child_id: str, sim_ts: datetime) -> dict[str, Any]:
        model = self._models[child_id]
        hour = sim_ts.hour + sim_ts.minute / 60.0
        sleep_flag = 1 if (hour >= 21 or hour < 7) else 0
        expected = float(
            model["a"]
            + model["b"] * np.sin(2 * np.pi * hour / 24.0)
            + model["c"] * np.cos(2 * np.pi * hour / 24.0)
            + model["d"] * sleep_flag
        )
        prev_temp = self._last_temps.get(child_id, expected)
        prev_dev = prev_temp - expected
        noise = float(self._rng.normal(0.0, float(model["residual_sd"]) * 0.85))
        temp = round(float(np.clip(expected + 0.55 * prev_dev + noise, 34.5, 41.5)), 3)

        history = db.list_live_readings_tail(child_id, limit=12)
        eval_rows = history + [
            {
                "child_id": child_id,
                "timestamp": sim_ts.isoformat(timespec="microseconds"),
                "temperature_c": temp,
                "source": "simulation",
                "note": None,
            }
        ]
        evaluated = evaluate_readings(
            live._frame(eval_rows), model, live.LIVE_MAX_GAP_HOURS
        )
        latest = evaluated[-1]
        return {
            "child_id": child_id,
            "sim_timestamp": sim_ts.isoformat(),
            "temperature_c": temp,
            "expected_temp": float(latest["expected_temp"]),
            "personalized_score": float(latest["z"]),
            "fixed_state": "Fever" if temp >= 38.0 else "Normal",
            "personalized_state": str(latest["personalized_state"]),
            "fever_label": 0,
            "sleep_flag": sleep_flag,
        }

    def step_once(self) -> dict[str, Any]:
        with self._sync_lock:
            return self._step_once_locked()

    def _step_once_locked(self) -> dict[str, Any]:
        self._ensure_loaded()
        if not self._timestamps:
            return {"stepped": False, "reason": "Simulation data files are missing."}

        self.seed_cohort_profiles_and_models()
        wall_ts = self._next_wall_timestamp()
        slot_children: dict[str, dict[str, Any]]

        if self.cursor < len(self._timestamps):
            self.mode = "historical_replay"
            slot_key = self._timestamps[self.cursor]
            slot_children = self._by_slot[slot_key]
        else:
            self.mode = "sequential_synthetic"
            offset_slots = self.cursor - len(self._timestamps) + 1
            base_last = pd.Timestamp(self._timestamps[-1]).to_pydatetime().replace(
                tzinfo=timezone.utc
            )
            sim_dt = base_last + timedelta(minutes=30 * offset_slots)
            slot_key = sim_dt.isoformat()
            slot_children = {
                cid: self._generate_sequential_row(cid, sim_dt)
                for cid in sorted(self._models.keys())
            }

        step_results: list[dict[str, Any]] = []
        alerts_this_tick: list[dict[str, Any]] = []

        from backend.main import AlertRequest, deliver_alert

        for idx, (child_id, row) in enumerate(sorted(slot_children.items())):
            reading_ts = (wall_ts + timedelta(microseconds=idx)).isoformat(
                timespec="microseconds"
            )
            device_id = f"sim_device_{child_id}"
            saved = db.save_live_reading(
                child_id=child_id,
                timestamp=reading_ts,
                temperature_c=row["temperature_c"],
                source="simulation",
                note=f"sim_slot={row['sim_timestamp']};mode={self.mode}",
                device_id=device_id,
                dedup_minutes=0,
            )
            if saved is None:
                continue

            device_record = db.record_device_reading(
                device_id=device_id,
                child_id=child_id,
                timestamp=reading_ts,
                temperature_c=row["temperature_c"],
                source="simulation",
            )
            ws_manager.emit_sync(
                event_type="device.updated",
                child_id=child_id,
                payload=device_record,
            )

            prev = self._last_states.get(
                child_id, {"fixed_state": "Normal", "personalized_state": "Normal"}
            )
            prev_temp = self._last_temps.get(child_id, row["temperature_c"])
            trend = (
                "rising"
                if row["temperature_c"] > prev_temp + 0.1
                else "falling"
                if row["temperature_c"] < prev_temp - 0.1
                else "steady"
            )
            self._last_temps[child_id] = row["temperature_c"]
            self._last_states[child_id] = {
                "fixed_state": row["fixed_state"],
                "personalized_state": row["personalized_state"],
            }

            model = self._models.get(child_id, {})
            residual_sd = float(model.get("residual_sd", 0.1))
            personalized_limit = float(row["expected_temp"]) + max(2.0 * residual_sd, 0.4)
            evaluation = {
                **saved,
                "fixed_state": row["fixed_state"],
                "personalized_state": row["personalized_state"],
                "expected_temp": row["expected_temp"],
                "z": row["personalized_score"],
                "personalized_limit": personalized_limit,
                "trend": trend,
            }

            if (
                prev["personalized_state"] != row["personalized_state"]
                or prev["fixed_state"] != row["fixed_state"]
            ):
                ws_manager.emit_sync(
                    event_type="status.changed",
                    child_id=child_id,
                    payload={
                        "child_id": child_id,
                        "previous_personalized_state": prev["personalized_state"],
                        "personalized_state": row["personalized_state"],
                        "previous_fixed_state": prev["fixed_state"],
                        "fixed_state": row["fixed_state"],
                        "temperature_c": row["temperature_c"],
                        "timestamp": reading_ts,
                        "source": "simulation",
                    },
                )

            transitions = (
                ("personalized_state", "Watch", "Personalized"),
                ("personalized_state", "Fever", "Personalized"),
                ("fixed_state", "Fever", "Fixed 38 C"),
            )
            emitted_levels: set[str] = set()
            for field, level, detector in transitions:
                if (
                    row[field] == level
                    and _transitioned(prev[field], row[field])
                    and level not in emitted_levels
                ):
                    hour = pd.Timestamp(row["sim_timestamp"]).hour
                    time_of_day = (
                        "morning"
                        if hour < 12
                        else "afternoon"
                        if hour < 18
                        else "evening"
                    )
                    advice = generate_advice(
                        level=level,
                        temperature=row["temperature_c"],
                        expected_temp=row["expected_temp"],
                        deviation=row["temperature_c"] - row["expected_temp"],
                        time_of_day=time_of_day,
                        trend=trend,
                    )
                    delivery, alert_id = deliver_alert(
                        AlertRequest(
                            child_id=child_id,
                            level=level,
                            temperature=row["temperature_c"],
                            message=advice["text"],
                            timestamp=reading_ts,
                            data_source="simulation",
                        )
                    )
                    db.save_live_alert(
                        alert_id=alert_id,
                        child_id=child_id,
                        level=level,
                        temperature=row["temperature_c"],
                        message=advice["text"],
                        timestamp=reading_ts,
                        detector=detector,
                        sent=bool(delivery["sent"]),
                        delivery=str(delivery["reason"]),
                    )
                    alerts_this_tick.append(
                        {
                            "alert_id": alert_id,
                            "child_id": child_id,
                            "level": level,
                            "detector": detector,
                            "temperature": row["temperature_c"],
                            "sent": bool(delivery["sent"]),
                            "delivery": str(delivery["reason"]),
                        }
                    )
                    emitted_levels.add(level)
                    self.alerts_generated += 1

            ws_manager.emit_sync(
                event_type="reading.created",
                child_id=child_id,
                payload={
                    "reading": saved,
                    "evaluation": evaluation,
                    "baseline_status": "ready",
                    "device": device_record,
                    "simulated": True,
                },
                dedup_key=f"sim_reading:{saved['id']}",
            )
            step_results.append(
                {
                    "child_id": child_id,
                    "temperature_c": row["temperature_c"],
                    "personalized_state": row["personalized_state"],
                    "fixed_state": row["fixed_state"],
                }
            )

        self.cursor += 1
        self.ticks_processed += 1
        self.last_tick_at = wall_ts.isoformat(timespec="seconds")

        ws_manager.emit_sync(
            event_type="simulation.tick",
            child_id=None,
            payload=self.status(),
        )
        return {
            "stepped": True,
            "slot": slot_key,
            "cursor": self.cursor,
            "ticks_processed": self.ticks_processed,
            "children_updated": len(step_results),
            "alerts_triggered": alerts_this_tick,
        }

    def jump(self, target: Literal["start", "first_fever"] | int) -> dict[str, Any]:
        with self._sync_lock:
            self._ensure_loaded()
            if not self._timestamps:
                return self.status()
            if target == "start":
                self.cursor = 0
            elif target == "first_fever":
                # Jump just 2 slots prior to the first Watch/Fever transition across any child
                # and hold in paused state so users can inspect or Step +1 across the transition.
                found_idx = 0
                for idx, ts in enumerate(self._timestamps):
                    slot = self._by_slot[ts]
                    if any(
                        item["personalized_state"] in {"Watch", "Fever"}
                        for item in slot.values()
                    ):
                        found_idx = max(0, idx - 2)
                        break
                self.cursor = found_idx
                if self.running:
                    self.paused = True
            elif isinstance(target, int):
                # Interpret integer 8..30 as replay day number
                day_offset = max(0, min(22, target - 8))
                self.cursor = min(len(self._timestamps) - 1, day_offset * 48)
                if self.running:
                    self.paused = True
            self._last_states.clear()
            return self.status()

    def reset(self) -> dict[str, Any]:
        with self._sync_lock:
            self.paused = False
            self.cursor = 0
            self.ticks_processed = 0
            self.alerts_generated = 0
            self.last_tick_at = None
            self._last_states.clear()
            self._last_temps.clear()
            self.mode = "historical_replay"
            return self.status()

    def status(self) -> dict[str, Any]:
        self._ensure_loaded()
        current_slot = (
            self._timestamps[min(self.cursor, len(self._timestamps) - 1)]
            if self._timestamps
            else None
        )
        return {
            "simulated": True,
            "data_source": "simulation",
            "running": self.running,
            "paused": self.paused,
            "speed": self.speed,
            "tick_interval_seconds": round(max(0.5, self._base_tick_seconds / max(self.speed, 0.25)), 2),
            "cursor": self.cursor,
            "total_replay_slots": len(self._timestamps),
            "current_sim_slot": current_slot,
            "ticks_processed": self.ticks_processed,
            "alerts_generated": self.alerts_generated,
            "last_tick_at": self.last_tick_at,
            "mode": self.mode,
            "cohort_size": len(self._models),
        }

    async def _loop(self) -> None:
        while self.running:
            try:
                if not self.paused:
                    async with self._lock:
                        await asyncio.to_thread(self.step_once)
            except asyncio.CancelledError:
                raise
            except Exception:
                # Keep background simulator resilient; transient errors don't crash lifespan loop.
                pass
            interval = max(0.5, self._base_tick_seconds / max(self.speed, 0.25))
            await asyncio.sleep(interval)

    def start_background(self) -> None:
        self._ensure_loaded()
        self.seed_cohort_profiles_and_models()
        self.paused = False
        if self._task is not None and not self._task.done():
            self.running = True
            return
        self.running = True
        try:
            loop = asyncio.get_running_loop()
            self._task = loop.create_task(self._loop())
        except RuntimeError:
            # No running event loop (e.g. unit test outside lifespan).
            pass

    async def stop_background(self) -> None:
        self.running = False
        self.paused = False
        if self._task is not None and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None


engine = SimulationEngine()


def _emit_status_tick() -> dict[str, Any]:
    st = engine.status()
    ws_manager.emit_sync(
        event_type="simulation.tick",
        child_id=None,
        payload=st,
    )
    return st


@router.get("/status")
def get_simulation_status(_: dict[str, Any] | None = Depends(get_optional_user)) -> dict[str, Any]:
    return engine.status()


@router.post("/start")
def start_simulation(_: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    engine.start_background()
    if engine.ticks_processed == 0:
        engine.step_once()
        return engine.status()
    return _emit_status_tick()


@router.post("/pause")
def pause_simulation(_: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    engine.paused = True
    return _emit_status_tick()


@router.post("/resume")
def resume_simulation(_: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if not engine.running:
        engine.start_background()
    engine.paused = False
    return _emit_status_tick()


@router.post("/stop")
async def stop_simulation(_: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    await engine.stop_background()
    return _emit_status_tick()


@router.post("/step")
def step_simulation(
    payload: StepRequest,
    _: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if engine.running and not engine.paused:
        raise HTTPException(
            status_code=409,
            detail="Pause simulation before stepping manually.",
        )
    engine._ensure_loaded()
    engine.seed_cohort_profiles_and_models()
    last_result: dict[str, Any] = {}
    for _ in range(payload.steps):
        last_result = engine.step_once()
    return {"status": engine.status(), "last_step": last_result}


@router.post("/reset")
async def reset_simulation(_: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    await engine.stop_background()
    engine.reset()
    return _emit_status_tick()


@router.post("/speed")
def set_simulation_speed(
    payload: SpeedRequest,
    _: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    engine.speed = payload.speed
    return _emit_status_tick()


@router.post("/jump")
def jump_simulation(
    payload: JumpRequest,
    _: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    engine.jump(payload.target)
    return _emit_status_tick()
