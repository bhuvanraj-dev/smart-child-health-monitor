"""Neutral, template-based alert messages."""


def build_message(level: str, temperature: float) -> str:
    """Build the same non-diagnostic message used by detector replay."""
    # This is the single integration point for a future LLM advice module.
    if level == "Watch":
        return (
            f"Temperature is rising above this child's usual pattern ({temperature:.1f} C). "
            "Keep monitoring. This is not a medical diagnosis."
        )
    if level == "Fever":
        return (
            f"Temperature is high ({temperature:.1f} C), well above this child's usual "
            "pattern. This is not a medical diagnosis. Consult a doctor if symptoms continue."
        )
    raise ValueError("level must be 'Watch' or 'Fever'.")
