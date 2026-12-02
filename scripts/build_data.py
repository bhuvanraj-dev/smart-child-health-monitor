"""Rebuild the seeded runtime data files in their required dependency order."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parent.parent
PIPELINE = (
    PROJECT_ROOT / "data" / "simulator.py",
    PROJECT_ROOT / "baseline" / "baseline.py",
    PROJECT_ROOT / "detector" / "run_detectors.py",
    PROJECT_ROOT / "detector" / "metrics.py",
)
REQUIRED_OUTPUTS = (
    PROJECT_ROOT / "data" / "children.csv",
    PROJECT_ROOT / "baseline" / "models.json",
    PROJECT_ROOT / "data" / "detections.csv",
    PROJECT_ROOT / "data" / "results.csv",
    PROJECT_ROOT / "data" / "results_per_child.csv",
)


def main() -> None:
    for script in PIPELINE:
        subprocess.run(
            [sys.executable, str(script)],
            cwd=PROJECT_ROOT,
            check=True,
        )

    missing = [path for path in REQUIRED_OUTPUTS if not path.is_file()]
    if missing:
        relative_paths = ", ".join(
            path.relative_to(PROJECT_ROOT).as_posix() for path in missing
        )
        raise RuntimeError(f"Data generation did not create required files: {relative_paths}")


if __name__ == "__main__":
    main()
