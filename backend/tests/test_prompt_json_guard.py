"""Guard against DashScope 400 when structured prompts use response_format=json_object."""

from pathlib import Path

import yaml

PROMPTS_DIR = Path(__file__).resolve().parents[1] / "app" / "ai" / "prompts"


TEXT_OUTPUT_SCHEMAS = {"text", "text_with_citations"}


def test_all_structured_prompts_declare_json_keyword() -> None:
    missing = []
    for path in sorted(PROMPTS_DIR.glob("*.yaml")):
        doc = yaml.safe_load(path.read_text(encoding="utf-8"))
        if not isinstance(doc, dict):
            continue
        output_schema = doc.get("output_schema")
        if not output_schema or output_schema in TEXT_OUTPUT_SCHEMAS:
            continue
        template = str(doc.get("system_template") or "")
        if "json" not in template.lower():
            missing.append(path.name)
    assert missing == [], f"Structured prompts missing 'json' for json_object mode: {missing}"
