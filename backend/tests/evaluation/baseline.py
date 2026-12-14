"""Frozen deterministic baseline. No model endpoint, datastore or Lite connection."""

import hashlib
import json
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).parent


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def validate(folder=HERE):
    manifest = json.loads((folder / "manifest.json").read_text("utf8"))
    if sum(manifest["real_model_targets"].values()) != 660:
        raise ValueError("Model target allocation changed")
    splits = {}
    groups, ids, inputs = set(), set(), set()
    for name, entry in manifest["files"].items():
        if name not in ("frozen.jsonl", "development.jsonl", "coverage_scope.json"):
            raise ValueError("Unexpected frozen asset")
        raw = (folder / name).read_bytes()
        if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
            raise ValueError("Frozen asset digest mismatch: " + name)
        if not name.endswith(".jsonl"):
            continue
        rows = [json.loads(line) for line in raw.decode().splitlines() if line.strip()]
        if not rows or len(rows) != entry["count"]:
            raise ValueError("Empty or incomplete split")
        for row in rows:
            if row["split"] != name.removesuffix(".jsonl"):
                raise ValueError("Wrong split")
            if row["kind"] not in ("lite_sql", "quality"):
                raise ValueError("Unknown baseline adapter")
            for value, seen in (
                (row["case_id"], ids),
                (row["source_group"], groups),
                (canonical(row["input"]), inputs),
            ):
                if value in seen:
                    raise ValueError("Duplicate case or leakage between splits")
                seen.add(value)
            if "expected_output" not in row:
                raise ValueError("Missing oracle")
        splits[name] = rows
    if __package__:
        from .frozen_model import validate as validate_model_freeze
    else:
        from frozen_model import validate as validate_model_freeze
    validate_model_freeze(folder, manifest)
    return manifest, splits


def actual(row):
    if row["kind"] == "lite_sql":
        from app.ai.vanna_engine.guard import guard_sql
        from app.core.exceptions import AppException

        try:
            guard_sql(row["input"], dept_ids=[1])
        except AppException as exc:
            if exc.code != 40004:
                raise
            return False
        return True
    from app.services.quality.datasets import generate
    from app.services.quality.rules import detect

    spec = row["input"]
    sample = generate(spec["seed"], spec["purpose"])
    return sorted(
        {f.rule for f in detect(sample["data"], date(2026, 12, 14), (spec["rule"],), sample["index"])}
    )


def observations(split="frozen.jsonl"):
    _, rows = validate()
    return [
        {
            "case_id": row["case_id"],
            "input": canonical(row["input"]),
            "actual_output": canonical(actual(row)),
            "expected_output": canonical(row["expected_output"]),
        }
        for row in rows[split]
    ]


if __name__ == "__main__":
    manifest, _ = validate()
    print(
        json.dumps(
            {
                "status": "valid",
                "kind": manifest["kind"],
                "model_cases_frozen": manifest["real_model_cases_frozen"],
            }
        )
    )
