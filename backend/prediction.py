"""Experimental fever episode prediction and trajectory forecasting engine.

Uses strictly causal features from historical/simulated child readings and evaluates
on a chronological train (Days 8-20) -> test (Days 21-30) split with zero leakage.
Not clinically validated; experimental monitoring research prototype only.
"""

from __future__ import annotations

import json
import math
import re
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query

from backend import db, live
from backend.security import authorized_child_ids, get_current_user, require_child_access
from baseline.baseline import predict as predict_baseline


PROJECT_ROOT = Path(__file__).resolve().parent.parent
CHILDREN_CSV = PROJECT_ROOT / "data" / "children.csv"
MODELS_JSON = PROJECT_ROOT / "baseline" / "models.json"

HORIZONS = (6, 12, 24)
FEATURE_NAMES = [
    "dev_now",
    "z_now",
    "slope_1h",
    "slope_3h",
    "accel_3h",
    "elevated_hours_6h",
    "max_dev_6h",
    "prior_episode_rate",
    "diurnal_sin",
    "diurnal_cos",
]
FEATURE_LABELS = {
    "dev_now": "Current deviation from personal baseline",
    "z_now": "Baseline-relative z-score",
    "slope_1h": "1-hour temperature change rate",
    "slope_3h": "3-hour temperature trajectory slope",
    "accel_3h": "Rate-of-rise acceleration",
    "elevated_hours_6h": "Duration above +1.5 SD in past 6 hours",
    "max_dev_6h": "Peak deviation in past 6 hours",
    "prior_episode_rate": "Prior recorded fever episode frequency",
    "diurnal_sin": "Time-of-day diurnal phase (sine)",
    "diurnal_cos": "Time-of-day diurnal phase (cosine)",
}

LIMITATIONS = (
    "Experimental model trained on 10 synthetic children (Days 8-20) and evaluated on "
    "Days 21-30. Single temperature signal, synthetic episode shapes, and small cohort "
    "size mean predictions are probabilistic indicators only and are not clinically validated."
)

router = APIRouter(prefix="/api/predictions", tags=["predictions"])
_SIM_SLOT_RE = re.compile(r"sim_slot=([^;\s]+)")


def _sigmoid(x: np.ndarray) -> np.ndarray:
    clipped = np.clip(x, -30.0, 30.0)
    return 1.0 / (1.0 + np.exp(-clipped))


def _fit_logistic(
    X: np.ndarray, y: np.ndarray, l2: float = 1.0, steps: int = 350
) -> tuple[np.ndarray, float, np.ndarray, np.ndarray]:
    mean = X.mean(axis=0)
    std = np.where(X.std(axis=0) > 1e-6, X.std(axis=0), 1.0)
    Xs = (X - mean) / std
    n, d = Xs.shape
    w = np.zeros(d, dtype=float)
    pos_rate = float(np.clip(y.mean(), 1e-4, 1.0 - 1e-4))
    b = float(math.log(pos_rate / (1.0 - pos_rate)))
    lr = 0.25
    for _ in range(steps):
        preds = _sigmoid(Xs @ w + b)
        err = preds - y
        grad_w = (Xs.T @ err) / n + (l2 / n) * w
        grad_b = float(err.mean())
        w -= lr * grad_w
        b -= lr * grad_b
    return w, b, mean, std


def _roc_auc(y_true: np.ndarray, y_score: np.ndarray) -> float | None:
    positives = y_true == 1
    negatives = y_true == 0
    n_pos = int(positives.sum())
    n_neg = int(negatives.sum())
    if n_pos == 0 or n_neg == 0:
        return None
    order = np.argsort(y_score)
    ranks = np.empty_like(order, dtype=float)
    ranks[order] = np.arange(1, len(y_score) + 1)
    pos_rank_sum = float(ranks[positives].sum())
    auc = (pos_rank_sum - n_pos * (n_pos + 1) / 2.0) / (n_pos * n_neg)
    return round(float(auc), 4)


