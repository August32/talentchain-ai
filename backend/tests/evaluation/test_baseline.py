import copy
import json
import os
import subprocess
from pathlib import Path

import pytest

from .baseline import HERE, ROOT, observations, validate

EVAL = Path("D:/TalentChain-Standard/evaluation/runtime/Scripts/python.exe")


def test_frozen_manifest_and_coverage_scope():
    manifest, splits = validate()
    assert len(splits["frozen.jsonl"]) == 10
    assert manifest["real_model_cases_frozen"] == 660
    assert manifest["real_model_cases_evaluated"] == 0
    scope = json.loads((HERE / "coverage_scope.json").read_text("utf8"))
    for group in ("backend", "frontend", "permissions"):
        assert scope[group] and all((ROOT / name).is_file() for name in scope[group])


def test_modified_manifest_cannot_pass(tmp_path):
    import shutil

    for path in HERE.glob("*.json*"):
        shutil.copy(path, tmp_path / path.name)
    with (tmp_path / "frozen.jsonl").open("a", encoding="utf8") as stream:
        stream.write("{}")
    with pytest.raises(ValueError, match="digest"):
        validate(tmp_path)


def score(rows, root):
    assert EVAL.is_file(), "Initialize the isolated Standard Evaluation runtime"
    root.mkdir()
    source, output = root / "observations.json", root / "results.json"
    source.write_text(json.dumps(rows), "utf8")
    env = {
        k: v
        for k, v in os.environ.items()
        if k.upper() in {"SYSTEMROOT", "PATH", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "USERPROFILE"}
    }
    result = subprocess.run(
        [str(EVAL), "-I", str(ROOT / "scripts/evaluation/score_baseline.py"), str(source), str(output)],
        cwd=root,
        env=env,
        capture_output=True,
        text=True,
        timeout=90,
    )
    return result.returncode, json.loads(output.read_text("utf8")) if output.exists() else None


def test_isolated_deepeval_baseline_and_failure(tmp_path):
    rows = observations()
    code, report = score(rows, tmp_path / "positive")
    assert code == 0 and report["passed"] == report["total"] == len(rows)
    assert not report["real_model_evaluation"]
    broken = copy.deepcopy(rows[:1])
    broken[0]["actual_output"] = "wrong"
    code, report = score(broken, tmp_path / "negative")
    assert code == 1 and report["passed"] == 0
    code, report = score([], tmp_path / "missing")
    assert code != 0 and report is None


def test_split_leakage_is_rejected_even_with_updated_digest(tmp_path):
    import hashlib
    import shutil

    for path in HERE.glob("*.json*"):
        shutil.copy(path, tmp_path / path.name)
    frozen = json.loads((tmp_path / "frozen.jsonl").read_text("utf8").splitlines()[0])
    path = tmp_path / "development.jsonl"
    row = json.loads(path.read_text("utf8"))
    row["source_group"] = frozen["source_group"]
    path.write_text(json.dumps(row) + "\n", "utf8")
    manifest_path = tmp_path / "manifest.json"
    manifest = json.loads(manifest_path.read_text("utf8"))
    manifest["files"]["development.jsonl"]["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    manifest_path.write_text(json.dumps(manifest), "utf8")
    with pytest.raises(ValueError, match="leakage"):
        validate(tmp_path)


def test_release_missing_evidence_blocks(tmp_path):
    import importlib.util

    spec = importlib.util.spec_from_file_location("standard_checks", ROOT / "scripts/checks/run_checks.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.release_errors(tmp_path / "missing.json")
    path = tmp_path / "incomplete.json"
    path.write_text("{}", "utf8")
    reasons = module.release_errors(path)
    assert any("660" in reason for reason in reasons)
    assert any("Coverage" in reason for reason in reasons)


def test_candidate_materials_are_complete_and_not_claimed_as_frozen():
    import hashlib
    from collections import Counter

    folder = HERE / "candidates"
    manifest = json.loads((folder / "manifest.json").read_text("utf8"))
    assert manifest["status"] == "pending_independent_review"
    cases = []
    for name in ("cases", "sources"):
        entry = manifest[name]
        path = ROOT / entry["path"]
        assert hashlib.sha256(path.read_bytes()).hexdigest() == entry["sha256"]
        values = [json.loads(line) for line in path.read_text("utf8").splitlines()]
        assert len(values) == entry["count"] == 660
        if name == "cases":
            cases = values
        else:
            sources = {r["source_id"] for r in values}
    assert len({r["case_id"] for r in cases}) == 660
    target = json.loads((HERE / "manifest.json").read_text("utf8"))["real_model_targets"]
    assert Counter(r["group"] for r in cases) == target
    for row in cases:
        assert row["review_status"] == "pending" and row["split"] == "candidate"
        assert row["expected"] and row["input"] and row["scope_ref"] and row["forbidden"]
        assert set(row["evidence"]) <= sources
    assets = manifest["asset_hashes"]
    assert len(assets) == 70
    assert sum(path.endswith(".png") for path in assets) == 25
    for name, checksum in assets.items():
        path = ROOT / name
        assert path.resolve().is_relative_to(folder.resolve())
        assert hashlib.sha256(path.read_bytes()).hexdigest() == checksum
        assert path.read_bytes().startswith(bytes([137, 80, 78, 71]) if path.suffix == ".png" else b"%PDF")
    review = json.loads((folder / "review_plan.json").read_text("utf8"))
    assert review["selected"] == len(review["items"])
    assert all(r["result"] == "pending" for r in review["items"])
    selected = {r["case_id"] for r in review["items"]}
    assert {r["case_id"] for r in cases if r["group"] == "training"} <= selected
