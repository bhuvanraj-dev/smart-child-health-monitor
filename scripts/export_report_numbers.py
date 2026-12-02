"""Export reproducible report facts and report assets."""

from __future__ import annotations

import ast
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import matplotlib.pyplot as plt
import pandas as pd
from PIL import Image


PROJECT_ROOT = Path(__file__).resolve().parent.parent
ASSET_DIR = PROJECT_ROOT / "docs" / "report_assets"
FIGURE_DIR = ASSET_DIR / "figures"


def episode_count(labels: pd.Series) -> int:
    values = labels.to_numpy()
    return int((values == 1).sum() and sum(
        1
        for index, value in enumerate(values)
        if value == 1 and (index == 0 or values[index - 1] == 0)
    ))


def test_count(folder: str) -> int:
    result = subprocess.run(
        [sys.executable, "-m", "pytest", folder, "--collect-only", "-q"],
        cwd=PROJECT_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        return -1
    return sum(
        1
        for line in result.stdout.splitlines()
        if "::test_" in line
    )


def file_purposes() -> dict[str, str]:
    return {
        "app/dashboard.html": "Dashboard markup for live, evaluation, and about views.",
        "app/dashboard.js": "Dashboard API calls, replay, charts, and advice rendering.",
        "app/index.html": "Existing Firebase Cloud Messaging test page.",
        "baseline/baseline.py": "Fits and predicts per-child temperature baselines.",
        "baseline/models.json": "Saved baseline coefficients and residual standard deviations.",
        "backend/advice.py": "Template/Anthropic advice generation with fallback.",
        "backend/safety_checker.py": "Rejects unsafe parent-facing advice output.",
        "backend/main.py": "FastAPI routes, health, alert delivery, and static frontend.",
        "backend/data_api.py": "Read-only data, metrics, replay, and advice endpoints.",
        "backend/live.py": "Live readings, learning, and transition alerts.",
        "backend/db.py": "SQLite persistence and admin deletion support.",
        "backend/fcm.py": "Firebase credential status and push delivery.",
        "backend/security.py": "Local-only or X-Admin-Token DELETE authorization.",
        "data/simulator.py": "Seeded synthetic child temperature dataset.",
        "data/children.csv": "Thirty days of half-hourly readings for ten children.",
        "data/detections.csv": "Fixed and personalized detector states for evaluation.",
        "data/results.csv": "Cohort detector metrics.",
        "data/results_per_child.csv": "Per-child detector metrics.",
        "detector/fixed_detector.py": "Fixed 38 C state detector.",
        "detector/personalized_detector.py": "Per-child z-score and rise detector.",
        "detector/metrics.py": "Episode, alert, sensitivity, precision, and delay metrics.",
        "detector/replay.py": "Sends replay transitions to the alert API.",
        "docs/": "Setup, verification, safety, and report documentation.",
        "scripts/build_data.py": "Regenerates tracked seeded runtime data.",
        "scripts/export_report_numbers.py": "Exports report facts and report assets.",
        "scripts/start_demo.ps1": "Starts the local demo servers.",
        "render.yaml": "Render build, start, health, and secret configuration.",
    }


def endpoint_list() -> list[str]:
    endpoints = []
    for source_path in (
        PROJECT_ROOT / "backend" / "main.py",
        PROJECT_ROOT / "backend" / "data_api.py",
        PROJECT_ROOT / "backend" / "live.py",
    ):
        tree = ast.parse(source_path.read_text(encoding="utf-8"))
        prefixes = ["/live"] if source_path.name == "live.py" else []
        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            for decorator in node.decorator_list:
                if not isinstance(decorator, ast.Call):
                    continue
                if not isinstance(decorator.func, ast.Attribute):
                    continue
                method = decorator.func.attr.upper()
                if method not in {"GET", "POST", "PUT", "PATCH", "DELETE"}:
                    continue
                if not decorator.args or not isinstance(decorator.args[0], ast.Constant):
                    continue
                path = str(decorator.args[0].value)
                if prefixes:
                    path = "/live" + path
                endpoints.append(f"{method} {path}")
    return sorted(set(endpoints))


def copy_and_resave_figures() -> dict[str, str]:
    source_dir = PROJECT_ROOT / "data" / "plots"
    FIGURE_DIR.mkdir(parents=True, exist_ok=True)
    names = {
        "child_1_baseline.png": "child-1-baseline.png",
        "child_8_baseline.png": "child-8-baseline.png",
        "child_9_baseline.png": "child-9-baseline.png",
        "detector_sensitivity.png": "detector-sensitivity.png",
        "false_alarms_per_child_per_day.png": "false-alarms-per-child-per-day.png",
        "fever_episode_week.png": "fever-episode-week.png",
        "high_baseline_child_8_detectors.png": "high-baseline-child-8-detectors.png",
        "high_baseline_healthy_week.png": "high-baseline-healthy-week.png",
        "low_baseline_child_9_detectors.png": "low-baseline-child-9-detectors.png",
        "low_baseline_fever_episode.png": "low-baseline-fever-episode.png",
        "robustness_false_alarms.png": "robustness-false-alarms.png",
        "robustness_sensitivity.png": "robustness-sensitivity.png",
        "typical_normal_day.png": "typical-normal-day.png",
    }
    exported = {}
    for source_name, clean_name in names.items():
        source = source_dir / source_name
        if not source.is_file():
            continue
        target = FIGURE_DIR / clean_name
        shutil.copy2(source, target)
        with Image.open(target) as image:
            image.save(target, dpi=(300, 300))
        exported[clean_name] = source_name
    return exported


def build_architecture() -> None:
    figure, axis = plt.subplots(figsize=(14, 8))
    axis.axis("off")
    axis.set_xlim(0, 14)
    axis.set_ylim(0, 8)

    boxes = {
        "Synthetic data": (0.5, 6.2, 2.1, 1.0),
        "Baseline": (3.2, 6.2, 2.0, 1.0),
        "Rule detectors": (5.9, 6.2, 2.0, 1.0),
        "Alert manager": (8.6, 6.2, 2.1, 1.0),
        "FastAPI": (8.6, 4.2, 2.1, 1.0),
        "SQLite": (11.5, 4.2, 1.8, 1.0),
        "FCM": (11.5, 6.2, 1.8, 1.0),
        "Browser": (8.6, 2.0, 2.1, 1.0),
        "Dashboard": (5.9, 2.0, 2.0, 1.0),
        "Advice module": (3.2, 4.2, 2.0, 1.0),
    }
    colors = ["#dbeafe", "#dcfce7", "#fef3c7", "#fee2e2", "#e0e7ff", "#f3f4f6",
              "#ede9fe", "#cffafe", "#fef9c3", "#fce7f3"]
    for (label, box), color in zip(boxes.items(), colors):
        x, y, width, height = box
        axis.add_patch(plt.Rectangle((x, y), width, height, facecolor=color,
                                     edgecolor="#334155", linewidth=1.5))
        axis.text(x + width / 2, y + height / 2, label, ha="center", va="center",
                  fontsize=10, fontweight="bold")

    arrows = [
        ((2.6, 6.7), (3.2, 6.7)),
        ((5.2, 6.7), (5.9, 6.7)),
        ((7.9, 6.7), (8.6, 6.7)),
        ((9.7, 6.2), (9.7, 5.2)),
        ((10.7, 4.7), (11.5, 4.7)),
        ((10.7, 6.7), (11.5, 6.7)),
        ((9.7, 4.2), (9.7, 3.0)),
        ((8.6, 2.5), (7.9, 2.5)),
        ((5.9, 2.5), (5.2, 4.7)),
        ((4.2, 5.2), (4.2, 6.2)),
        ((3.2, 4.7), (2.6, 6.7)),
    ]
    for start, end in arrows:
        axis.annotate("", xy=end, xytext=start,
                      arrowprops={"arrowstyle": "->", "color": "#475569", "lw": 1.5})

    axis.text(7.0, 7.55, "Smart Child Health Monitor Architecture",
              ha="center", fontsize=16, fontweight="bold")
    figure.tight_layout()
    figure.savefig(ASSET_DIR / "architecture.png", dpi=300, bbox_inches="tight")
    plt.close(figure)

    (ASSET_DIR / "architecture.mmd").write_text(
        """flowchart LR
    Data[Synthetic data] --> Baseline[Baseline]
    Baseline --> Detectors[Rule detectors]
    Detectors --> Alerts[Alert manager]
    Alerts --> API[FastAPI]
    API --> SQLite[(SQLite)]
    Alerts --> FCM[Firebase FCM]
    API --> Browser[Browser dashboard]
    Browser --> Dashboard[Dashboard]
    API --> Advice[Advice module]
    Advice --> API
""",
        encoding="utf-8",
    )


def main() -> None:
    ASSET_DIR.mkdir(parents=True, exist_ok=True)
    FIGURE_DIR.mkdir(parents=True, exist_ok=True)

    children = pd.read_csv(PROJECT_ROOT / "data" / "children.csv", parse_dates=["timestamp"])
    detections = pd.read_csv(PROJECT_ROOT / "data" / "detections.csv", parse_dates=["timestamp"])
    cohort = pd.read_csv(PROJECT_ROOT / "data" / "results.csv")
    per_child = pd.read_csv(PROJECT_ROOT / "data" / "results_per_child.csv")
    models = json.loads((PROJECT_ROOT / "baseline" / "models.json").read_text(encoding="utf-8"))

    profiles = {}
    for child_id, rows in children.groupby("child_id", sort=True):
        child_id = str(child_id)
        healthy = rows.loc[rows["fever_label"].eq(0), "temperature_c"]
        fever = rows.loc[rows["fever_label"].eq(1), "temperature_c"]
        profiles[child_id] = {
            "mean_healthy_temperature_c": round(float(healthy.mean()), 6),
            "healthy_amplitude_peak_to_mean_c": round(
                float(healthy.max() - healthy.mean()), 6
            ),
            "healthy_range_c": {
                "min": round(float(healthy.min()), 6),
                "max": round(float(healthy.max()), 6),
            },
            "fever_episode_count": episode_count(rows["fever_label"]),
            "peak_temperature_c": round(float(rows["temperature_c"].max()), 6),
            "peak_fever_temperature_c": (
                round(float(fever.max()), 6) if not fever.empty else None
            ),
        }

    detector_constants = {
        "fixed": {"fixed_fever_c": 38.0},
        "personalized": {
            "watch_z": 2.0,
            "watch_min_dev_c": 0.4,
            "fever_z": 3.0,
            "fever_min_dev_c": 0.7,
            "consecutive_readings": 2,
            "rise_hours": 2,
            "rise_threshold_c": 0.5,
        },
    }

    metric_definitions = {
        "fever_episode": "A run of consecutive readings with fever_label == 1 for one child.",
        "alert_event": "A run of consecutive readings where the detector state is not Normal.",
        "detected_episode": "An alert event overlaps [episode start - 3 hours, episode end].",
        "detection_delay_minutes": "First alert in that window minus episode start; negative means before episode.",
        "false_alarm": "An alert event that does not overlap an episode window extended by 2 hours after episode end.",
        "sensitivity": "Detected episodes / episodes.",
        "precision": "Matched alert events / alert events.",
        "false_alarms_per_child_per_day": "False alarms / summed child evaluation days.",
        "median_detection_delay_minutes": "Median detection delay in minutes.",
        "p90_detection_delay_minutes": "90th percentile detection delay in minutes.",
    }

    safety = {
        "medicine_names": [
            "paracetamol", "acetaminophen", "ibuprofen", "aspirin",
            "crocin", "calpol", "dolo", "nurofen",
        ],
        "dose_pattern_units": ["mg", "ml", "mcg", "drops", "tablet", "tsp", "dose"],
        "named_illnesses": [
            "pneumonia", "meningitis", "measles", "influenza",
            "bronchiolitis", "bronchitis", "tonsillitis", "covid",
            "flu", "rsv", "sepsis", "diabetes", "appendicitis",
        ],
        "required_disclaimer": "This is not a medical diagnosis.",
        "maximum_words": 80,
        "rejected_formats": ["URLs", "emojis", "markdown", "HTML"],
        "fever_requirement": "Advice to contact a doctor.",
    }

    environment_variables = {
        "PORT": "8001",
        "COOLDOWN_MINUTES": "30",
        "DATABASE_PATH": "backend/alerts.db",
        "ALLOWED_ORIGINS": "http://localhost:8000",
        "ADMIN_TOKEN": "unset",
        "FIREBASE_CREDENTIALS_JSON": "unset",
        "GOOGLE_APPLICATION_CREDENTIALS": "unset",
        "ADVICE_MODE": "template",
        "ANTHROPIC_API_KEY": "unset",
        "LLM_MODEL": "claude-haiku-5-5",
        "LIVE_MIN_READINGS": "18",
        "LIVE_TRAIN_DAYS": "3",
        "LIVE_MAX_GAP_HOURS": "6",
    }

    message_templates = {
        "Watch": "Temperature is rising above this child's usual pattern ({temperature:.1f} C). Keep monitoring. This is not a medical diagnosis.",
        "Fever": "Temperature is high ({temperature:.1f} C), well above this child's usual pattern. This is not a medical diagnosis. Consult a doctor if symptoms continue.",
    }

    test_counts = {
        folder: test_count(folder)
        for folder in ("data", "baseline", "detector", "backend")
    }

    numbers = {
        "dataset": {
            "children": int(children["child_id"].nunique()),
            "days": int(
                (
                    pd.to_datetime(children["timestamp"]).max()
                    - pd.to_datetime(children["timestamp"]).min()
                ).total_seconds() / 86400
            ) + 1,
            "readings": int(len(children)),
            "per_child": profiles,
        },
        "baseline": {
            child_id: {
                key: value
                for key, value in model.items()
            }
            for child_id, model in models.items()
        },
        "detector_constants": detector_constants,
        "metric_definitions": metric_definitions,
        "cohort_results": cohort.where(pd.notna(cohort), None).to_dict(orient="records"),
        "per_child_results": per_child.where(pd.notna(per_child), None).to_dict(orient="records"),
        "test_counts": test_counts,
        "api_endpoints": endpoint_list(),
        "message_templates": message_templates,
        "safety_rules": safety,
        "environment_variables": environment_variables,
        "file_tree": file_purposes(),
    }

    exact_cohort = pd.read_csv(PROJECT_ROOT / "data" / "results.csv")
    if not exact_cohort.equals(cohort):
        raise RuntimeError("Cohort result file changed while exporting report numbers.")

    for row in cohort.to_dict(orient="records"):
        emitted = next(
            item for item in numbers["cohort_results"]
            if item["detector"] == row["detector"]
        )
        for key, value in row.items():
            if pd.isna(value):
                continue
            if isinstance(value, float) and abs(float(emitted[key]) - value) > 1e-12:
                raise RuntimeError(
                    f"Verification mismatch in results.csv: {row['detector']} {key}"
                )

    (ASSET_DIR / "numbers.json").write_text(
        json.dumps(numbers, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    lines = [
        "# Report Numbers",
        "",
        "## Dataset",
        f"- Children: {numbers['dataset']['children']}",
        f"- Days: {numbers['dataset']['days']}",
        f"- Readings: {numbers['dataset']['readings']}",
        "",
        "### Per-child profile",
    ]
    for child_id, profile in profiles.items():
        lines.append(
            f"- `{child_id}`: mean healthy {profile['mean_healthy_temperature_c']:.6f} C; "
            f"healthy peak-minus-mean amplitude {profile['healthy_amplitude_peak_to_mean_c']:.6f} C; "
            f"fever episodes {profile['fever_episode_count']}; "
            f"peak {profile['peak_temperature_c']:.6f} C"
        )

    lines.extend(["", "## Baseline coefficients and residual SD"])
    for child_id, model in models.items():
        lines.append(
            f"- `{child_id}`: a={model['a']:.12g}, b={model['b']:.12g}, "
            f"c={model['c']:.12g}, d={model['d']:.12g}, "
            f"residual_sd={model['residual_sd']:.12g}, "
            f"train_days={model['train_days']}, n_train={model['n_train']}"
        )

    lines.extend(["", "## Detector constants"])
    for detector, constants in detector_constants.items():
        lines.append(f"- `{detector}`:")
        for key, value in constants.items():
            lines.append(f"  - `{key}`: {value}")

    lines.extend(["", "## Metric definitions"])
    for name, definition in metric_definitions.items():
        lines.append(f"- `{name}`: {definition}")

    lines.extend(["", "## Cohort results", "| " + " | ".join(cohort.columns) + " |",
                  "|" + "|".join("---" for _ in cohort.columns) + "|"])
    for row in cohort.itertuples(index=False, name=None):
        lines.append("| " + " | ".join("" if pd.isna(value) else str(value) for value in row) + " |")

    lines.extend(["", "## Per-child results", "| " + " | ".join(per_child.columns) + " |",
                  "|" + "|".join("---" for _ in per_child.columns) + "|"])
    for row in per_child.itertuples(index=False, name=None):
        lines.append("| " + " | ".join("" if pd.isna(value) else str(value) for value in row) + " |")

    lines.extend(["", "## Test counts"])
    for folder, count in test_counts.items():
        lines.append(f"- `{folder}`: {count}")

    lines.extend(["", "## API endpoints"])
    for endpoint in endpoint_list():
        lines.append(f"- `{endpoint}`")

    lines.extend(["", "## Message templates"])
    for level, template in message_templates.items():
        lines.append(f"- `{level}`: {template}")

    lines.extend(["", "## Safety rules"])
    for name, value in safety.items():
        lines.append(f"- `{name}`: {json.dumps(value, ensure_ascii=False)}")

    lines.extend(["", "## Environment variables"])
    for name, default in environment_variables.items():
        lines.append(f"- `{name}`: `{default}`")

    lines.extend(["", "## File tree and purposes"])
    for path, purpose in file_purposes().items():
        lines.append(f"- `{path}`: {purpose}")

    (ASSET_DIR / "numbers.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    exported = copy_and_resave_figures()
    build_architecture()

    captions = {
        "child-1-baseline.png": ("Child 1 baseline fitted from the first seven days.", "Chapter 4: Baseline"),
        "child-8-baseline.png": ("High-baseline child 8 baseline over the training and example window.", "Chapter 4: Baseline"),
        "child-9-baseline.png": ("Low-baseline child 9 baseline over the training and example window.", "Chapter 4: Baseline"),
        "detector-sensitivity.png": ("Cohort fever episode sensitivity by detector mode.", "Chapter 5: Evaluation"),
        "false-alarms-per-child-per-day.png": ("Cohort false alarms per child per day by detector mode.", "Chapter 5: Evaluation"),
        "fever-episode-week.png": ("A seven-day window containing a synthetic fever episode.", "Chapter 3: Dataset"),
        "high-baseline-child-8-detectors.png": ("Detector states for high-baseline child 8.", "Chapter 5: Evaluation"),
        "high-baseline-healthy-week.png": ("A healthy week for high-baseline child 7.", "Chapter 3: Dataset"),
        "low-baseline-child-9-detectors.png": ("Detector states for low-baseline child 9.", "Chapter 5: Evaluation"),
        "low-baseline-fever-episode.png": ("Low-baseline child 9 during a synthetic fever episode.", "Chapter 3: Dataset"),
        "robustness-false-alarms.png": ("Robustness stress-test false alarms.", "Chapter 6: Robustness"),
        "robustness-sensitivity.png": ("Robustness stress-test sensitivity.", "Chapter 6: Robustness"),
        "typical-normal-day.png": ("One normal day for typical child 1.", "Chapter 3: Dataset"),
    }
    figure_lines = ["# Report Figures", ""]
    for clean_name in sorted(exported):
        caption, chapter = captions.get(clean_name, ("Report figure.", "Chapter: Results"))
        figure_lines.extend([
            f"## {clean_name}",
            f"![{caption}](figures/{clean_name})",
            f"- Caption: {caption}",
            f"- Report chapter: {chapter}",
            "",
        ])
    figure_lines.extend([
        "## architecture.png",
        "![System architecture](architecture.png)",
        "- Caption: Data flow from simulated readings through detection, FastAPI, storage, push, and dashboard/advice components.",
        "- Report chapter: Chapter 2: System architecture",
        "",
    ])
    (ASSET_DIR / "figures.md").write_text("\n".join(figure_lines), encoding="utf-8")

    print(json.dumps({
        "dataset": numbers["dataset"]["children"],
        "readings": numbers["dataset"]["readings"],
        "test_counts": test_counts,
        "figures": len(exported) + 1,
    }, indent=2))


if __name__ == "__main__":
    main()