def _extract_causal_features(
    timestamps: list[datetime],
    temps: np.ndarray,
    expected: np.ndarray,
    residual_sd: float,
    prior_episode_rate: float = 0.0,
) -> np.ndarray:
    """Extract strictly causal feature vector using only observations up to the last point."""
    devs = temps - expected
    zs = devs / max(residual_sd, 1e-4)
    n = len(temps)
    t_now = timestamps[-1]

    def slope_over(hours_back: float) -> float:
        cutoff = t_now - timedelta(hours=hours_back)
        idxs = [i for i, ts in enumerate(timestamps) if ts >= cutoff]
        if len(idxs) < 2:
            idxs = [max(0, n - 2), n - 1]
        x_hrs = np.array(
            [(timestamps[i] - timestamps[idxs[0]]).total_seconds() / 3600.0 for i in idxs],
            dtype=float,
        )
        y_vals = devs[idxs]
        span = float(x_hrs[-1] - x_hrs[0])
        if span <= 1e-3:
            return 0.0
        x_centered = x_hrs - x_hrs.mean()
        denom = float((x_centered ** 2).sum())
        if denom <= 1e-6:
            return float((y_vals[-1] - y_vals[0]) / span)
        return float((x_centered * (y_vals - y_vals.mean())).sum() / denom)

    slope_1h = slope_over(1.0)
    slope_3h = slope_over(3.0)

    # Prior 2h window slope before the last hour for acceleration
    mid_cutoff = t_now - timedelta(hours=1.0)
    early_idxs = [
        i
        for i, ts in enumerate(timestamps)
        if (t_now - timedelta(hours=3.0)) <= ts <= mid_cutoff
    ]
    if len(early_idxs) >= 2:
        dt_early = (timestamps[early_idxs[-1]] - timestamps[early_idxs[0]]).total_seconds() / 3600.0
        early_slope = (
            float((devs[early_idxs[-1]] - devs[early_idxs[0]]) / dt_early)
            if dt_early > 1e-3
            else 0.0
        )
    else:
        early_slope = slope_3h
    accel_3h = slope_1h - early_slope

    cutoff_6h = t_now - timedelta(hours=6.0)
    idxs_6h = [i for i, ts in enumerate(timestamps) if ts >= cutoff_6h]
    if not idxs_6h:
        idxs_6h = [n - 1]
    elevated_count = sum(1 for i in idxs_6h if zs[i] >= 1.5)
    # Approximate duration covered by elevated readings
    if len(idxs_6h) >= 2:
        total_span_6h = max(
            0.5,
            (timestamps[idxs_6h[-1]] - timestamps[idxs_6h[0]]).total_seconds() / 3600.0,
        )
        elevated_hours_6h = total_span_6h * (elevated_count / len(idxs_6h))
    else:
        elevated_hours_6h = 0.5 if zs[-1] >= 1.5 else 0.0

    max_dev_6h = float(devs[idxs_6h].max())
    hour_frac = t_now.hour + t_now.minute / 60.0
    return np.array(
        [
            float(devs[-1]),
            float(zs[-1]),
            slope_1h,
            slope_3h,
            accel_3h,
            elevated_hours_6h,
            max_dev_6h,
            prior_episode_rate,
            math.sin(2.0 * math.pi * hour_frac / 24.0),
            math.cos(2.0 * math.pi * hour_frac / 24.0),
        ],
        dtype=float,
    )


@dataclass
class TrainedHorizons:
    models: dict[int, dict[str, Any]]
    validation: dict[str, Any]
    historical_episodes: dict[str, dict[str, Any]]


_COHORT_LOCK = threading.Lock()


