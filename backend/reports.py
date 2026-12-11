"""Downloadable PDF and JSON health reports from stored child records."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from fpdf import FPDF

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
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Invalid date/time format: {value}") from exc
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
    if start_dt and end_dt and start_dt > end_dt:
        raise HTTPException(
            status_code=422,
            detail="Start date must be on or before end date.",
        )

    dedup: dict[datetime, dict[str, Any]] = {}
    for item in evaluated:
        ts = _parse_iso(item.get("timestamp"))
        if ts is None:
            continue
        if start_dt and ts < start_dt:
            continue
        if end_dt and ts > end_dt:
            continue
        temp = item.get("temperature_c")
        if temp is None:
            continue
        dedup[ts] = item
    filtered_readings = [dedup[ts] for ts in sorted(dedup)]

    alerts = []
    for a in db.list_alerts(child_id=child_id, limit=500):
        ts = _parse_iso(a.get("timestamp"))
        if ts is None:
            continue
        if start_dt and ts < start_dt:
            continue
        if end_dt and ts > end_dt:
            continue
        alerts.append(a)

    temps = [float(r["temperature_c"]) for r in filtered_readings]
    state_counts = {"Normal": 0, "Watch": 0, "Fever": 0, "Learning": 0}
    fever_episodes = 0
    in_fever = False
    for r in filtered_readings:
        state_key = str(r.get("personalized_state") or "Learning")
        state_counts[state_key] = state_counts.get(state_key, 0) + 1
        is_fever = state_key == "Fever" or str(r.get("fixed_state")) == "Fever"
        if is_fever and not in_fever:
            fever_episodes += 1
        in_fever = is_fever

    sources = sorted({str(r["source"]) for r in filtered_readings})
    return {
        "child_id": child_id,
        "display_name": profile.get("display_name", child_id),
        "age_months": profile.get("age_months"),
        "start_date": start_date or (filtered_readings[0]["timestamp"] if filtered_readings else "All"),
        "end_date": end_date or (filtered_readings[-1]["timestamp"] if filtered_readings else "All"),
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "reading_count": len(filtered_readings),
        "fever_episodes": fever_episodes,
        "min_temp": round(min(temps), 2) if temps else None,
        "max_temp": round(max(temps), 2) if temps else None,
        "mean_temp": round(sum(temps) / len(temps), 2) if temps else None,
        "state_counts": state_counts,
        "sources": sources,
        "baseline_model": model,
        "readings": filtered_readings,
        "alerts": alerts,
    }


def _pdf_line(pdf: FPDF, height: float, text: str) -> None:
    pdf.set_x(pdf.l_margin)
    pdf.cell(pdf.w - pdf.l_margin - pdf.r_margin, height, _safe_text(text))
    pdf.ln()


def _pdf_multiline(pdf: FPDF, height: float, text: str) -> None:
    pdf.set_x(pdf.l_margin)
    pdf.multi_cell(pdf.w - pdf.l_margin - pdf.r_margin, height, _safe_text(text))
    pdf.ln()


def _render_pdf(report: dict[str, Any]) -> bytes:
    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=14)
    pdf.add_page()

    pdf.set_font("Helvetica", "B", 16)
    _pdf_line(pdf, 10, "Smart Child Health Monitor - Health Report")
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(80, 95, 110)
    _pdf_line(
        pdf,
        6,
        f"Generated: {report['generated_at']} | Non-diagnostic monitoring summary",
    )
    pdf.ln(3)

    pdf.set_text_color(20, 40, 60)
    pdf.set_font("Helvetica", "B", 12)
    _pdf_line(pdf, 8, "1. Child Information & Date Range")
    pdf.set_font("Helvetica", "", 10)
    _pdf_line(pdf, 6, f"Child ID: {report['child_id']} ({report['display_name']})")
    if report.get("age_months") is not None:
        _pdf_line(pdf, 6, f"Age (months): {report['age_months']}")
    _pdf_line(pdf, 6, f"Date range: {report['start_date']} to {report['end_date']}")
    _pdf_line(
        pdf,
        6,
        "Data sources: " + (", ".join(report["sources"]) if report["sources"] else "None recorded"),
    )
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 12)
    _pdf_line(pdf, 8, "2. Health Status & Temperature Trend Summary")
    pdf.set_font("Helvetica", "", 10)
    _pdf_line(
        pdf,
        6,
        f"Total valid readings: {report['reading_count']} | Fever episodes: {report.get('fever_episodes', 0)}",
    )
    if report["mean_temp"] is not None:
        _pdf_line(
            pdf,
            6,
            f"Min: {report['min_temp']} C | Mean: {report['mean_temp']} C | Max: {report['max_temp']} C",
        )
    sc = report["state_counts"]
    _pdf_line(
        pdf,
        6,
        f"States - Normal: {sc.get('Normal', 0)}, Watch: {sc.get('Watch', 0)}, "
        f"Fever: {sc.get('Fever', 0)}, Learning: {sc.get('Learning', 0)}",
    )
    if report["baseline_model"]:
        model = report["baseline_model"]
        _pdf_line(
            pdf,
            6,
            f"Personalized baseline: mean={model['a']:.2f} C, residual_sd={model['residual_sd']:.2f} C",
        )
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 12)
    _pdf_line(pdf, 8, f"3. Alert History ({len(report['alerts'])} records)")
    pdf.set_font("Helvetica", "", 9)
    if not report["alerts"]:
        _pdf_line(pdf, 6, "No alerts recorded in the selected date range.")
    else:
        for alert in report["alerts"][:40]:
            line = (
                f"{alert['timestamp']} | {alert['level']} | {float(alert['temperature']):.1f} C | "
                f"status={alert.get('status', 'active')} | src={alert.get('data_source', 'live')}"
            )
            _pdf_multiline(pdf, 5, line)
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 12)
    _pdf_line(pdf, 8, "4. Reading History (most recent 50)")
    pdf.set_font("Helvetica", "", 9)
    if not report["readings"]:
        _pdf_line(pdf, 6, "No readings recorded in the selected date range.")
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
            _pdf_multiline(pdf, 5, line)

    pdf.ln(4)
    pdf.set_font("Helvetica", "I", 8)
    _pdf_multiline(
        pdf,
        4,
        "Disclaimer: This report summarizes stored monitoring readings and is not a medical diagnosis. Consult a qualified clinician for medical advice.",
    )
    # fpdf 1.7.2 output() may raise UnicodeEncodeError; use file output then read
    import io
    import tempfile
    import os
    tmp = None
    try:
        tmp = tempfile.NamedTemporaryFile(delete=False, suffix='.pdf')
        pdf.output(tmp.name)
        with open(tmp.name, 'rb') as f:
            pdf_bytes = f.read()
    finally:
        if tmp and os.path.exists(tmp.name):
            try:
                os.unlink(tmp.name)
            except PermissionError:
                pass
    return pdf_bytes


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
    if report["reading_count"] == 0 and not report["alerts"]:
        raise HTTPException(
            status_code=422,
            detail="No health readings or alerts found for this child in the selected date range.",
        )
    pdf_bytes = _render_pdf(report)
    filename = f"health-report-{child_id}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Report-Readings": str(report["reading_count"]),
            "Access-Control-Expose-Headers": "Content-Disposition, X-Report-Readings",
        },
    )
