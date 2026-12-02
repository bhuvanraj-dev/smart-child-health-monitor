"""Download the pinned Zenodo real-temperature workbook with checksum verification."""

from __future__ import annotations

import hashlib
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


PROJECT_ROOT = Path(__file__).resolve().parent.parent
OUTPUT_PATH = PROJECT_ROOT / "data" / "real" / "raw" / (
    "103 Patients filtered 24 hours temperature data (1).xlsx"
)
URL = (
    "https://zenodo.org/records/5851966/files/"
    "103%20Patients%20filtered%20%2024%20hours%20temperature%20data%20"
    "(1).xlsx?download=1"
)
EXPECTED_MD5 = "cde3e69d0ee3f40a152d1023620da634"


def md5(path: Path) -> str:
    digest = hashlib.md5()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> int:
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    request = Request(URL, headers={"User-Agent": "smart-child-health-monitor/1.0"})
    try:
        with urlopen(request, timeout=60) as response, OUTPUT_PATH.open("wb") as target:
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                target.write(chunk)
    except (HTTPError, URLError, TimeoutError, OSError) as error:
        OUTPUT_PATH.unlink(missing_ok=True)
        print(f"Download failed: {error}", file=sys.stderr)
        return 1

    actual = md5(OUTPUT_PATH)
    if actual != EXPECTED_MD5:
        print(
            f"Checksum mismatch: expected {EXPECTED_MD5}, got {actual}. "
            "The record is pinned to this Zenodo file; if Zenodo reports a newer "
            "record version, use this one only.",
            file=sys.stderr,
        )
        return 2

    print(f"Downloaded {OUTPUT_PATH.relative_to(PROJECT_ROOT)}")
    print(f"MD5 verified: {actual}")
    print("Zenodo record may have newer versions; this script intentionally uses record 5851966.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