@lru_cache(maxsize=1)
def _load_and_train_cohort_models_cached() -> TrainedHorizons:
    if not CHILDREN_CSV.is_file() or not MODELS_JSON.is_file():
        return TrainedHorizons(
            models={},
            validation={"available": False, "reason": "Dataset files missing."},
            historical_episodes={},
        )

    df = pd.read_csv(CHILDREN_CSV)
    df["timestamp"] = pd.to_datetime(df["timestamp"])
    models = json.loads(MODELS_JSON.read_text(encoding="utf-8"))

    train_X: dict[int, list[np.ndarray]] = {h: [] for h in HORIZONS}
    train_y: dict[int, list[int]] = {h: [] for h in HORIZONS}
    train_dev_target: dict[int, list[float]] = {h: [] for h in HORIZONS}

    eval_X: dict[int, list[np.ndarray]] = {h: [] for h in HORIZONS}
    eval_y: dict[int, list[int]] = {h: [] for h in HORIZONS}
    eval_dev_target: dict[int, list[float]] = {h: [] for h in HORIZONS}

    historical_episodes: dict[str, dict[str, Any]] = {}

    for child_id, group in df.groupby("child_id", sort=True):
        cid = str(child_id)
        model = models.get(cid)
        if model is None:
            continue
        rows = group.sort_values("timestamp").reset_index(drop=True)
        expected = predict_baseline(model, rows).to_numpy(dtype=float)
        temps = rows["temperature_c"].to_numpy(dtype=float)
        fever = rows["fever_label"].to_numpy(dtype=int)
        ts_list = [ts.to_pydatetime() for ts in rows["timestamp"]]
        residual_sd = float(model["residual_sd"])

        # Summarize true historical episodes for comparison
        ep_mask = rows["fever_label"].eq(1)
        run_ids = ep_mask.ne(ep_mask.shift(fill_value=False)).cumsum()
        ep_summaries = []
        for _, run in rows.loc[ep_mask].groupby(run_ids.loc[ep_mask], sort=False):
            ep_summaries.append(
                {
                    "start": run["timestamp"].iloc[0].isoformat(),
                    "end": run["timestamp"].iloc[-1].isoformat(),
                    "duration_hours": round(len(run) * 0.5, 1),
                    "peak_temp_c": round(float(run["temperature_c"].max()), 2),
                }
            )
        historical_episodes[cid] = {
            "count": len(ep_summaries),
            "episodes": ep_summaries,
            "avg_duration_hours": round(
                float(np.mean([e["duration_hours"] for e in ep_summaries])), 1
            )
            if ep_summaries
            else 0.0,
            "max_peak_temp_c": round(
                float(max(e["peak_temp_c"] for e in ep_summaries)), 2
            )
            if ep_summaries
            else None,
        }

        start_ts = ts_list[0]
        # Start after 7-day baseline training window (index 336)
        for idx in range(336, len(rows)):
            day_num = (ts_list[idx] - start_ts).days + 1
            # Strictly causal prior episode rate up to idx
            prior_eps = int(
                np.sum((fever[1 : idx + 1] == 1) & (fever[:idx] == 0))
            )
            elapsed_days = max(1.0, (ts_list[idx] - start_ts).total_seconds() / 86400.0)
            prior_rate = prior_eps / elapsed_days

            win_start = max(0, idx - 12)
            feat = _extract_causal_features(
                ts_list[win_start : idx + 1],
                temps[win_start : idx + 1],
                expected[win_start : idx + 1],
                residual_sd,
                prior_episode_rate=prior_rate,
            )

            for h in HORIZONS:
                slots = h * 2  # 30-min intervals
                if idx + slots >= len(rows):
                    continue
                target_onset = int(fever[idx + 1 : idx + slots + 1].max())
                future_dev = float(temps[idx + slots] - expected[idx + slots])
                if day_num <= 20:
                    train_X[h].append(feat)
                    train_y[h].append(target_onset)
                    train_dev_target[h].append(future_dev)
                else:
                    eval_X[h].append(feat)
                    eval_y[h].append(target_onset)
                    eval_dev_target[h].append(future_dev)

    trained: dict[int, dict[str, Any]] = {}
    val_summary: dict[str, Any] = {
        "available": True,
        "scheme": "Chronological split: Days 8-20 train, Days 21-30 held-out test",
        "horizons": {},
        "limitations": LIMITATIONS,
    }

    for h in HORIZONS:
        X_tr = np.vstack(train_X[h])
        y_tr = np.array(train_y[h], dtype=float)
        dev_tr = np.array(train_dev_target[h], dtype=float)

        w, b, mean, std = _fit_logistic(X_tr, y_tr)

        # Fit linear ridge trajectory model on [1, dev_now, slope_3h] -> future_dev
        traj_X_tr = np.column_stack([np.ones(len(X_tr)), X_tr[:, 0], X_tr[:, 3]])
        traj_coef, *_ = np.linalg.lstsq(traj_X_tr, dev_tr, rcond=None)

        X_ev = np.vstack(eval_X[h])
        y_ev = np.array(eval_y[h], dtype=int)
        dev_ev = np.array(eval_dev_target[h], dtype=float)

        Xs_ev = (X_ev - mean) / std
        probs_ev = _sigmoid(Xs_ev @ w + b)
        brier = float(np.mean((probs_ev - y_ev) ** 2))
        auc = _roc_auc(y_ev, probs_ev)
        pred_pos = probs_ev >= 0.35
        tp = int(np.sum(pred_pos & (y_ev == 1)))
        fp = int(np.sum(pred_pos & (y_ev == 0)))
        fn = int(np.sum(~pred_pos & (y_ev == 1)))
        precision = tp / (tp + fp) if (tp + fp) else 0.0
        recall = tp / (tp + fn) if (tp + fn) else 0.0

        traj_X_ev = np.column_stack([np.ones(len(X_ev)), X_ev[:, 0], X_ev[:, 3]])
        dev_pred_ev = traj_X_ev @ traj_coef
        rmse = float(np.sqrt(np.mean((dev_pred_ev - dev_ev) ** 2)))

        trained[h] = {
            "w": w,
            "b": b,
            "mean": mean,
            "std": std,
            "traj_coef": traj_coef,
            "rmse_c": rmse,
        }
        val_summary["horizons"][f"{h}h"] = {
            "train_samples": int(len(y_tr)),
            "eval_samples": int(len(y_ev)),
            "eval_positive_rate": round(float(y_ev.mean()), 4),
            "auroc": auc,
            "brier_score": round(brier, 4),
            "precision_at_35pct": round(precision, 4),
            "recall_at_35pct": round(recall, 4),
            "trajectory_rmse_c": round(rmse, 3),
        }

    return TrainedHorizons(
        models=trained,
        validation=val_summary,
        historical_episodes=historical_episodes,
    )


