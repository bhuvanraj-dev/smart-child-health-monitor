"""Read-only API for the simulated dashboard data."""

from functools import lru_cache
from pathlib import Path
from typing import Any

import pandas as pd
from fastapi import APIRouter, HTTPException, Query

from baseline.baseline import predict
from backend.advice import generate_advice
from detector.messages import build_message
from detector.personalized_detector import (
    CONSECUTIVE,
    FEVER_MIN_DEV,
    FEVER_Z,
    RISE_HOURS,
    RISE_THRESHOLD,
    WATCH_MIN_DEV,
    WATCH_Z,
)


PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
DETECTIONS_PATH = DATA_DIR / "detections.csv"
CHILDREN_PATH = DATA_DIR / "children.csv"
MODELS_PATH = PROJECT_ROOT / "baseline" / "models.json"
RESULTS_PATH = DATA_DIR / "results.csv"
PER_CHILD_RESULTS_PATH = DATA_DIR / "results_per_child.csv"
MIN_REPLAY_DAY = 8
MAX_REPLAY_DAY = 30

router = APIRouter()


@lru_cache(maxsize=None)
def _read_csv(path: str, script: str) -> pd.DataFrame:
    if not Path(path).is_file():
        raise FileNotFoundError(f"Required data file {path} is missing. Run `{script}`.")
    columns = pd.read_csv(path, nrows=0).columns
    parse_dates = ["timestamp"] if "timestamp" in columns else None
    return pd.read_csv(path, parse_dates=parse_dates)


@lru_cache(maxsize=None)
def _read_models(path: str) -> dict[str, dict[str, float | int]]:
    if not Path(path).is_file():
        raise FileNotFoundError(
            f"Required data file {path} is missing. Run `python baseline/baseline.py`."
        )
    models = pd.read_json(path, orient="index")
    return models.to_dict(orient="index")


def _csv(path: Path, script: str) -> pd.DataFrame:
    try:
        return _read_csv(str(path), script)
    except FileNotFoundError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


def _models() -> dict[str, dict[str, float | int]]:
    try:
        return _read_models(str(MODELS_PATH))
    except FileNotFoundError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


def _records(frame: pd.DataFrame) -> list[dict[str, Any]]:
    return frame.astype(object).where(pd.notna(frame), None).to_dict(orient="records")


def _episode_count(rows: pd.DataFrame) -> int:
    fever = rows["fever_label"].eq(1)
    return int((fever & ~fever.shift(fill_value=False)).sum())


def _fever_episodes(rows: pd.DataFrame) -> list[tuple[pd.Timestamp, pd.Timestamp]]:
    ordered = rows.sort_values("timestamp")
    fever = ordered["fever_label"].eq(1)
    run_ids = fever.ne(fever.shift(fill_value=False)).cumsum()
    return [
        (run["timestamp"].iloc[0], run["timestamp"].iloc[-1])
        for _, run in ordered.loc[fever].groupby(run_ids.loc[fever], sort=False)
    ]


def _day_number(timestamp: pd.Timestamp, evaluation_start: pd.Timestamp) -> int:
    return MIN_REPLAY_DAY + (timestamp.normalize() - evaluation_start).days


def _episode_window(
    episode: tuple[pd.Timestamp, pd.Timestamp],
    days: int,
    last_day: int,
    evaluation_start: pd.Timestamp,
) -> int:
    first_day = _day_number(episode[0], evaluation_start)
    final_day = _day_number(episode[1], evaluation_start)
    latest_start = last_day - days + 1
    if final_day - first_day + 1 > days or latest_start < MIN_REPLAY_DAY:
        raise HTTPException(
            status_code=503,
            detail=f"No {days}-day replay window can contain the selected fever episode.",
        )
    centered_start = (first_day + final_day) // 2 - days // 2
    return min(max(centered_start, MIN_REPLAY_DAY), latest_start)


@router.get("/children")
def get_children() -> list[dict[str, Any]]:
    children = _csv(CHILDREN_PATH, "python data/simulator.py")
    models = _models()
    result = []
    for child_id, rows in children.groupby("child_id", sort=True):
        child_id = str(child_id)
        if child_id not in models:
            raise HTTPException(
                status_code=503,
                detail=f"No baseline model found for {child_id}. Run `python baseline/baseline.py`.",
            )
        rows = rows.sort_values("timestamp")
        healthy = rows.loc[rows["fever_label"].eq(0), "temperature_c"]
        result.append(
            {
                "child_id": child_id,
                "mean_healthy_temp": float(healthy.mean()),
                "fever_episodes": _episode_count(rows),
                "baseline_a": float(models[child_id]["a"]),
                "residual_sd": float(models[child_id]["residual_sd"]),
            }
        )
    return result


