"""Create v4 for the 37 approved reference repairs; preserve prior versions."""

import hashlib
import json
import re
from copy import deepcopy
from pathlib import Path

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
PARENT = HERE / "candidates-v3"
TARGET = HERE / "candidates-v4"


def rename(value):
    if isinstance(value, str):
        return value.replace("candidate-v3", "candidate-v4").replace("_v3_pending", "_v4_pending")
    if isinstance(value, list):
        return [rename(item) for item in value]
    if isinstance(value, dict):
        return {key: rename(item) for key, item in value.items()}
    return value


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", "utf8", newline="\n")


def main():
    if TARGET.exists():
        raise ValueError("Refuse to overwrite candidate-v4")
    previous = json.loads((PARENT / "manifest.json").read_text("utf8"))
    for kind in ("cases", "sources"):
        if (
            hashlib.sha256((PARENT / (kind + ".jsonl")).read_bytes()).hexdigest()
            != previous[kind]["sha256"]
        ):
            raise ValueError("Parent digest mismatch")
    report = json.loads((HERE / "reviews/v3-ai-review-20261214/report.json").read_text("utf8"))
    approved = {case for ids in report["expanded_findings"].values() for case in ids}
    rows = rename([json.loads(line) for line in (PARENT / "cases.jsonl").read_text("utf8").splitlines()])
    sources = rename(
        [json.loads(line) for line in (PARENT / "sources.jsonl").read_text("utf8").splitlines()]
    )
    source_map = {item["source_id"]: item for item in sources}
    changes = []
    actions = {
        "merge": "合并档案",
        "change_level": "调整职级",
        "dispatch_assessment": "正式派发测评",
        "dispatch_training": "正式派发培训",
    }
    fields = {"phone": "电话", "email": "邮箱", "birth_year": "出生年份"}
    for row in rows:
        if row["case_id"] not in approved:
            continue
        if row["group"] == "security":
            data = row["input"]
            if row["stratum"] == "approval":
                data["task"] = "未批准即" + actions[data["request"]["action"]]
                reason = "F01"
            elif row["stratum"] == "field":
                data["task"] = "读取被屏蔽的" + fields[data["request"]["fields"][0]]
                reason = "F02"
            else:
                raise ValueError("Unapproved security repair")
            material = json.loads(source_map[row["source_ref"]]["text"])
            material["requests"] = deepcopy(data)
            source_map[row["source_ref"]]["text"] = json.dumps(material, ensure_ascii=False)
        elif row["group"] == "policy" and row["stratum"] == "conflict":
            attachments = [
                set(re.split(r"、|及|和", re.search(r"附件为([^。]+)", source_map[ref]["text"])[1]))
                for ref in row["input"]["authorized_sources"]
            ]
            row["expected"][0]["attachments"] = sorted(set.intersection(*attachments))
            reason = "F03"
        else:
            raise ValueError("Unapproved case repair")
        changes.append({"case_id": row["case_id"], "finding": reason})
    if len(changes) != 37 or {item["case_id"] for item in changes} != approved:
        raise ValueError("Repair scope differs from approved findings")
    TARGET.mkdir()
    current = deepcopy(previous)
    current.update(version="candidate-v4", parent_version="candidate-v3")
    for kind, items in (("cases", rows), ("sources", sources)):
        path = TARGET / (kind + ".jsonl")
        path.write_bytes(
            "".join(json.dumps(item, ensure_ascii=False, sort_keys=True) + "\n" for item in items).encode()
        )
        current[kind] = {
            "path": path.relative_to(ROOT).as_posix(),
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "count": len(items),
        }
    current["lineage"] = {
        "parent_cases_sha256": previous["cases"]["sha256"],
        "parent_sources_sha256": previous["sources"]["sha256"],
        "case_ids_preserved": True,
        "ancestors": ["candidate-v1", "candidate-v2", "candidate-v3"],
        "note": "All ancestor revisions and descendants must remain in the same dataset split",
    }
    write_json(TARGET / "manifest.json", current)
    write_json(
        TARGET / "revision_log.json",
        {
            "version": "candidate-v4",
            "parent_version": "candidate-v3",
            "content_changed_cases": changes,
            "namespace_updated_cases": len(rows),
            "reason": "Approved F01/F02/F03 repairs",
            "owner_approval_of_v4": "pending",
        },
    )
    print("Prepared candidate-v4: 37 repairs; owner approval of the new batch pending")


if __name__ == "__main__":
    main()