def _load_and_train_cohort_models() -> TrainedHorizons:
    with _COHORT_LOCK:
        return _load_and_train_cohort_models_cached()


def _risk_category(prob: float) -> str:
    if prob >= 0.65:
        return "High"
    if prob >= 0.40:
        return "Elevated"
    if prob >= 0.20:
        return "Moderate"
    return "Low"


def _expected_at(model: dict[str, float | int], ts: datetime) -> float:
    hour = ts.hour + ts.minute / 60.0
    sleep_flag = 1 if (hour >= 21 or hour < 7) else 0
    return float(
        model["a"]
        + model["b"] * math.sin(2.0 * math.pi * hour / 24.0)
        + model["c"] * math.cos(2.0 * math.pi * hour / 24.0)
        + model["d"] * sleep_flag
    )


def predict_for_child(
    child_id: str,
    horizon_hours: int = 12,
) -> dict[str, Any]:
    bundle = _load_and_train_cohort_models()
    profile = db.get_child_profile(child_id) or {"child_id": child_id, "display_name": child_id}
    total_readings = db.count_live_readings(child_id)
    readings = db.list_live_readings_tail(child_id, limit=25) if total_readings else []
    live_models = live._models()
    model = live_models.get(child_id)
    if model is None and MODELS_JSON.is_file():
        all_models = json.loads(MODELS_JSON.read_text(encoding="utf-8"))
        model = all_models.get(child_id)

    hist_summary = bundle.historical_episodes.get(
        child_id,
        {"count": 0, "episodes": [], "avg_duration_hours": 0.0, "max_peak_temp_c": None},
    )
    alerts = db.list_alerts(child_id=child_id, limit=50)

    if total_readings < 6 or len(readings) < 6 or model is None or not bundle.models:
        latest = readings[-1] if readings else None
        return {
            "child_id": child_id,
            "display_name": profile.get("display_name", child_id),
            "status": "insufficient_data",
            "reason": (
                "Insufficient sequential readings or personal baseline for forecasting "
                f"(have {total_readings} readings; need at least 6 readings and a fitted baseline)."
            ),
            "current_temperature_c": float(latest["temperature_c"]) if latest else None,
            "current_trend": "unknown",
            "threshold_state": "Learning" if model is None else "Normal",
            "estimated_risk": None,
            "risk_category": "Insufficient data",
            "horizon_hours": horizon_hours,
            "horizons": {},
            "trajectory": [],
            "confidence": "insufficient",
            "contributing_factors": [],
            "historical_episodes": hist_summary,
            "last_updated": latest["timestamp"] if latest else None,
            "limitations": LIMITATIONS,
        }

    evaluated = live._evaluations(readings, model)
    latest = evaluated[-1]
    prev = evaluated[-2]
    current_temp = float(latest["temperature_c"])
    prev_temp = float(prev["temperature_c"])
    current_trend = (
        "rising"
        if current_temp > prev_temp + 0.1
        else "falling"
        if current_temp < prev_temp - 0.1
        else "steady"
    )

    recent = evaluated[-24:]
    ts_list = [datetime.fromisoformat(r["timestamp"]) for r in recent]
    circadian_ts = []
    for r in recent:
        match = _SIM_SLOT_RE.search(str(r.get("note") or ""))
        if match:
            try:
                circadian_ts.append(datetime.fromisoformat(match.group(1)))
                continue
            except ValueError:
                pass
        circadian_ts.append(datetime.fromisoformat(r["timestamp"]))
    temps = np.array([float(r["temperature_c"]) for r in recent], dtype=float)
    expected = np.array([_expected_at(model, c_ts) for c_ts in circadian_ts], dtype=float)
    residual_sd = float(model["residual_sd"])

    span_hours = max(0.5, (ts_list[-1] - ts_list[0]).total_seconds() / 3600.0)
    prior_rate = (
        round(float(hist_summary["count"]) / 23.0, 4)
        if hist_summary.get("count")
        else min(0.5, len(alerts) / max(7.0, span_hours / 24.0))
    )

    feat = _extract_causal_features(
        ts_list,
        temps,
        expected,
        residual_sd,
        prior_episode_rate=min(prior_rate, 1.0),
    )

    horizons_out: dict[str, Any] = {}
    for h in HORIZONS:
        hm = bundle.models[h]
        z_feat = (feat - hm["mean"]) / hm["std"]
        logit = float(z_feat @ hm["w"] + hm["b"])
        prob = float(_sigmoid(np.array([logit]))[0])
        pred_dev = float(
            hm["traj_coef"][0]
            + hm["traj_coef"][1] * feat[0]
            + hm["traj_coef"][2] * feat[3]
        )
        future_circadian_ts = circadian_ts[-1] + timedelta(hours=h)
        future_base = _expected_at(model, future_circadian_ts)
        pred_temp = round(float(np.clip(future_base + pred_dev, 35.0, 41.5)), 2)
        band = round(1.64 * float(hm["rmse_c"]), 2)
        supported = total_readings >= (6 if h == 6 else 10 if h == 12 else 16)
        horizons_out[f"{h}h"] = {
            "horizon_hours": h,
            "supported": supported,
            "estimated_risk": round(prob, 4),
            "risk_percent": round(prob * 100.0, 1),
            "risk_category": _risk_category(prob) if supported else "Insufficient data",
            "predicted_temp_c": pred_temp,
            "predicted_range_c": [round(pred_temp - band, 2), round(pred_temp + band, 2)],
            "uncertainty_c": band,
            "confidence": (
                "moderate" if total_readings >= 18 else "low"
            )
            if supported
            else "insufficient",
        }

    selected_key = f"{horizon_hours}h" if f"{horizon_hours}h" in horizons_out else "12h"
    selected = horizons_out[selected_key]

    # Top contributing factors based on standardized feature contributions
    sel_model = bundle.models[int(selected_key.rstrip("h"))]
    z_feat = (feat - sel_model["mean"]) / sel_model["std"]
    contributions = z_feat * sel_model["w"]
    ranked_indices = np.argsort(np.abs(contributions))[::-1][:4]
    factors = []
    for idx in ranked_indices:
        fname = FEATURE_NAMES[int(idx)]
        factors.append(
            {
                "feature": fname,
                "label": FEATURE_LABELS[fname],
                "value": round(float(feat[int(idx)]), 3),
                "impact": round(float(contributions[int(idx)]), 3),
                "direction": "increases_risk" if contributions[int(idx)] > 0 else "decreases_risk",
            }
        )

    # Trajectory curve every 2 hours up to selected horizon
    target_h = int(selected_key.rstrip("h"))
    trajectory = []
    for step_h in range(2, target_h + 1, 2):
        # Interpolate damped deviation toward nearest calibrated horizon
        ref_h = 6 if step_h <= 6 else 12 if step_h <= 12 else 24
        ref_hm = bundle.models[ref_h]
        ref_dev = float(
            ref_hm["traj_coef"][0]
            + ref_hm["traj_coef"][1] * feat[0]
            + ref_hm["traj_coef"][2] * feat[3]
        )
        weight = min(1.0, step_h / ref_h)
        interp_dev = (1.0 - weight) * feat[0] + weight * ref_dev
        f_ts = ts_list[-1] + timedelta(hours=step_h)
        f_circadian = circadian_ts[-1] + timedelta(hours=step_h)
        f_base = _expected_at(model, f_circadian)
        f_temp = round(float(np.clip(f_base + interp_dev, 35.0, 41.5)), 2)
        f_band = round(1.64 * float(ref_hm["rmse_c"]) * math.sqrt(step_h / ref_h), 2)
        trajectory.append(
            {
                "hours_ahead": step_h,
                "timestamp": f_ts.isoformat(timespec="seconds"),
                "expected_baseline_c": round(f_base, 2),
                "predicted_temp_c": f_temp,
                "lower_c": round(f_temp - f_band, 2),
                "upper_c": round(f_temp + f_band, 2),
            }
        )

    return {
        "child_id": child_id,
        "display_name": profile.get("display_name", child_id),
        "status": "ok" if selected["supported"] else "partial_data",
        "experimental": True,
        "current_temperature_c": round(current_temp, 2),
        "expected_baseline_c": round(float(expected[-1]), 2),
        "current_trend": current_trend,
        "threshold_state": str(latest["personalized_state"]),
        "fixed_threshold_state": str(latest["fixed_state"]),
        "estimated_risk": selected["estimated_risk"],
        "risk_percent": selected["risk_percent"],
        "risk_category": selected["risk_category"],
        "horizon_hours": target_h,
        "predicted_range_c": selected["predicted_range_c"],
        "uncertainty_c": selected["uncertainty_c"],
        "confidence": selected["confidence"],
        "horizons": horizons_out,
        "trajectory": trajectory,
        "contributing_factors": factors,
        "historical_episodes": hist_summary,
        "last_updated": latest["timestamp"],
        "data_source": latest["source"],
        "limitations": LIMITATIONS,
    }


