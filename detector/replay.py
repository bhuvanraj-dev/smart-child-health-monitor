"""Replay detector transitions to the local alert backend.

Message templates are intentionally centralized for safety review and updates.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import pandas as pd

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from detector.messages import build_message

BACKEND_URL = "http://localhost:8001/alert"
DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "detections.csv"
ALERT_STATES = {"Watch", "Fever"}
PAYLOAD_FIELDS = {"child_id", "level", "temperature", "message", "timestamp"}
PostAlert = Callable[[dict[str, object]], dict[str, object]]


class BackendUnavailableError(RuntimeError):
    """Raised when the alert backend cannot be reached."""


def _post_alert(payload: dict[str, object]) -> dict[str, object]:
    """POST one alert using Python's standard-library HTTP client."""
    request = Request(
        BACKEND_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=10) as response:
            return json.loads(response.read().decode("utf-8"))
    except HTTPError as error:
        details = error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Backend returned HTTP {error.code}: {details}") from error
    except URLError as error:
        raise BackendUnavailableError(
            f"Cannot reach the alert backend at {BACKEND_URL}. "
            "Start it with `uvicorn backend.main:app --reload --port 8001`."
        ) from error


def _build_payload(row: pd.Series, child_id: str, level: str) -> dict[str, object]:
    temperature = float(row["temperature_c"])
    return {
        "child_id": child_id,
        "level": level,
        "temperature": temperature,
        "message": build_message(level, temperature),
        "timestamp": pd.Timestamp(row["timestamp"]).isoformat(),
    }


def _episode_windows(rows: pd.DataFrame) -> list[dict[str, object]]:
    """Find consecutive labeled fever runs in replayed readings."""
    fever = rows["fever_label"].eq(1)
    run_id = fever.ne(fever.shift(fill_value=False)).cumsum()
    episodes = []
    for _, run in rows.loc[fever].groupby(run_id.loc[fever], sort=False):
        episodes.append(
            {"start": run["timestamp"].iloc[0], "end": run["timestamp"].iloc[-1]}
        )
    return episodes


