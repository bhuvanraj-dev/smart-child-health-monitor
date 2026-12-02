"""Check static DOM ids, classes, and data attributes used by dashboard JavaScript."""

from __future__ import annotations

import re
import sys
from html.parser import HTMLParser
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parent.parent
HTML_PATH = PROJECT_ROOT / "app" / "dashboard.html"
JS_PATHS = [
    PROJECT_ROOT / "app" / "dashboard.js",
    PROJECT_ROOT / "app" / "parent.js",
    PROJECT_ROOT / "app" / "clinician.js",
]


class DOMParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.ids: set[str] = set()
        self.classes: set[str] = set()
        self.data_attributes: set[str] = set()

    def handle_starttag(self, _tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        if values.get("id"):
            self.ids.add(str(values["id"]))
        for value in str(values.get("class", "")).split():
            if value:
                self.classes.add(value)
        for name in values:
            if name.startswith("data-"):
                self.data_attributes.add(name)


def extract_references(source: str) -> tuple[set[str], set[str], set[str]]:
    ids = set(re.findall(r'(?:querySelector|getElementById)\(\s*["\']#([A-Za-z][\w:-]*)', source))
    ids.update(re.findall(r'document\.getElementById\(\s*["\']([^"\']+)["\']', source))
    classes = set(re.findall(r'(?:querySelector|querySelectorAll)\(\s*["\'][.]([A-Za-z][\w:-]*)', source))
    data_attributes = set(
        f"data-{name}"
        for name in re.findall(r'dataset\.([A-Za-z][\w-]*)', source)
    )
    data_attributes.update(
        f"data-{name}" for name in re.findall(r'dataset\.([A-Za-z][\w-]*)', source)
    )
    return ids, classes, data_attributes


def main() -> int:
    parser = DOMParser()
    parser.feed(HTML_PATH.read_text(encoding="utf-8"))

    referenced_ids: set[str] = set()
    referenced_classes: set[str] = set()
    referenced_data: set[str] = set()
    for path in JS_PATHS:
        if path.is_file():
            ids, classes, data_attributes = extract_references(path.read_text(encoding="utf-8"))
            referenced_ids.update(ids)
            referenced_classes.update(classes)
            referenced_data.update(data_attributes)

    missing_ids = sorted(referenced_ids - parser.ids)
    missing_classes = sorted(referenced_classes - parser.classes)
    dynamic_data_attributes = {"data-key", "data-label"}
    missing_data = sorted(
        (referenced_data - dynamic_data_attributes) - parser.data_attributes
    )
    print(f"Checked ids: {len(referenced_ids)} references; missing: {len(missing_ids)}")
    print(f"Checked classes: {len(referenced_classes)} references; missing: {len(missing_classes)}")
    print(f"Checked data attributes: {len(referenced_data)} references; missing: {len(missing_data)}")
    if missing_ids:
        print("Missing ids:", ", ".join(missing_ids))
    if missing_classes:
        print("Missing classes:", ", ".join(missing_classes))
    if missing_data:
        print("Missing data attributes:", ", ".join(missing_data))
    return 1 if missing_ids or missing_classes or missing_data else 0


if __name__ == "__main__":
    raise SystemExit(main())
