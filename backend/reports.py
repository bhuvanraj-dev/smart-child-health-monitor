"""Downloadable PDF and JSON health reports from stored child records."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from fpdf import FPDF
from fpdf.enums import XPos, YPos

from backend import db
from backend.live import _evaluations, _models
from backend.security import get_current_user, require_child_access


router = APIRouter(prefix="/api/reports", tags=["reports"])


def _safe_text(value: Any) -> str:
    return str(value if value is not None else "—").encode(
        "latin-1", errors="replace"
    ).decode("latin-1")


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _gather_report_data(
    child_id: str,
    start_date: str | None,
    end_date: str | None,
) -> dict[str, Any]:
    profile = db.get_child_profile(child_id) or {"child_id": child_id, "display_name": child_id}
    readings = db.list_live_readings(child_id)
    model = _models().get(child_id)
    evaluated = _evaluations(readings, model)

    start_dt = _parse_iso(start_date)
    end_dt = _parse_iso(end_date)

    filtered_readings = [
        r
        for r in evaluated
        if (not start_dt or _parse_iso(r["timestamp"]) >= start_dt)  # type: ignore[operator]
        and (not end_dt or _parse_iso(r["timestamp"]) <= end_dt)  # type: ignore[operator]
    ]
    alerts = [
        a
        for a in db.list_alerts(child_id=child_id, limit=500)
        if (not start_dt or _parse_iso(a["timestamp"]) >= start_dt)  # type: ignore[operator]
        and (not end_dt or _parse_iso(a["timestamp"]) <= end_dt)  # type: ignore[operator]
    ]

    temps = [float(r["temperature_c"]) for r in filtered_readings]
    state_counts = {"Normal": 0, "Watch": 0, "Fever": 0, "Learning": 0}
    for r in filtered_readings:
        state_key = str(r.get("personalized_state") or "Learning")
        state_counts[state_key] = state_counts.get(state_key, 0) + 1

    sources = sorted({str(r["source"]) for r in filtered_readings})
    return {
        "child_id": child_id,
        "display_name": profile.get("display_name", child_id),
        "age_months": profile.get("age_months"),
        "start_date": start_date or (filtered_readings[0]["timestamp"] if filtered_readings else "All"),
        "end_date": end_date or (filtered_readings[-1]["timestamp"] if filtered_readings else "All"),
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "reading_count": len(filtered_readings),
        "min_temp": round(min(temps), 2) if temps else None,
        "max_temp": round(max(temps), 2) if temps else None,
        "mean_temp": round(sum(temps) / len(temps), 2) if temps else None,
        "state_counts": state_counts,
        "sources": sources,
        "baseline_model": model,
        "readings": filtered_readings,
        "alerts": alerts,
    }


def _render_pdf(report: dict[str, Any]) -> bytes:
    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=14)
    pdf.add_page()

    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 10, "Smart Child Health Monitor - Health Report", ln=True)
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(80, 95, 110)
    pdf.cell(
        0,
        6,
        _safe_text(
            f"Generated: {report['generated_at']} | Non-diagnostic monitoring summary"
        ),
        new_x=XPos.LMARGIN, new_y=YPos.NEXT,
    )
    pdf.ln(3)

    pdf.set_text_color(20, 40, 60)
    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "1. Child Information & Date Range", ln=True)
    pdf.set_font("Helvetica", "", 10)
    pdf.cell(0, 6, _safe_text(f"Child ID: {report['child_id']} ({report['display_name']})"), ln=True)
    if report.get("age_months") is not None:
        pdf.cell(0, 6, _safe_text(f"Age (months): {report['age_months']}"), ln=True)
    pdf.cell(0, 6, _safe_text(f"Date range: {report['start_date']} to {report['end_date']}"), ln=True)
    pdf.cell(
        0,
        6,
        _safe_text(
            "Data sources: " + (", ".join(report["sources"]) if report["sources"] else "None recorded")
        ),
        new_x=XPos.LMARGIN, new_y=YPos.NEXT,
    )
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "2. Health Status & Temperature Trend Summary", ln=True)
    pdf.set_font("Helvetica", "", 10)
    pdf.cell(0, 6, _safe_text(f"Total stored readings: {report['reading_count']}"), ln=True)
    if report["mean_temp"] is not None:
        pdf.cell(
            0,
            6,
            _safe_text(
                f"Min: {report['min_temp']} C | Mean: {report['mean_temp']} C | Max: {report['max_temp']} C"
            ),
            new_x=XPos.LMARGIN, new_y=YPos.NEXT,
        )
    sc = report["state_counts"]
    pdf.cell(
        0,
        6,
        _safe_text(
            f"States - Normal: {sc.get('Normal', 0)}, Watch: {sc.get('Watch', 0)}, "
            f"Fever: {sc.get('Fever', 0)}, Learning: {sc.get('Learning', 0)}"
        ),
        new_x=XPos.LMARGIN, new_y=YPos.NEXT,
    )
    if report["baseline_model"]:
        model = report["baseline_model"]
        pdf.cell(
            0,
            6,
            _safe_text(
                f"Personalized baseline: mean={model['a']:.2f} C, residual_sd={model['residual_sd']:.2f} C"
            ),
            new_x=XPos.LMARGIN, new_y=YPos.NEXT,
        )
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, f"3. Alert History ({len(report['alerts'])} records)", ln=True)
    pdf.set_font("Helvetica", "", 9)
    if not report["alerts"]:
        pdf.cell(0, 6, "No alerts recorded in the selected date range.", ln=True)
    else:
        for alert in report["alerts"][:40]:
            line = (
                f"{alert['timestamp']} | {alert['level']} | {float(alert['temperature']):.1f} C | "
                f"status={alert.get('status', 'active')} | src={alert.get('data_source', 'live')}"
            )
            pdf.multi_cell(0, 5, _safe_text(line))
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "4. Reading History (most recent 50)", ln=True)
    pdf.set_font("Helvetica", "", 9)
    if not report["readings"]:
        pdf.cell(0, 6, "No readings recorded in the selected date range.", ln=True)
    else:
        for item in list(reversed(report["readings"]))[:50]:
            expected = (
                f"{float(item['expected_temp']):.2f} C"
                if item.get("expected_temp") is not None
                else "learning"
            )
            line = (
                f"{item['timestamp']} | {float(item['temperature_c']):.2f} C | "
                f"baseline={expected} | state={item['personalized_state']} | source={item['source']}"
            )
            pdf.multi_cell(0, 5, _safe_text(line))

    pdf.ln(4)
    pdf.set_font("Helvetica", "I", 8)
    pdf.multi_cell(
        0,
        4,
        "Disclaimer: This report summarizes stored monitoring readings and is not a medical diagnosis. Consult a qualified clinician for medical advice.",
    )
    return bytes(pdf.output())


@router.get("/child/{child_id}/summary")
def get_report_summary(
    child_id: str,
    start_date: str | None = Query(default=None),
    end_date: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    require_child_access(child_id, user)
    return _gather_report_data(child_id, start_date, end_date)


@router.get("/child/{child_id}/pdf")
def download_child_pdf_report(
    child_id: str,
    start_date: str | None = Query(default=None),
    end_date: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
) -> Response:
    require_child_access(child_id, user)
    report = _gather_report_data(child_id, start_date, end_date)
    pdf_bytes = _render_pdf(report)
    filename = f"health-report-{child_id}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Report-Readings": str(report["reading_count"]),
        },
    )