def replay(
    detections: pd.DataFrame,
    child: str = "child_4",
    as_child: str = "child_1",
    detector: str = "personalized",
    days: int = 7,
    start: str | None = None,
    end: str | None = None,
    speed: float = 0,
    dry_run: bool = False,
    post_alert: PostAlert | None = None,
) -> dict[str, object]:
    """Replay selected readings and send only transitions into an alert state."""
    if detector not in {"personalized", "fixed"}:
        raise ValueError("detector must be 'personalized' or 'fixed'.")
    if days <= 0:
        raise ValueError("days must be positive.")
    if speed < 0:
        raise ValueError("speed cannot be negative.")
    if bool(start) != bool(end):
        raise ValueError("Provide both --start and --end, or neither.")

    state_column = "personalized_state" if detector == "personalized" else "fixed_state"
    required = {
        "child_id",
        "timestamp",
        "temperature_c",
        "fever_label",
        state_column,
    }
    missing = required.difference(detections.columns)
    if missing:
        raise ValueError(f"Detections are missing required columns: {sorted(missing)}")

    rows = detections.loc[detections["child_id"].astype(str) == child].copy()
    if rows.empty:
        raise ValueError(f"No detections found for {child}.")
    rows["timestamp"] = pd.to_datetime(rows["timestamp"])
    rows = rows.sort_values("timestamp")

    if start and end:
        start_time = pd.Timestamp(start)
        end_time = pd.Timestamp(end)
        if end_time < start_time:
            raise ValueError("--end must be at or after --start.")
        rows = rows.loc[
            (rows["timestamp"] >= start_time) & (rows["timestamp"] <= end_time)
        ].copy()
    else:
        window_start = rows["timestamp"].min().normalize()
        window_end = window_start + pd.Timedelta(days=days)
        rows = rows.loc[rows["timestamp"] < window_end].copy()
    if rows.empty:
        raise ValueError("No readings for this child fall within the requested range.")

    callback = post_alert or _post_alert
    sent = Counter()
    blocked = 0
    dry_run_count = Counter()
    successful_alerts: list[dict[str, object]] = []
    blocked_alerts: list[dict[str, object]] = []
    dry_run_alerts: list[dict[str, object]] = []
    previous_state: str | None = None

    for position, (_, row) in enumerate(rows.iterrows()):
        state = str(row[state_column])
        if state in ALERT_STATES and (
            previous_state in {None, "Normal"}
            or (previous_state == "Watch" and state == "Fever")
        ):
            payload = _build_payload(row, as_child, state)
            if dry_run:
                print(json.dumps(payload, ensure_ascii=False))
                dry_run_count[state] += 1
                dry_run_alerts.append(
                    {"level": state, "timestamp": pd.Timestamp(row["timestamp"])}
                )
            else:
                try:
                    response = callback(payload)
                except BackendUnavailableError:
                    raise
                except (ConnectionError, TimeoutError, OSError) as error:
                    raise BackendUnavailableError(
                        f"Cannot reach the alert backend at {BACKEND_URL}. "
                        "Start it with `uvicorn backend.main:app --reload --port 8001`."
                    ) from error
                if response.get("sent") is True:
                    sent[state] += 1
                    successful_alerts.append(
                        {"level": state, "timestamp": pd.Timestamp(row["timestamp"])}
                    )
                else:
                    reason = str(response.get("reason", "Unknown backend response"))
                    if "cooldown" in reason.lower():
                        blocked += 1
                        blocked_alerts.append(
                            {
                                "level": state,
                                "timestamp": pd.Timestamp(row["timestamp"]),
                            }
                        )
                    else:
                        raise RuntimeError(f"Backend did not send the alert: {reason}")

        previous_state = state
        if speed and position < len(rows) - 1:
            time.sleep(speed)

    episodes = _episode_windows(rows)
    print(f"Readings processed: {len(rows)}")
    print(f"Alerts sent: Watch={sent['Watch']}, Fever={sent['Fever']}")
    if dry_run:
        print(
            "Dry-run alerts printed (not sent): "
            f"Watch={dry_run_count['Watch']}, Fever={dry_run_count['Fever']}"
        )
    print(f"Alerts blocked by cooldown: {blocked}")
    print("Real fever episode alerts:")
    for number, episode in enumerate(episodes, start=1):
        window_start = episode["start"] - pd.Timedelta(hours=3)
        matching = [
            alert
            for alert in successful_alerts
            if window_start <= alert["timestamp"] <= episode["end"]
        ]
        if matching:
            first = min(matching, key=lambda alert: alert["timestamp"])
            print(
                f"  Episode {number} ({episode['start']} to {episode['end']}): "
                f"alerted {first['level']} at {first['timestamp']}"
            )
        else:
            dry_run_matches = [
                alert
                for alert in dry_run_alerts
                if window_start <= alert["timestamp"] <= episode["end"]
            ]
            blocked_matches = [
                alert
                for alert in blocked_alerts
                if window_start <= alert["timestamp"] <= episode["end"]
            ]
            if dry_run_matches:
                first = min(dry_run_matches, key=lambda alert: alert["timestamp"])
                print(
                    f"  Episode {number} ({episode['start']} to {episode['end']}): "
                    f"would alert {first['level']} at {first['timestamp']} (dry run)"
                )
            elif blocked_matches:
                first = min(blocked_matches, key=lambda alert: alert["timestamp"])
                print(
                    f"  Episode {number} ({episode['start']} to {episode['end']}): "
                    f"not sent; cooldown blocked at {first['timestamp']}"
                )
            else:
                print(
                    f"  Episode {number} ({episode['start']} to {episode['end']}): "
                    "not alerted"
                )

    return {
        "readings_processed": len(rows),
        "alerts_sent": dict(sent),
        "alerts_blocked_by_cooldown": blocked,
        "dry_run_alerts": dict(dry_run_count),
        "episodes": len(episodes),
    }


def _parse_timestamp(value: str) -> str:
    """Validate an ISO timestamp supplied on the command line."""
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is not None:
            parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
        return parsed.isoformat()
    except ValueError as error:
        raise argparse.ArgumentTypeError("timestamp must be ISO 8601 format") from error


def main() -> None:
    """Load CLI options and replay the selected detector results."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--child", default="child_4", help="source child to replay")
    parser.add_argument(
        "--as-child",
        default="child_1",
        help="child_id used by the registered browser token",
    )
    parser.add_argument(
        "--detector", choices=("personalized", "fixed"), default="personalized"
    )
    parser.add_argument("--days", type=int, default=7)
    parser.add_argument("--start", type=_parse_timestamp)
    parser.add_argument("--end", type=_parse_timestamp)
    parser.add_argument("--speed", type=float, default=0)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    try:
        detections = pd.read_csv(DATA_PATH, parse_dates=["timestamp"])
        replay(
            detections,
            child=args.child,
            as_child=args.as_child,
            detector=args.detector,
            days=args.days,
            start=args.start,
            end=args.end,
            speed=args.speed,
            dry_run=args.dry_run,
        )
    except BackendUnavailableError as error:
        parser.exit(1, f"Error: {error}\n")


if __name__ == "__main__":
    main()
