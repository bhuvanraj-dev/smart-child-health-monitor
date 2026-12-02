"""Shared multilingual AI voice assistant grounded in live monitoring, alerts, and predictions."""

from __future__ import annotations

import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from backend import db
from backend.platform_api import _build_child_summary, _visible_child_ids
from backend.prediction import predict_for_child
from backend.security import authorized_child_ids, get_current_user
from backend.simulation_engine import engine as sim_engine


router = APIRouter(prefix="/api/assistant", tags=["assistant"])

SUPPORTED_LANGUAGES = [
    {"code": "en", "label": "English", "bcp47": "en-US"},
    {"code": "hi", "label": "हिन्दी (Hindi)", "bcp47": "hi-IN"},
    {"code": "kn", "label": "ಕನ್ನಡ (Kannada)", "bcp47": "kn-IN"},
    {"code": "ta", "label": "தமிழ் (Tamil)", "bcp47": "ta-IN"},
    {"code": "es", "label": "Español (Spanish)", "bcp47": "es-ES"},
    {"code": "fr", "label": "Français (French)", "bcp47": "fr-FR"},
]

DISCLAIMERS = {
    "en": "Note: This is a monitoring system, not a medical diagnosis, and does not replace clinical advice.",
    "hi": "नोट: यह एक निगरानी प्रणाली है, चिकित्सा निदान नहीं है, और डॉक्टर की सलाह का विकल्प नहीं है।",
    "kn": "ಗಮನಿಸಿ: ಇದು ಮೇಲ್ವಿಚಾರಣಾ ವ್ಯವಸ್ಥೆಯಾಗಿದ್ದು ವೈದ್ಯಕೀಯ ರೋಗನಿರ್ಣಯವಲ್ಲ ಮತ್ತು ವೈದ್ಯರ ಸಲಹೆಗೆ ಬದಲಿಯಲ್ಲ.",
    "ta": "குறிப்பு: இது ஒரு கண்காணிப்பு அமைப்பு மட்டுமே; மருத்துவ நோயறிதல் அல்ல, மருத்துவர் ஆலோசனைக்கு மாற்றாகாது.",
    "es": "Nota: Este es un sistema de monitoreo, no un diagnóstico médico, y no reemplaza el consejo clínico.",
    "fr": "Remarque : Ceci est un système de surveillance, pas un diagnostic médical, et ne remplace pas un avis médical.",
}

