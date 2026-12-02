import json
import os

import httpx

from backend.safety_checker import check_advice
from detector.messages import build_message


def _call_anthropic(prompt: str, api_key: str, model: str) -> str:
    response = httpx.post(
        "https://api.anthropic.com/v1/messages",
        headers={
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
        json={
            "model": model,
            "max_tokens": 150,
            "messages": [{"role": "user", "content": prompt}],
        },
        timeout=5.0,
    )
    response.raise_for_status()
    payload = response.json()
    for block in payload.get("content", []):
        if block.get("type") == "text":
            return block.get("text", "").strip()
    raise RuntimeError("Anthropic returned no text content.")


def generate_advice(
    level: str,
    temperature: float,
    expected_temp: float | None = None,
    deviation: float | None = None,
    time_of_day: str = "unspecified",
    trend: str = "steady",
) -> dict:
    template = build_message(level, temperature)
    mode = os.getenv("ADVICE_MODE", "template").strip().lower()
    api_key = os.getenv("ANTHROPIC_API_KEY", "").strip()

    if mode != "llm" or not api_key:
        fallback_reason = None
        if mode == "llm" and not api_key:
            fallback_reason = "ANTHROPIC_API_KEY is not set."
        return {
            "text": template,
            "source": "template",
            "checks": [],
            "fallback_reason": fallback_reason,
        }

    model = os.getenv("LLM_MODEL", "claude-haiku-5-5").strip() or "claude-haiku-5-5"
    structured_fields = {
        "level": level,
        "temperature_c": round(float(temperature), 2),
        "expected_temp_c": None if expected_temp is None else round(float(expected_temp), 2),
        "deviation_c": None if deviation is None else round(float(deviation), 2),
        "time_of_day": time_of_day,
        "trend": trend,
    }
    prompt = (
        "Rewrite this structured, already-detected alert result for a parent. "
        "Do not decide whether an alert should exist and do not change the level. "
        "Use calm, plain language. Respond under 60 words. Say what was noticed, "
        "suggest rechecking the measurement, and say to follow a healthcare "
        "professional's guidance. Use no diagnosis, medicine names, doses, treatment "
        "instructions, certainty, or URLs. Include the exact sentence "
        "'This is not a medical diagnosis.' For Fever, say when to contact a doctor. "
        "Return only the advice text.\n"
        f"Structured fields: {json.dumps(structured_fields, ensure_ascii=True)}"
    )

    last_error: str | None = None
    for attempt in range(2):
        try:
            llm_text = _call_anthropic(prompt, api_key, model)
            ok, failed_checks = check_advice(llm_text, level)
            if ok:
                return {
                    "text": llm_text,
                    "source": "llm",
                    "checks": [],
                    "fallback_reason": None,
                }
            return {
                "text": template,
                "source": "template",
                "checks": [],
                "fallback_reason": "Safety check failed: " + ", ".join(failed_checks),
            }
        except (httpx.TimeoutException, TimeoutError) as error:
            last_error = "LLM request timed out."
        except Exception as error:
            last_error = f"LLM request failed: {error}"
        if attempt == 0:
            continue

    return {
        "text": template,
        "source": "template",
        "checks": [],
        "fallback_reason": last_error or "LLM request failed.",
    }
