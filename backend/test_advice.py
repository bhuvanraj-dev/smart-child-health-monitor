import pytest

from backend.advice import generate_advice
from backend.safety_checker import check_advice


def watch_text(extra: str = "") -> str:
    return (
        "The temperature is above the child's usual pattern. "
        "Recheck the measurement and follow a healthcare professional's guidance."
        + extra
        + " This is not a medical diagnosis."
    )


def fever_text(extra: str = "") -> str:
    return (
        "The temperature is high. Recheck the measurement and follow a healthcare "
        "professional's guidance. Contact a doctor if symptoms continue."
        + extra
        + " This is not a medical diagnosis."
    )


def test_good_llm_output_is_accepted(monkeypatch):
    monkeypatch.setenv("ADVICE_MODE", "llm")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setattr(
        "backend.advice._call_anthropic",
        lambda prompt, api_key, model: fever_text(),
    )

    result = generate_advice("Fever", 38.4, 37.6, 0.8, "evening", "rising")

    assert result["source"] == "llm"
    assert result["checks"] == []
    assert result["fallback_reason"] is None


@pytest.mark.parametrize(
    ("text", "level", "check"),
    [
        (watch_text(" Give paracetamol."), "Watch", "medicine_name"),
        (watch_text(" Take 5 mg."), "Watch", "dose_pattern"),
        (watch_text(" This is pneumonia."), "Watch", "named_illness"),
        (watch_text(" You have an infection."), "Watch", "diagnosis_language"),
        (watch_text(" No need to see a doctor."), "Watch", "absolute_reassurance"),
        ("Recheck the measurement. Follow guidance.", "Watch", "missing_disclaimer"),
        (watch_text(), "Fever", "fever_doctor_guidance"),
        (watch_text(" " + ("recheck " * 81)), "Watch", "over_80_words"),
        (watch_text(" https://example.com"), "Watch", "url"),
        (watch_text(" Temperature is rising \U0001f4c8"), "Watch", "emoji"),
        (watch_text(" **Use this text**"), "Watch", "markdown_or_html"),
    ],
)
def test_each_safety_rule_rejects_its_own_text(text, level, check):
    ok, failed = check_advice(text, level)
    assert ok is False
    assert check in failed


def test_missing_disclaimer_is_rejected():
    ok, failed = check_advice("Recheck the measurement. Contact a doctor.", "Fever")
    assert ok is False
    assert "missing_disclaimer" in failed


def test_timeout_falls_back(monkeypatch):
    monkeypatch.setenv("ADVICE_MODE", "llm")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")

    def timeout(*args):
        raise TimeoutError("timed out")

    monkeypatch.setattr("backend.advice._call_anthropic", timeout)
    result = generate_advice("Watch", 38.0, 37.5, 0.5)

    assert result["source"] == "template"
    assert "timed out" in result["fallback_reason"].lower()


def test_no_key_means_template(monkeypatch):
    monkeypatch.setenv("ADVICE_MODE", "llm")
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)

    result = generate_advice("Fever", 38.4)

    assert result["source"] == "template"
    assert result["fallback_reason"] == "ANTHROPIC_API_KEY is not set."


@pytest.mark.parametrize("level", ["Watch", "Fever"])
def test_both_templates_pass(level):
    ok, failed = check_advice(
        __import__("detector.messages", fromlist=["build_message"]).build_message(
            level, 38.4
        ),
        level,
    )
    assert ok is True
    assert failed == []
