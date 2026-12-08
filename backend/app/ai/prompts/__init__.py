"""Versioned prompts: untrusted values can never close their data slots."""

import html
import json
import re
from functools import lru_cache
from pathlib import Path

import yaml


@lru_cache
def load_prompt(name: str) -> dict:
    if not name.replace("_", "").isalnum():
        raise ValueError("invalid prompt name")
    return yaml.safe_load((Path(__file__).parent / f"{name}.yaml").read_text(encoding="utf-8"))


def render_prompt(name: str, data: dict, preference: str | None = None) -> str:
    template = load_prompt(name)["system_template"]
    preference_text = html.escape(preference or "").encode("utf-8")[:2000].decode("utf-8", errors="ignore")
    # A byte budget is a conservative upper bound on tokenizer size, including arbitrary Unicode.
    # Put the output contract first so very long source documents never truncate the Schema.
    ordered = {}
    for key in (
        "output_schema",
        "validation_error",
        "question",
        "user_question",
        "retrieved_chunks_with_id",
        "statistics",
        "archives",
        "vanna_context",
    ):
        if key in data:
            ordered[key] = data[key]
    ordered.update(data)
    serialized = html.escape(json.dumps(ordered, ensure_ascii=False, default=str))

    def render(value):
        slots = {"data": value, "custom_preference_rule": preference_text}
        return re.sub(r"\{\{(data|custom_preference_rule)\}\}", lambda m: slots[m[1]], template)

    budget = max(0, 12000 - len(render("").encode("utf-8")))
    clipped = serialized.encode("utf-8")[:budget].decode("utf-8", errors="ignore")
    return render(clipped)
