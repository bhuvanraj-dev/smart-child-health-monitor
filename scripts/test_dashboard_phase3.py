"""Verification suite for Phase 3 web dashboard enhancements and dark mode."""

from __future__ import annotations

import re
import sys
from pathlib import Path

from fastapi.testclient import TestClient

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from scripts.check_dom_refs import DOMParser, extract_references  # noqa: E402
from scripts.contrast_check import contrast  # noqa: E402
from backend import db, live  # noqa: E402
from backend.main import app  # noqa: E402


DARK_MODE_PAIRS = [
    ("Dark body text on card", "#D8E6EF", "#13222E"),
    ("Dark muted text on card", "#93AEBF", "#13222E"),
    ("Dark heading on base", "#E8F4F8", "#0B151D"),
    ("Dark primary button text", "#062129", "#39B4C6"),
    ("Dark normal badge", "#6CE09C", "#133824"),
    ("Dark watch badge", "#FFD166", "#3B2B0D"),
    ("Dark fever badge", "#FF8A80", "#42191A"),
    ("Dark error banner", "#FFB4AB", "#3D1618"),
]


def test_all_dashboard_dom_references() -> None:
    parser = DOMParser()
    parser.feed((PROJECT_ROOT / "app" / "dashboard.html").read_text(encoding="utf-8"))

    js_files = [
        PROJECT_ROOT / "app" / "dashboard.js",
        PROJECT_ROOT / "app" / "parent.js",
        PROJECT_ROOT / "app" / "clinician.js",
        PROJECT_ROOT / "app" / "theme.js",
        PROJECT_ROOT / "app" / "monitoring.js",
        PROJECT_ROOT / "app" / "simulation_ai.js",
    ]
    missing_ids: set[str] = set()
    for path in js_files:
        ids, _, _ = extract_references(path.read_text(encoding="utf-8"))
        missing_ids |= (ids - parser.ids)
    assert not missing_ids, f"Missing DOM IDs referenced by JS: {sorted(missing_ids)}"


def test_dark_mode_wcag_contrast() -> None:
    failures = []
    for label, fg, bg in DARK_MODE_PAIRS:
        ratio = contrast(fg, bg)
        if ratio < 4.5:
            failures.append(f"{label}: {ratio:.2f}:1")
    assert not failures, f"Dark mode contrast failures: {failures}"


def test_dashboard_assets_and_theme_tokens_served(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "phase3.db")
    monkeypatch.setattr(live, "MODEL_PATH", tmp_path / "phase3_models.json")
    db.initialize_db()

    with TestClient(app) as client:
        html = client.get("/dashboard.html")
        assert html.status_code == 200
        body = html.text
        for required_id in [
            "tab-parent",
            "tab-clinician",
            "tab-live",
            "tab-evaluation",
            "tab-about",
            "tab-realtime",
            "tab-profiles",
            "tab-analytics",
            "tab-operations",
            "theme-select",
            "theme-toggle",
            "ws-status-pill",
            "ov-total-children",
            "rt-stale-warning",
            "an-pdf-btn",
        ]:
            assert f'id="{required_id}"' in body

        for asset in [
            "/dashboard.css",
            "/parent.css",
            "/clinician.css",
            "/monitoring.css",
            "/theme.js",
            "/monitoring.js",
        ]:
            res = client.get(asset)
            assert res.status_code == 200, f"Failed to serve {asset}"
            if asset == "/dashboard.css":
                assert '[data-theme="dark"]' in res.text