@router.get("/readings")
def get_readings(
    child_id: str = Query(pattern=r"^[A-Za-z0-9_]{1,30}$"),
    start_day: int = Query(ge=MIN_REPLAY_DAY, le=MAX_REPLAY_DAY),
    days: int = Query(ge=1, le=14),
) -> dict[str, Any]:
    if start_day + days - 1 > MAX_REPLAY_DAY:
        raise HTTPException(
            status_code=422,
            detail=(
                f"Requested window ends after day {MAX_REPLAY_DAY}; "
                f"start day must be {MIN_REPLAY_DAY}–{MAX_REPLAY_DAY} and window "
                f"must fit entirely within days {MIN_REPLAY_DAY}–{MAX_REPLAY_DAY}."
            ),
        )
    detections = _csv(DETECTIONS_PATH, "python detector/run_detectors.py")
    children = _csv(CHILDREN_PATH, "python data/simulator.py")
    models = _models()
    if child_id not in models:
        raise HTTPException(status_code=404, detail=f"No data found for {child_id}.")

    detected_rows = detections.loc[detections["child_id"].astype(str) == child_id].copy()
    source_rows = children.loc[children["child_id"].astype(str) == child_id].copy()
    if detected_rows.empty or source_rows.empty:
        raise HTTPException(status_code=404, detail=f"No data found for {child_id}.")

    start = source_rows["timestamp"].min().normalize() + pd.Timedelta(days=start_day - 1)
    end = start + pd.Timedelta(days=days)
    detected_rows = detected_rows.loc[
        (detected_rows["timestamp"] >= start) & (detected_rows["timestamp"] < end)
    ].sort_values("timestamp")
    flags = source_rows[["timestamp", "sleep_flag"]]
    rows = detected_rows.merge(flags, on="timestamp", how="left", validate="one_to_one")
    expected = predict(models[child_id], rows)
    residual_sd = float(models[child_id]["residual_sd"])
    rows["expected_temp"] = expected
    rows["z"] = (rows["temperature_c"] - rows["expected_temp"]) / residual_sd

    readings = []
    for row in rows.itertuples(index=False):
        readings.append(
            {
                "timestamp": row.timestamp.isoformat(),
                "temperature_c": float(row.temperature_c),
                "expected_temp": float(row.expected_temp),
                "z": float(row.z),
                "fixed_state": str(row.fixed_state),
                "personalized_state": str(row.personalized_state),
                "fever_label": int(row.fever_label),
            }
        )
    return {
        "child_id": child_id,
        "residual_sd": residual_sd,
        "readings": readings,
    }


