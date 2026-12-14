"""Verify an owner-approved reference snapshot without executing an AI model."""

import hashlib
import json
import math
from collections import Counter
from pathlib import Path

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
FILES = ("model_frozen.jsonl", "model_sources.jsonl", "model_freeze.json")
OVERRIDES = {"split": "frozen", "review_status": "ai_review_owner_approved"}


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def rows(raw):
    return [json.loads(line) for line in raw.decode("utf8").splitlines() if line.strip()]


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def proof(root, entry):
    path = (root / entry["path"]).resolve()
    require(path.is_relative_to(root.resolve()) and path.is_file(), "Missing or unsafe freeze proof")
    raw = path.read_bytes()
    require(digest(raw) == entry["sha256"], "Changed freeze proof: " + entry["path"])
    return raw


def validate(folder=HERE, manifest=None, project_root=ROOT):
    manifest = manifest or json.loads((folder / "manifest.json").read_text("utf8"))
    count = manifest.get("real_model_cases_frozen", 0)
    if count == 0:
        require(not any((folder / name).exists() for name in FILES), "Unpublished model freeze files")
        return {"frozen_cases": 0}
    require(count == 660, "Frozen model count must be 660")
    metadata_raw = (folder / "model_freeze.json").read_bytes()
    require(digest(metadata_raw) == manifest.get("model_freeze_sha256"), "Changed freeze metadata")
    metadata = json.loads(metadata_raw)
    raw = (folder / "model_frozen.jsonl").read_bytes()
    source_raw = (folder / "model_sources.jsonl").read_bytes()
    require(digest(raw) == manifest.get("model_sha256") == metadata["cases_sha256"], "Changed frozen cases")
    require(
        digest(source_raw) == manifest.get("model_sources_sha256") == metadata["sources_sha256"],
        "Changed frozen sources",
    )
    proofs = {name: proof(project_root, entry) for name, entry in metadata["proofs"].items()}
    candidate = rows(proofs["candidate_cases"])
    frozen = rows(raw)
    ids = [row["case_id"] for row in frozen]
    require(len(ids) == len(set(ids)) == 660, "Missing or duplicate frozen cases")
    require(
        Counter(row["group"] for row in frozen) == manifest["real_model_targets"], "Wrong frozen strata"
    )
    require(metadata["row_overrides"] == OVERRIDES, "Unapproved publication transformation")
    require(
        frozen == [{**row, **OVERRIDES} for row in candidate],
        "Frozen content differs from approved candidate",
    )
    require(source_raw == proofs["candidate_sources"], "Frozen source differs from approved source")
    material = json.loads(proofs["candidate_manifest"])
    require(
        material["cases"]["sha256"] == digest(proofs["candidate_cases"])
        and material["sources"]["sha256"] == digest(source_raw),
        "Changed candidate manifest",
    )
    require(metadata["candidate_version"] == material["version"], "Wrong candidate version")
    approval = json.loads(proofs["owner_approval"])
    require(
        approval["mode"] == "ai_review_owner_approval"
        and approval["decision"] == "approved"
        and approval["approved_by"] == metadata["responsible_owner"] == "user_self"
        and bool(approval["approval_date"]),
        "Owner approval is missing",
    )
    require(
        approval["case_sha256"] == digest(proofs["candidate_cases"])
        and approval["source_sha256"] == digest(source_raw)
        and approval["candidate_manifest_sha256"] == digest(proofs["candidate_manifest"])
        and approval["report_sha256"] == digest(proofs["ai_review"])
        and approval["packet_sha256"] == digest(proofs["review_packet"]),
        "Approval scope mismatch",
    )
    require(
        approval["candidate_version"] == metadata["candidate_version"]
        and approval["case_count"] == 660
        and approval["freeze_authorized"] is True,
        "Dataset freeze was not approved",
    )
    review = json.loads(proofs["ai_review"])
    reviewed = [item["case_id"] for item in review["items"]]
    selected = {item["case_id"] for item in json.loads(proofs["review_plan"])["items"]}
    packet = rows(proofs["review_packet"])
    require(
        len(packet) == len(selected) and {item["case_id"] for item in packet} == selected,
        "Fixed review plan differs from approved packet",
    )
    changed = {item["case_id"] for item in json.loads(proofs["revision_log"])["content_changed_cases"]}
    require(
        review["ai_confirmed_open_findings"] == 0
        and all(item["decision"] == "reference_supported" for item in review["items"]),
        "Open review finding",
    )
    require(
        len(reviewed) == len(set(reviewed))
        and set(reviewed) == selected | changed
        and set(reviewed) <= set(ids),
        "Missing required review cases",
    )
    mandatory = {
        row["case_id"]
        for row in candidate
        if row["group"] == "training" or (row["group"] == "assessment" and row["stratum"] == "rubric")
    }
    require(mandatory <= set(reviewed), "Mandatory review is incomplete")
    by_id = {row["case_id"]: row for row in candidate}
    selected_counts = Counter(by_id[key]["group"] for key in selected)
    require(
        all(
            selected_counts[group] >= math.ceil(total * 0.1)
            for group, total in manifest["real_model_targets"].items()
        ),
        "Review sample is too small",
    )
    require(
        review["case_sha256"] == digest(proofs["candidate_cases"])
        and review["source_sha256"] == digest(source_raw)
        and review["packet_sha256"] == digest(proofs["review_packet"]),
        "Review data mismatch",
    )
    audit = json.loads(proofs["candidate_audit"])
    require(
        audit["reference_checked"] == 660
        and audit["needs_revision"] == 0
        and not audit["integrity_issues"]
        and audit["case_sha256"] == review["case_sha256"]
        and audit["source_sha256"] == review["source_sha256"],
        "Reference checks are incomplete",
    )
    sources = rows(source_raw)
    source_ids = {item["source_id"] for item in sources}
    require(len(sources) == len(source_ids), "Duplicate frozen source")
    require(
        all(set(row["evidence"]) | {row["source_ref"], row["scope_ref"]} <= source_ids for row in frozen),
        "Frozen evidence is missing",
    )
    require(metadata["asset_hashes"] == material["asset_hashes"], "Asset registry differs from candidate")
    for path, sha in metadata["asset_hashes"].items():
        proof(project_root, {"path": path, "sha256": sha})
    # Compare existing development files and reject all protected ancestor namespaces.
    prefixes = tuple(version + "/" for version in material["lineage"]["ancestors"] + [material["version"]])
    inputs = {json.dumps(row["input"], sort_keys=True, ensure_ascii=False) for row in candidate}
    development = {}
    for name in ("development.jsonl", "model_development.jsonl"):
        path = folder / name
        if not path.exists():
            development[name] = {"present": False, "count": 0}
            continue
        sample = rows(path.read_bytes())
        require(bool(sample), "Empty development split")
        for row in sample:
            serialized = json.dumps(row, sort_keys=True, ensure_ascii=False)
            require(
                row["case_id"] not in ids
                and not any(prefix in serialized for prefix in prefixes)
                and json.dumps(row["input"], sort_keys=True, ensure_ascii=False) not in inputs,
                "Frozen/development case or source-family leakage",
            )
        development[name] = {"present": True, "count": len(sample)}
    return {
        "frozen_cases": 660,
        "reviewed_cases": len(reviewed),
        "owner_approved": True,
        "development": development,
        "semantic_near_duplicate_check": "unmeasured",
    }


if __name__ == "__main__":
    print(json.dumps(validate(), ensure_ascii=False))