@router.get("")
def list_predictions(
    horizon_hours: int = Query(default=12),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if horizon_hours not in HORIZONS:
        raise HTTPException(
            status_code=422, detail="horizon_hours must be 6, 12, or 24."
        )
    allowed = authorized_child_ids(user)
    if allowed is None:
        profiles = {row["child_id"] for row in db.list_all_child_profiles()}
        live_c = set(db.list_live_children())
        child_ids = sorted(profiles | live_c)
    else:
        child_ids = allowed

    items = [predict_for_child(cid, horizon_hours=horizon_hours) for cid in child_ids]
    ranked = sorted(
        items,
        key=lambda item: item["estimated_risk"] if item["estimated_risk"] is not None else -1.0,
        reverse=True,
    )
    bundle = _load_and_train_cohort_models()
    return {
        "experimental": True,
        "horizon_hours": horizon_hours,
        "highest_risk_child": ranked[0] if ranked and ranked[0]["estimated_risk"] is not None else None,
        "children": ranked,
        "validation": bundle.validation,
    }


@router.get("/validation")
def get_prediction_validation(_: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    bundle = _load_and_train_cohort_models()
    return bundle.validation


@router.get("/{child_id}")
def get_child_prediction(
    child_id: str,
    horizon_hours: int = Query(default=12),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if horizon_hours not in HORIZONS:
        raise HTTPException(
            status_code=422, detail="horizon_hours must be 6, 12, or 24."
        )
    require_child_access(child_id, user)
    result = predict_for_child(child_id, horizon_hours=horizon_hours)
    return result