@router.get("/demo-presets")
def get_demo_presets() -> dict[str, list[dict[str, str | int]]]:
    detections = _csv(DETECTIONS_PATH, "python detector/run_detectors.py")
    detections = detections.copy()
    detections["timestamp"] = pd.to_datetime(detections["timestamp"])
    if detections.empty:
        raise HTTPException(status_code=503, detail="No detector readings are available.")

    evaluation_start = detections["timestamp"].min().normalize()
    last_day = min(
        MAX_REPLAY_DAY,
        _day_number(detections["timestamp"].max(), evaluation_start),
    )
    if last_day - 7 + 1 < MIN_REPLAY_DAY:
        raise HTTPException(
            status_code=503,
            detail="Not enough evaluation days are available for the demo presets.",
        )
    healthy = detections.loc[detections["fever_label"].eq(0)]
    if healthy.empty:
        raise HTTPException(status_code=503, detail="No healthy evaluation readings are available.")

    healthy_means = healthy.groupby("child_id")["temperature_c"].mean()
    low_child = str(healthy_means.sort_values(kind="stable").index[0])

    false_alarms = healthy.loc[
        healthy["temperature_c"].ge(38.0) & healthy["fixed_state"].eq("Fever")
    ].copy()
    if false_alarms.empty:
        raise HTTPException(
            status_code=503,
            detail="No healthy fixed-detector false alarms are available for a demo preset.",
        )
    high_child_counts = false_alarms.groupby("child_id").size().sort_values(
        ascending=False, kind="stable"
    )
    high_child = str(high_child_counts.index[0])
    false_alarms["day"] = false_alarms["timestamp"].map(
        lambda timestamp: _day_number(timestamp, evaluation_start)
    )
    alarms_by_day = (
        false_alarms.loc[false_alarms["child_id"].astype(str).eq(high_child)]
        .groupby("day")
        .size()
    )
    three_day_latest = last_day - 3 + 1
    false_alarm_window = max(
        range(MIN_REPLAY_DAY, three_day_latest + 1),
        key=lambda start_day: sum(
            int(alarms_by_day.get(day, 0))
            for day in range(start_day, start_day + 3)
        ),
    )

    by_child = {
        str(child_id): rows
        for child_id, rows in detections.groupby("child_id", sort=True)
    }
    low_episodes = _fever_episodes(by_child[low_child])
    if not low_episodes:
        raise HTTPException(
            status_code=503,
            detail=f"No labeled fever episode is available for {low_child}.",
        )
    low_window = _episode_window(low_episodes[0], 3, last_day, evaluation_start)

    typical_child = str(
        (healthy_means - healthy_means.median()).abs().sort_values(kind="stable").index[0]
    )
    typical_episodes = _fever_episodes(by_child[typical_child])
    if not typical_episodes:
        raise HTTPException(
            status_code=503,
            detail=f"No labeled fever episode is available for {typical_child}.",
        )
    typical_episode = max(
        typical_episodes, key=lambda episode: episode[1] - episode[0]
    )
    typical_window = _episode_window(typical_episode, 7, last_day, evaluation_start)

    presets = [
        {
            "label": "High-baseline false alarms — Fixed",
            "child_id": high_child,
            "start_day": false_alarm_window,
            "days": 3,
            "detector": "fixed",
        },
        {
            "label": "Same false-alarm window — Personalized",
            "child_id": high_child,
            "start_day": false_alarm_window,
            "days": 3,
            "detector": "personalized",
        },
        {
            "label": "Lowest healthy mean, first fever — Fixed",
            "child_id": low_child,
            "start_day": low_window,
            "days": 3,
            "detector": "fixed",
        },
        {
            "label": "Lowest healthy mean, first fever — Personalized",
            "child_id": low_child,
            "start_day": low_window,
            "days": 3,
            "detector": "personalized",
        },
        {
            "label": "Typical child, clear fever — Compare",
            "child_id": typical_child,
            "start_day": typical_window,
            "days": 7,
            "detector": "compare",
        },
    ]
    return {"presets": presets}


@router.get("/summary")
def get_summary() -> dict[str, list[dict[str, Any]]]:
    cohort = _csv(RESULTS_PATH, "python detector/metrics.py")
    per_child = _csv(PER_CHILD_RESULTS_PATH, "python detector/metrics.py")
    return {"cohort": _records(cohort), "per_child": _records(per_child)}


@router.get("/message")
def get_message(
    level: str = Query(pattern="^(Watch|Fever)$"),
    temperature: float = Query(),
) -> dict[str, str]:
    return {"message": build_message(level, temperature)}


@router.get("/advice")
def get_advice(
    level: str = Query(pattern="^(Watch|Fever)$"),
    temperature: float = Query(),
    deviation: float | None = Query(default=None),
    expected_temp: float | None = Query(default=None),
    time_of_day: str = Query(default="unspecified"),
    trend: str = Query(default="steady"),
) -> dict:
    if level == "Watch" and not 34 <= temperature <= 42:
        raise HTTPException(status_code=422, detail="temperature must be between 34 C and 42 C.")
    if level == "Fever" and not 34 <= temperature <= 42:
        raise HTTPException(status_code=422, detail="temperature must be between 34 C and 42 C.")
    return generate_advice(
        level,
        temperature,
        expected_temp,
        deviation,
        time_of_day,
        trend,
    )


@router.get("/config/detector")
def get_detector_config() -> dict[str, float | int]:
    return {
        "fixed_threshold_c": 38.0,
        "watch_z": WATCH_Z,
        "watch_min_dev_c": WATCH_MIN_DEV,
        "fever_z": FEVER_Z,
        "fever_min_dev_c": FEVER_MIN_DEV,
        "consecutive_readings": CONSECUTIVE,
        "rise_hours": RISE_HOURS,
        "rise_threshold_c": RISE_THRESHOLD,
    }


@router.get("/results/robustness")
def get_robustness_results() -> dict[str, Any]:
    path = DATA_DIR / "robustness_results.csv"
    if not path.is_file():
        return {"available": False, "rows": []}
    frame = _read_csv(str(path), "python detector/robustness.py")
    return {"available": True, "rows": _records(frame)}


@router.get("/results/real")
def get_real_results() -> dict[str, Any]:
    path = DATA_DIR / "real" / "real_data_summary.csv"
    if not path.is_file():
        return {"available": False, "rows": []}
    frame = _read_csv(str(path), "python scripts/analyse_real_data.py")
    return {"available": True, "rows": _records(frame)}
