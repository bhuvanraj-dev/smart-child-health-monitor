"""Report WCAG contrast ratios for the dashboard health palette."""

from __future__ import annotations


def rgb(hex_value: str) -> tuple[float, float, float]:
    value = hex_value.lstrip("#")
    return tuple(int(value[index:index + 2], 16) / 255 for index in (0, 2, 4))


def luminance(hex_value: str) -> float:
    channels = rgb(hex_value)
    linear = []
    for channel in channels:
        linear.append(channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4)
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def contrast(first: str, second: str) -> float:
    lighter = max(luminance(first), luminance(second))
    darker = min(luminance(first), luminance(second))
    return (lighter + 0.05) / (darker + 0.05)


PAIRS = [
    ("Body text on card", "#1E3A4A", "#FFFFFF"),
    ("Muted text on card", "#5B7482", "#FFFFFF"),
    ("White text on primary", "#FFFFFF", "#0E6B7A"),
    ("Normal text on tint", "#23794A", "#E4F5EA"),
    ("Watch text on tint", "#8A4E00", "#FFF1D6"),
    ("Fever text on tint", "#C0392B", "#FDE7E5"),
    ("Heading on base", "#12394A", "#F6FBFC"),
    ("Primary link/text on card", "#0E6B7A", "#FFFFFF"),
    ("Active tab text", "#FFFFFF", "#0E6B7A"),
]


def main() -> int:
    failures = []
    for label, foreground, background in PAIRS:
        ratio = contrast(foreground, background)
        status = "PASS" if ratio >= 4.5 else "FAIL"
        print(f"{label}: {ratio:.2f}:1 {status}")
        if ratio < 4.5:
            failures.append((label, ratio))
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
