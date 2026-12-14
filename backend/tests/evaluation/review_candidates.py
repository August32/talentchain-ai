"""Reproduce the review selection without overwriting human review records."""

import argparse
import json
import math
import random
from pathlib import Path

HERE = Path(__file__).parent


def plan(folder):
    rows = [json.loads(line) for line in (folder / "cases.jsonl").read_text("utf8").splitlines()]
    selected = {}
    for group in sorted({r["group"] for r in rows}):
        candidates = [r for r in rows if r["group"] == group]
        sample = random.Random("205-review-" + group).sample(candidates, math.ceil(len(candidates) * 0.1))
        for row in sample:
            selected.setdefault(row["case_id"], []).append("stratified_10_percent")
    for row in rows:
        if row["group"] == "training" or (row["group"] == "assessment" and row["stratum"] == "rubric"):
            selected.setdefault(row["case_id"], []).append("individual_review")
    return {
        "status": "pending",
        "sampling_seed": "205-review-v1",
        "selected": len(selected),
        "items": [
            {"case_id": key, "reasons": reasons, "reviewer": None, "result": "pending"}
            for key, reasons in sorted(selected.items())
        ],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path, default=HERE / "candidates")
    parser.add_argument("--verify", action="store_true")
    options = parser.parse_args()
    result = plan(options.directory)
    destination = options.directory / "review_plan.json"
    if options.verify:
        if json.loads(destination.read_text("utf8")) != result:
            raise SystemExit("Review selection changed")
    else:
        with destination.open("x", encoding="utf8", newline="\n") as output:
            output.write(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print("Review selection verified: " + str(result["selected"]))