LANGUAGE_HEADERS = {
    "en": {
        "overview": "Monitoring summary across {total} children: {normal} normal, {elevated} elevated (Watch/Fever), and {active_alerts} active alerts.",
        "normal_count": "{normal} of {total} monitored children are currently in Normal state.",
        "elevated_count": "{elevated} of {total} children currently have elevated temperatures ({names}).",
        "no_elevated": "None of the {total} monitored children currently have elevated temperatures.",
        "active_alerts": "There are {count} active alerts across: {children}.",
        "no_active_alerts": "There are currently no active alerts.",
        "today_activity": "Today's monitoring recorded {readings} readings and {alerts} alerts across {total} children.",
        "unack_alerts": "There are {count} unacknowledged alerts: {summary}.",
        "no_unack": "All alerts have been acknowledged or resolved.",
        "child_temp": "{name} is at {temp:.1f}°C ({state}), baseline {baseline}, trend {trend}.",
        "child_no_data": "{name} currently has no recorded readings.",
        "highest_risk": "Highest experimental fever risk is {name} at {risk:.0f}% ({category}) over the next {horizon}h. Threshold state is {state}.",
        "no_prediction": "Insufficient sequential readings yet to compute a reliable fever risk forecast.",
    },
    "hi": {
        "overview": "कुल {total} बच्चों की निगरानी सारांश: {normal} सामान्य, {elevated} बढ़ा हुआ तापमान (Watch/Fever), और {active_alerts} सक्रिय अलर्ट।",
        "normal_count": "{total} में से {normal} बच्चे वर्तमान में सामान्य स्थिति में हैं।",
        "elevated_count": "{total} में से {elevated} बच्चों का तापमान बढ़ा हुआ है ({names})।",
        "no_elevated": "वर्तमान में किसी भी बच्चे का तापमान बढ़ा हुआ नहीं है।",
        "active_alerts": "सक्रिय अलर्ट की संख्या {count} है ({children})।",
        "no_active_alerts": "वर्तमान में कोई सक्रिय अलर्ट नहीं है।",
        "today_activity": "आज {total} बच्चों में {readings} रीडिंग और {alerts} अलर्ट दर्ज किए गए।",
        "unack_alerts": "{count} अलर्ट अभी तक स्वीकार (acknowledge) नहीं किए गए हैं: {summary}।",
        "no_unack": "सभी अलर्ट स्वीकार या हल कर दिए गए हैं।",
        "child_temp": "{name} का तापमान {temp:.1f}°C ({state}) है, बेसलाइन {baseline}, ट्रेंड {trend}।",
        "child_no_data": "{name} के लिए अभी कोई रीडिंग उपलब्ध नहीं है।",
        "highest_risk": "सबसे अधिक प्रयोगात्मक बुखार जोखिम {name} में {horizon} घंटे में {risk:.0f}% ({category}) है। वर्तमान स्थिति {state} है।",
        "no_prediction": "बुखार पूर्वानुमान के लिए अभी पर्याप्त क्रमिक रीडिंग उपलब्ध नहीं हैं।",
    },
    "kn": {
        "overview": "ಒಟ್ಟು {total} ಮಕ್ಕಳ ಮೇಲ್ವಿಚಾರಣೆ: {normal} ಸಾಮಾನ್ಯ, {elevated} ಹೆಚ್ಚಾದ ತಾಪಮಾನ (Watch/Fever), ಮತ್ತು {active_alerts} ಸಕ್ರಿಯ ಎಚ್ಚರಿಕೆಗಳು.",
        "normal_count": "{total} ಮಕ್ಕಳಲ್ಲಿ {normal} ಮಕ್ಕಳು ಪ್ರಸ್ತುತ ಸಾಮಾನ್ಯ ಸ್ಥಿತಿಯಲ್ಲಿದ್ದಾರೆ.",
        "elevated_count": "{total} ಮಕ್ಕಳಲ್ಲಿ {elevated} ಮಕ್ಕಳಿಗೆ ತಾಪಮಾನ ಹೆಚ್ಚಾಗಿದೆ ({names}).",
        "no_elevated": "ಪ್ರಸ್ತುತ ಯಾವುದೇ ಮಗುವಿಗೆ ತಾಪಮಾನ ಹೆಚ್ಚಾಗಿಲ್ಲ.",
        "active_alerts": "ಪ್ರಸ್ತುತ {count} ಸಕ್ರಿಯ ಎಚ್ಚರಿಕೆಗಳಿವೆ ({children}).",
        "no_active_alerts": "ಪ್ರಸ್ತುತ ಯಾವುದೇ ಸಕ್ರಿಯ ಎಚ್ಚರಿಕೆಗಳಿಲ್ಲ.",
        "today_activity": "ಇಂದು {total} ಮಕ್ಕಳಲ್ಲಿ {readings} ರೀಡಿಂಗ್‌ಗಳು ಮತ್ತು {alerts} ಎಚ್ಚರಿಕೆಗಳು ದಾಖಲಾಗಿವೆ.",
        "unack_alerts": "{count} ಎಚ್ಚರಿಕೆಗಳನ್ನು ಇನ್ನೂ ದೃಢೀಕರಿಸಲಾಗಿಲ್ಲ: {summary}.",
        "no_unack": "ಎಲ್ಲಾ ಎಚ್ಚರಿಕೆಗಳನ್ನು ಪರಿಶೀಲಿಸಲಾಗಿದೆ.",
        "child_temp": "{name} ತಾಪಮಾನ {temp:.1f}°C ({state}), ಬೇಸ್‌ಲೈನ್ {baseline}, ಟ್ರೆಂಡ್ {trend}.",
        "child_no_data": "{name} ಗೆ ಯಾವುದೇ ರೀಡಿಂಗ್ ಲಭ್ಯವಿಲ್ಲ.",
        "highest_risk": "ಹೆಚ್ಚಿನ ಪ್ರಾಯೋಗಿಕ ಜ್ವರ ಅಪಾಯ {name} ನಲ್ಲಿ ಮುಂದಿನ {horizon} ಗಂಟೆಗಳಲ್ಲಿ {risk:.0f}% ({category}). ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ {state}.",
        "no_prediction": "ಜ್ವರ ಮುನ್ಸೂಚನೆಗೆ ಸಾಕಷ್ಟು ನಿರಂತರ ರೀಡಿಂಗ್‌ಗಳು ಇನ್ನೂ ಲಭ್ಯವಿಲ್ಲ.",
    },
    "ta": {
        "overview": "மொத்த {total} குழந்தைகளின் கண்காணிப்பு: {normal} இயல்பு நிலை, {elevated} உயர்ந்த வெப்பநிலை (Watch/Fever), {active_alerts} செயலில் உள்ள எச்சரிக்கைகள்.",
        "normal_count": "{total} குழந்தைகளில் {normal} குழந்தைகள் தற்போது இயல்பு நிலையில் உள்ளனர்.",
        "elevated_count": "{total} குழந்தைகளில் {elevated} குழந்தைகளுக்கு வெப்பநிலை உயர்ந்துள்ளது ({names}).",
        "no_elevated": "தற்போது எந்தக் குழந்தைக்கும் வெப்பநிலை உயரவில்லை.",
        "active_alerts": "தற்போது {count} செயலில் உள்ள எச்சரிக்கைகள் உள்ளன ({children}).",
        "no_active_alerts": "தற்போது செயலில் உள்ள எச்சரிக்கைகள் இல்லை.",
        "today_activity": "இன்று {total} குழந்தைகளில் {readings} அளவீடுகளும் {alerts} எச்சரிக்கைகளும் பதிவாகியுள்ளன.",
        "unack_alerts": "{count} எச்சரிக்கைகள் இன்னும் ஒப்புக்கொள்ளப்படவில்லை: {summary}.",
        "no_unack": "அனைத்து எச்சரிக்கைகளும் கவனிக்கப்பட்டுள்ளன.",
        "child_temp": "{name} வெப்பநிலை {temp:.1f}°C ({state}), அடிப்படை {baseline}, போக்கு {trend}.",
        "child_no_data": "{name} க்கு அளவீடுகள் எதுவும் இல்லை.",
        "highest_risk": "அதிகபட்ச சோதனைக் காய்ச்சல் அபாயம் {name} க்கு அடுத்த {horizon} மணி நேரத்தில் {risk:.0f}% ({category}). தற்போதைய நிலை {state}.",
        "no_prediction": "காய்ச்சல் கணிப்புக்கு போதுமான தொடர்ச்சியான அளவீடுகள் இல்லை.",
    },
    "es": {
        "overview": "Resumen de {total} niños: {normal} normales, {elevated} con temperatura elevada (Watch/Fever) y {active_alerts} alertas activas.",
        "normal_count": "{normal} de {total} niños están actualmente en estado Normal.",
        "elevated_count": "{elevated} de {total} niños tienen temperatura elevada ({names}).",
        "no_elevated": "Ninguno de los {total} niños tiene temperatura elevada ahora.",
        "active_alerts": "Hay {count} alertas activas en: {children}.",
        "no_active_alerts": "No hay alertas activas actualmente.",
        "today_activity": "Hoy se registraron {readings} lecturas y {alerts} alertas en {total} niños.",
        "unack_alerts": "Hay {count} alertas sin confirmar: {summary}.",
        "no_unack": "Todas las alertas han sido confirmadas o resueltas.",
        "child_temp": "{name} está en {temp:.1f}°C ({state}), línea base {baseline}, tendencia {trend}.",
        "child_no_data": "{name} aún no tiene lecturas registradas.",
        "highest_risk": "El mayor riesgo experimental de fiebre es {name} con {risk:.0f}% ({category}) en {horizon}h. Estado actual: {state}.",
        "no_prediction": "Aún no hay suficientes lecturas secuenciales para estimar el riesgo.",
    },
    "fr": {
        "overview": "Résumé sur {total} enfants : {normal} normaux, {elevated} avec température élevée (Watch/Fever) et {active_alerts} alertes actives.",
        "normal_count": "{normal} enfants sur {total} sont actuellement à l'état Normal.",
        "elevated_count": "{elevated} enfants sur {total} ont une température élevée ({names}).",
        "no_elevated": "Aucun des {total} enfants n'a de température élevée actuellement.",
        "active_alerts": "Il y a {count} alertes actives pour : {children}.",
        "no_active_alerts": "Aucune alerte active actuellement.",
        "today_activity": "Aujourd'hui : {readings} mesures et {alerts} alertes enregistrées sur {total} enfants.",
        "unack_alerts": "{count} alertes non acquittées : {summary}.",
        "no_unack": "Toutes les alertes ont été acquittées ou résolues.",
        "child_temp": "{name} est à {temp:.1f}°C ({state}), référence {baseline}, tendance {trend}.",
        "child_no_data": "{name} n'a pas encore de mesure enregistrée.",
        "highest_risk": "Le risque expérimental le plus élevé concerne {name} à {risk:.0f}% ({category}) sur {horizon}h. État actuel : {state}.",
        "no_prediction": "Pas assez de mesures séquentielles pour établir une prévision fiable.",
    },
}


