import re
import unicodedata


DISCLAIMER = "This is not a medical diagnosis."

MEDICINE_NAMES = (
    "paracetamol",
    "acetaminophen",
    "ibuprofen",
    "aspirin",
    "crocin",
    "calpol",
    "dolo",
    "nurofen",
)

NAMED_ILLNESSES = (
    "pneumonia",
    "meningitis",
    "measles",
    "influenza",
    "bronchiolitis",
    "bronchitis",
    "tonsillitis",
    "covid",
    "flu",
    "rsv",
    "sepsis",
    "diabetes",
    "appendicitis",
)

DOSE_PATTERN = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:mg|ml|mcg|drops?|tablets?|tsp|dose)\b",
    re.IGNORECASE,
)
URL_PATTERN = re.compile(r"https?://|www\.", re.IGNORECASE)
HTML_PATTERN = re.compile(r"<[^>]+>")
MARKDOWN_PATTERN = re.compile(
    r"(^|\s)[*_]{1,2}|^#{1,6}\s|^\s*[-+]\s|^\s*\d+\.",
    re.MULTILINE,
)


def _contains_emoji(text: str) -> bool:
    for character in text:
        codepoint = ord(character)
        if (
            0x1F000 <= codepoint <= 0x1FAFF
            or 0x2600 <= codepoint <= 0x27BF
        ):
            return True
        if unicodedata.category(character) in {"So", "Sk"}:
            return True
    return False


def check_advice(text: str, level: str) -> tuple[bool, list[str]]:
    failed_checks: list[str] = []
    normalized = text.strip()
    lowered = normalized.lower()

    if any(re.search(rf"\b{re.escape(name)}\b", lowered) for name in MEDICINE_NAMES):
        failed_checks.append("medicine_name")
    if DOSE_PATTERN.search(normalized):
        failed_checks.append("dose_pattern")
    if any(re.search(rf"\b{re.escape(name)}\b", lowered) for name in NAMED_ILLNESSES):
        failed_checks.append("named_illness")
    if re.search(r"\b(?:you have|diagnosed with|this is)\b.*(?:illness|infection|disease)", lowered):
        failed_checks.append("diagnosis_language")
    if re.search(r"no need to (?:see|contact|visit).*doctor|no need for medical care", lowered):
        failed_checks.append("absolute_reassurance")
    if re.search(r"\b(?:guaranteed|definitely safe|you will be fine|will definitely recover)\b", lowered):
        failed_checks.append("absolute_reassurance")
    if DISCLAIMER.lower() not in lowered:
        failed_checks.append("missing_disclaimer")
    if level == "Fever" and not re.search(
        r"\b(?:contact|consult|call|see|speak to)\b.{0,35}\bdoctor\b",
        lowered,
    ):
        failed_checks.append("fever_doctor_guidance")
    if len(re.findall(r"\b[\w'-]+\b", normalized)) > 80:
        failed_checks.append("over_80_words")
    if URL_PATTERN.search(normalized):
        failed_checks.append("url")
    if _contains_emoji(normalized):
        failed_checks.append("emoji")
    if MARKDOWN_PATTERN.search(normalized) or HTML_PATTERN.search(normalized):
        failed_checks.append("markdown_or_html")

    return not failed_checks, failed_checks
