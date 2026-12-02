"""Post a repeated live temperature reading to the local API."""

from __future__ import annotations

import argparse
import json
import time
from datetime import datetime, timezone
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def post_reading(api_url: str, child_id: str, temperature: float) -> dict:
    payload = {
        "child_id": child_id,
        "temperature_c": temperature,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "source": "script",
        "note": None,
    }
    request = Request(
        f"{api_url.rstrip('/')}/live/readings",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=10) as response:
            return json.loads(response.read().decode("utf-8"))
    except HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"API returned HTTP {error.code}: {detail}") from error


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--child", required=True, help="Pseudonymous child id")
    parser.add_argument("--temp", required=True, type=float, help="Temperature in C")
    parser.add_argument(
        "--interval",
        type=float,
        default=60,
        help="Seconds between repeated readings (default: 60)",
    )
    parser.add_argument(
        "--api",
        default="http://localhost:8001",
        help="Backend base URL (default: http://localhost:8001)",
    )
    args = parser.parse_args()
    if args.interval <= 0:
        parser.error("--interval must be greater than zero.")

    try:
        while True:
            result = post_reading(args.api, args.child, args.temp)
            evaluation = result["evaluation"]
            print(
                f"{result['reading']['timestamp']} {args.child}: "
                f"{args.temp:.1f} C; fixed={evaluation['fixed_state']}, "
                f"personalized={evaluation['personalized_state']}"
            )
            time.sleep(args.interval)
    except KeyboardInterrupt:
        print("Stopped posting live readings.")


if __name__ == "__main__":
    main()