class AssistantQueryRequest(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    language: Literal["en", "hi", "kn", "ta", "es", "fr"] = "en"
    child_id: str | None = Field(default=None, max_length=30)
    history: list[dict[str, str]] = Field(default_factory=list, max_length=20)


def _resolve_child_id(
    query: str,
    context_child_id: str | None,
    summaries: list[dict[str, Any]],
) -> str | None:
    q = query.lower()
    # Match "child 3", "child_3", "child3"
    m = re.search(r"\bchild[\s_-]*(\d{1,2})\b", q)
    if m:
        candidate = f"child_{int(m.group(1))}"
        if any(s["child_id"] == candidate for s in summaries):
            return candidate
    for s in summaries:
        cid = s["child_id"].lower()
        name = str(s["display_name"]).lower()
        if cid in q or name in q:
            return str(s["child_id"])
    cohort_keywords = ("overview", "all children", "10 children", "how many children", "cohort", "everyone", "any fever")
    if any(kw in q for kw in cohort_keywords):
        return None
    if context_child_id and any(s["child_id"] == context_child_id for s in summaries):
        return context_child_id
    return None


def _today_counts(child_ids: list[str]) -> tuple[int, int]:
    cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
    readings_today = 0
    for cid in child_ids:
        for row in db.list_live_readings(cid):
            if datetime.fromisoformat(row["timestamp"]) >= cutoff:
                readings_today += 1
    alerts_today = sum(
        1
        for a in db.list_alerts(child_ids=child_ids, limit=500)
        if datetime.fromisoformat(a["timestamp"]) >= cutoff
    )
    return readings_today, alerts_today


def answer_assistant_query(
    *,
    query: str,
    language: str,
    context_child_id: str | None,
    user: dict[str, Any],
) -> dict[str, Any]:
    lang = language if language in LANGUAGE_HEADERS else "en"
    tpl = LANGUAGE_HEADERS[lang]
    disclaimer = DISCLAIMERS[lang]

    child_ids = _visible_child_ids(user)
    summaries = [_build_child_summary(cid) for cid in child_ids]
    allowed = authorized_child_ids(user)
    all_alerts = db.list_alerts(child_ids=allowed, limit=200)
    active_alerts = [a for a in all_alerts if a["status"] == "active"]
    unack_alerts = [a for a in all_alerts if a["status"] == "active"]

    target_child_id = _resolve_child_id(query, context_child_id, summaries)
    q_lower = query.lower()

    normal_children = [s for s in summaries if s["health_status"] == "Normal"]
    elevated_children = [s for s in summaries if s["health_status"] in {"Watch", "Fever"}]

    # Intent routing covering all required query groups (overall, child-specific, prediction, alerts)
    is_prediction = any(
        kw in q_lower
        for kw in (
            "predict", "risk", "forecast", "likely", "episode", "factor",
            "future", "next", "जोखिम", "पूर्वानुमान", "ಮುನ್ಸೂಚನೆ", "கணிப்பு", "riesgo", "prévision",
        )
    )
    is_alert = any(
        kw in q_lower
        for kw in (
            "alert", "unacknowledged", "acknowledge", "why", "generated",
            "अलर्ट", "ಎಚ್ಚರಿಕೆ", "எச்சரிக்கை", "alerta", "alerte",
        )
    )
    is_history = any(
        kw in q_lower
        for kw in ("history", "trend", "increasing", "rising", "falling", "compare", "baseline")
    )
    is_today = any(kw in q_lower for kw in ("today", "activity", "summary", "summarize", "आज", "ಇಂದು", "இன்று", "hoy", "aujourd"))

    nav: dict[str, Any] = {"tab": "tab-realtime", "mobile_screen": "Home", "child_id": target_child_id}
    intent = "overall_overview"
    data_snapshot: dict[str, Any] = {
        "total_children": len(summaries),
        "normal_count": len(normal_children),
        "elevated_count": len(elevated_children),
        "active_alerts_count": len(active_alerts),
        "simulation_running": sim_engine.running and not sim_engine.paused,
    }

    body_parts: list[str] = []

    if is_prediction:
        intent = "prediction"
        nav = {"tab": "tab-predictions", "mobile_screen": "Predictions", "child_id": target_child_id}
        preds = [predict_for_child(cid, horizon_hours=12) for cid in child_ids]
        valid_preds = [p for p in preds if p.get("estimated_risk") is not None]
        valid_preds.sort(key=lambda p: p["estimated_risk"], reverse=True)

        if target_child_id:
            target_pred = next((p for p in preds if p["child_id"] == target_child_id), None)
            if target_pred and target_pred.get("estimated_risk") is not None:
                factors_txt = ", ".join(
                    f"{f['label']} ({f['value']})" for f in target_pred["contributing_factors"][:3]
                )
                hist = target_pred["historical_episodes"]
                body_parts.append(
                    tpl["highest_risk"].format(
                        name=target_pred["display_name"],
                        risk=target_pred["risk_percent"],
                        category=target_pred["risk_category"],
                        horizon=target_pred["horizon_hours"],
                        state=target_pred["threshold_state"],
                    )
                )
                if lang == "en":
                    body_parts.append(
                        f"Contributing factors: {factors_txt or 'baseline deviation'}. "
                        f"Historical episodes recorded: {hist['count']} (avg duration {hist['avg_duration_hours']}h)."
                    )
                data_snapshot["prediction"] = target_pred
            else:
                body_parts.append(tpl["no_prediction"])
        elif valid_preds:
            top = valid_preds[0]
            likely = [p for p in valid_preds if p["estimated_risk"] >= 0.40]
            body_parts.append(
                tpl["highest_risk"].format(
                    name=top["display_name"],
                    risk=top["risk_percent"],
                    category=top["risk_category"],
                    horizon=top["horizon_hours"],
                    state=top["threshold_state"],
                )
            )
            if lang == "en":
                factors_txt = ", ".join(
                    f"{f['label']} ({f['value']})" for f in top["contributing_factors"][:3]
                )
                body_parts.append(
                    f"Children at Elevated/High predicted risk (>=40%): "
                    f"{', '.join(p['display_name'] for p in likely) if likely else 'None currently'}. "
                    f"Top factors for {top['display_name']}: {factors_txt}. "
                    f"Historical episodes for {top['display_name']}: {top['historical_episodes']['count']}."
                )
            data_snapshot["highest_risk_child"] = top["child_id"]
            data_snapshot["top_risk_percent"] = top["risk_percent"]
        else:
            body_parts.append(tpl["no_prediction"])

    elif target_child_id and (not is_alert or "last alert" in q_lower or "this alert" in q_lower):
        summary = next(s for s in summaries if s["child_id"] == target_child_id)
        last_valid = summary["last_valid_reading"]
        if is_alert:
            intent = "child_last_alert"
            nav = {"tab": "tab-operations", "mobile_screen": "Alerts", "child_id": target_child_id}
            child_alerts = db.list_alerts(child_id=target_child_id, limit=5)
            if child_alerts:
                latest_a = child_alerts[0]
                base = (
                    f"{last_valid['expected_temp']:.2f}°C"
                    if last_valid and last_valid.get("expected_temp") is not None
                    else "learning"
                )
                body_parts.append(
                    f"Latest alert for {summary['display_name']}: {latest_a['level']} at "
                    f"{float(latest_a['temperature']):.1f}°C ({latest_a['status']}) recorded at "
                    f"{latest_a['timestamp']}. Baseline was {base}. Reason: {latest_a['message']}"
                )
                data_snapshot["alert"] = latest_a
            else:
                body_parts.append(f"No alerts have been generated yet for {summary['display_name']}.")
        else:
            intent = "child_status"
            nav = {"tab": "tab-profiles", "mobile_screen": "Profile", "child_id": target_child_id}
            if last_valid:
                base_str = (
                    f"{float(last_valid['expected_temp']):.2f}°C"
                    if last_valid.get("expected_temp") is not None
                    else "learning"
                )
                body_parts.append(
                    tpl["child_temp"].format(
                        name=summary["display_name"],
                        temp=float(last_valid["temperature_c"]),
                        state=summary["health_status"],
                        baseline=base_str,
                        trend=summary["trend"],
                    )
                )
                if is_history and lang == "en":
                    readings = db.list_live_readings(target_child_id)[-12:]
                    temps = [float(r["temperature_c"]) for r in readings]
                    diff = (
                        float(last_valid["temperature_c"]) - float(last_valid["expected_temp"])
                        if last_valid.get("expected_temp") is not None
                        else 0.0
                    )
                    body_parts.append(
                        f"Recent {len(temps)} readings range from {min(temps):.2f}°C to {max(temps):.2f}°C "
                        f"(current deviation {diff:+.2f}°C from baseline). Trend is {summary['trend']}."
                    )
                data_snapshot["child"] = {
                    "child_id": target_child_id,
                    "temperature_c": last_valid["temperature_c"],
                    "health_status": summary["health_status"],
                    "trend": summary["trend"],
                }
            else:
                body_parts.append(tpl["child_no_data"].format(name=summary["display_name"]))

    elif is_alert:
        intent = "alerts_summary"
        nav = {"tab": "tab-operations", "mobile_screen": "Alerts", "child_id": target_child_id}
        if "unack" in q_lower or "still" in q_lower:
            if unack_alerts:
                desc = ", ".join(
                    f"{a['child_id']} ({a['level']} {float(a['temperature']):.1f}°C)"
                    for a in unack_alerts[:5]
                )
                body_parts.append(tpl["unack_alerts"].format(count=len(unack_alerts), summary=desc))
            else:
                body_parts.append(tpl["no_unack"])
        elif "why" in q_lower and all_alerts:
            a = all_alerts[0]
            body_parts.append(
                f"The most recent alert for {a['child_id']} ({a['level']} at {float(a['temperature']):.1f}°C) "
                f"was generated because consecutive or rapid-rise temperature readings crossed the "
                f"personalized/fixed detector rule. Details: {a['message']}"
            )
        else:
            if active_alerts:
                names = ", ".join(sorted({a["child_id"] for a in active_alerts}))
                body_parts.append(tpl["active_alerts"].format(count=len(active_alerts), children=names))
            else:
                body_parts.append(tpl["no_active_alerts"])

    else:
        # Overall monitoring questions
        readings_today, alerts_today = _today_counts(child_ids)
        data_snapshot["readings_today"] = readings_today
        data_snapshot["alerts_today"] = alerts_today

        if "normal" in q_lower and "overview" not in q_lower:
            intent = "normal_count"
            body_parts.append(
                tpl["normal_count"].format(normal=len(normal_children), total=len(summaries))
            )
        elif "elevated" in q_lower or "fever" in q_lower or "high" in q_lower:
            intent = "elevated_count"
            if elevated_children:
                names = ", ".join(
                    f"{c['display_name']} ({c['last_valid_reading']['temperature_c']:.1f}°C)"
                    for c in elevated_children
                    if c.get("last_valid_reading")
                )
                body_parts.append(
                    tpl["elevated_count"].format(
                        elevated=len(elevated_children),
                        total=len(summaries),
                        names=names,
                    )
                )
            else:
                body_parts.append(tpl["no_elevated"].format(total=len(summaries)))
        elif is_today:
            intent = "today_activity"
            body_parts.append(
                tpl["today_activity"].format(
                    readings=readings_today,
                    alerts=alerts_today,
                    total=len(summaries),
                )
            )
        else:
            body_parts.append(
                tpl["overview"].format(
                    total=len(summaries),
                    normal=len(normal_children),
                    elevated=len(elevated_children),
                    active_alerts=len(active_alerts),
                )
            )
            if lang == "en" and elevated_children:
                elev_list = ", ".join(
                    f"{c['display_name']} ({c['health_status']} {c['last_valid_reading']['temperature_c']:.1f}°C)"
                    for c in elevated_children
                    if c.get("last_valid_reading")
                )
                body_parts.append(f"Elevated children: {elev_list}.")

    answer = " ".join(body_parts + [disclaimer])
    return {
        "answer": answer,
        "speech_text": answer,
        "language": lang,
        "bcp47": next(l["bcp47"] for l in SUPPORTED_LANGUAGES if l["code"] == lang),
        "intent": intent,
        "child_id": target_child_id,
        "suggested_navigation": nav,
        "data_snapshot": data_snapshot,
        "simulated_data": bool(sim_engine.running or any(s["data_source"] == "simulation" for s in summaries)),
        "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }


@router.get("/languages")
def list_assistant_languages() -> list[dict[str, str]]:
    return SUPPORTED_LANGUAGES


@router.post("/query")
def query_assistant(
    payload: AssistantQueryRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return answer_assistant_query(
        query=payload.query,
        language=payload.language,
        context_child_id=payload.child_id,
        user=user,
    )
