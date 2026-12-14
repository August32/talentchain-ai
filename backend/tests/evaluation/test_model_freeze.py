"""Compensating-digest mutations must not bypass approval or source isolation."""

import copy
import hashlib
import json
import shutil

import pytest

from .frozen_model import HERE, ROOT, validate


def read(path):
    return json.loads(path.read_text("utf8"))


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", "utf8", newline="\n")


@pytest.fixture
def workspace(tmp_path):
    metadata = read(HERE / "model_freeze.json")
    names = (
        {
            str((HERE / name).relative_to(ROOT))
            for name in (
                "manifest.json",
                "model_freeze.json",
                "model_frozen.jsonl",
                "model_sources.jsonl",
                "development.jsonl",
            )
        }
        | {entry["path"] for entry in metadata["proofs"].values()}
        | set(metadata["asset_hashes"])
    )
    for name in names:
        destination = tmp_path / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / name, destination)
    return tmp_path, tmp_path / HERE.relative_to(ROOT)


def reseal(project, folder, *proof_names):
    metadata = read(folder / "model_freeze.json")
    for name in proof_names:
        entry = metadata["proofs"][name]
        entry["sha256"] = hashlib.sha256((project / entry["path"]).read_bytes()).hexdigest()
    manifest = read(folder / "manifest.json")
    for name, key in (("model_frozen.jsonl", "cases_sha256"), ("model_sources.jsonl", "sources_sha256")):
        metadata[key] = hashlib.sha256((folder / name).read_bytes()).hexdigest()
    write(folder / "model_freeze.json", metadata)
    manifest.update(
        model_sha256=metadata["cases_sha256"],
        model_sources_sha256=metadata["sources_sha256"],
        model_freeze_sha256=hashlib.sha256((folder / "model_freeze.json").read_bytes()).hexdigest(),
    )
    write(folder / "manifest.json", manifest)


def test_owner_approved_freeze_and_unmeasured_model():
    result = validate()
    assert result["frozen_cases"] == 660 and result["reviewed_cases"] == 137
    assert result["owner_approved"] is True
    assert read(HERE / "manifest.json")["real_model_cases_evaluated"] == 0
    assert not result["development"]["model_development.jsonl"]["present"]


@pytest.mark.parametrize("kind", ["changed_answer", "missing_case", "duplicate_case", "wrong_stratum"])
def test_rehashed_frozen_payload_cannot_change_approved_data(workspace, kind):
    project, folder = workspace
    path = folder / "model_frozen.jsonl"
    values = [json.loads(line) for line in path.read_text("utf8").splitlines()]
    if kind == "changed_answer":
        values[0]["expected"] = ["wrong"]
    elif kind == "missing_case":
        values.pop()
    elif kind == "duplicate_case":
        values[-1] = copy.deepcopy(values[0])
    else:
        values[0]["group"] = "security"
    path.write_text("".join(json.dumps(row) + "\n" for row in values), "utf8")
    reseal(project, folder)
    with pytest.raises(ValueError, match="approved candidate|Missing or duplicate|strata"):
        validate(folder, project_root=project)


@pytest.mark.parametrize("kind", ["missing_owner", "scope", "open_finding", "missing_review"])
def test_rehashed_proofs_cannot_bypass_owner_or_review_requirements(workspace, kind):
    project, folder = workspace
    metadata = read(folder / "model_freeze.json")
    approval_path = project / metadata["proofs"]["owner_approval"]["path"]
    approval = read(approval_path)
    if kind == "missing_owner":
        approval["approved_by"] = "ai_assistant"
    elif kind == "scope":
        approval["case_sha256"] = "0" * 64
    else:
        path = project / metadata["proofs"]["ai_review"]["path"]
        review = read(path)
        if kind == "open_finding":
            review["ai_confirmed_open_findings"] = 1
        else:
            review["items"].pop()
        write(path, review)
        approval["report_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    write(approval_path, approval)
    reseal(project, folder, "owner_approval", "ai_review")
    with pytest.raises(ValueError, match="approval|scope|finding|review cases"):
        validate(folder, project_root=project)


@pytest.mark.parametrize("kind", ["case_id", "ancestor", "identical_input"])
def test_model_development_cannot_reuse_frozen_families(workspace, kind):
    project, folder = workspace
    row = json.loads((folder / "model_frozen.jsonl").read_text("utf8").splitlines()[0])
    development = {"case_id": "NEW-DEV", "source_group": "new-independent-family", "input": "new input"}
    if kind == "case_id":
        development["case_id"] = row["case_id"]
    elif kind == "ancestor":
        development["source_group"] = "candidate-v1/ancestor"
    else:
        development["input"] = row["input"]
    (folder / "model_development.jsonl").write_text(json.dumps(development) + "\n", "utf8")
    with pytest.raises(ValueError, match="leakage"):
        validate(folder, project_root=project)


def test_changed_evidence_asset_is_rejected(workspace):
    project, folder = workspace
    name = next(iter(read(folder / "model_freeze.json")["asset_hashes"]))
    with (project / name).open("ab") as stream:
        stream.write(b"changed")
    with pytest.raises(ValueError, match="Changed freeze proof"):
        validate(folder, project_root=project)
