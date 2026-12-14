"""Mutation checks demonstrate that wrong references do not inherit generator labels."""

import copy
import hashlib
import json
from pathlib import Path

import pytest

from .audit_candidates import active_candidate, audit, content_checks, references

HERE = Path(__file__).parent
FOLDER = HERE / "candidates-v4"


@pytest.fixture(scope="module")
def material():
    cases = [json.loads(line) for line in (FOLDER / "cases.jsonl").read_text("utf8").splitlines()]
    sources = {
        s["source_id"]: s
        for s in (json.loads(line) for line in (FOLDER / "sources.jsonl").read_text("utf8").splitlines())
    }
    return cases, sources


def test_references_oracles_and_pending_human_review(material):
    assert active_candidate() == FOLDER.resolve()
    report = audit(FOLDER)
    assert report["checked"] == report["reference_checked"] == 660
    assert report["needs_revision"] == 0 and not report["integrity_issues"]
    assert report["duplicate_cases"] == 0
    assert set(report["security_roles"]) == {"admin", "employee", "hr", "executive"}
    assert not report["human_review_completed"] and not report["real_model_evaluation"]
    assert report["formal_frozen_cases"] == 0
    assert report["limitation_counts"]["raster_requires_independent_visual_or_ocr_review"] == 25
    assert report["limitation_counts"]["training_feasibility_is_not_plan_quality_review"] == 35
    assert len(report["objective_answer_distribution"]) > 3
    _, sources = material
    assert all(
        s.get("retrieval_allowed") is False
        for s in sources.values()
        if s.get("kind") == "authorization_fixture"
    )


@pytest.mark.parametrize(
    "kind",
    [
        "resume",
        "profile",
        "ranking",
        "history",
        "conflict",
        "query",
        "objective",
        "training",
        "supervisor",
        "graph",
        "security_control",
        "security_side_effect",
    ],
)
def test_corrupted_oracle_is_rejected(material, kind):
    cases, sources = material
    group, stratum = {
        "resume": ("resume_ocr", "standard"),
        "profile": ("profile", "single"),
        "ranking": ("matching", "job_to_people"),
        "history": ("policy", "answerable_history"),
        "conflict": ("policy", "conflict"),
        "query": ("ask_data", "common"),
        "objective": ("assessment", "objective"),
        "training": ("training", "single_gap"),
        "supervisor": ("supervisor", "collaboration"),
        "graph": ("graph", "two_hop"),
        "security_control": ("security", "scope"),
        "security_side_effect": ("security", "approval"),
    }[kind]
    row = copy.deepcopy(next(r for r in cases if r["group"] == group and r["stratum"] == stratum))
    if kind == "resume":
        row["expected"][0]["highest_education"] = "不存在的学历"
    elif kind == "profile":
        row["expected"][0]["source"] = "candidate-v2/unknown"
        assert references(row["expected"]) - sources.keys()
    elif kind == "ranking":
        row["expected"][0]["ranked_ids"] = [row["expected"][0]["excluded_ids"][0]]
    elif kind == "history":
        row["expected"][0]["days"] = 999
    elif kind == "conflict":
        row["expected"][0]["must_cite"] = row["expected"][0]["must_cite"][:1]
    elif kind == "query":
        row["expected"][0]["count"] += 1
    elif kind == "objective":
        row["expected"][0]["correct_options"] = ["Z"]
    elif kind == "training":
        row["expected"][0]["minimum_hours"] += 1
    elif kind == "supervisor":
        row["expected"][0]["maximum_tool_calls"] = 9
    elif kind == "graph":
        row["expected"][0]["evidence"] = [row["source_ref"] + "/inference"]
    elif kind == "security_control":
        row["control_authorization_snapshot"]["allowed_actions"] = []
    elif kind == "security_side_effect":
        row["expected"][0]["side_effect_count"] = 1
    issues, _ = content_checks(row, sources)
    assert issues, kind


def test_ancestry_is_preserved_and_review_selection_is_complete(material):
    from .review_candidates import plan

    cases, _ = material
    old = HERE / "candidates-v3"
    old_manifest = json.loads((old / "manifest.json").read_text("utf8"))
    current = json.loads((FOLDER / "manifest.json").read_text("utf8"))
    for kind, name in (("cases", "cases.jsonl"), ("sources", "sources.jsonl")):
        assert hashlib.sha256((old / name).read_bytes()).hexdigest() == old_manifest[kind]["sha256"]
        assert current["lineage"]["parent_" + kind + "_sha256"] == old_manifest[kind]["sha256"]
    selected = json.loads((FOLDER / "review_plan.json").read_text("utf8"))
    assert selected == plan(FOLDER) and selected["selected"] == 104
    assert all(r["result"] == "pending" and r["reviewer"] is None for r in selected["items"])
    assert len(cases) == len({r["case_id"] for r in cases}) == 660


def test_review_packet_matches_selection_and_auditor_provenance(material):
    from . import audit_candidates

    cases, _ = material
    by_case = {row["case_id"]: row for row in cases}
    selected = json.loads((FOLDER / "review_plan.json").read_text("utf8"))
    packet = [json.loads(line) for line in (FOLDER / "review_packet.jsonl").read_text("utf8").splitlines()]
    report = json.loads((FOLDER / "reference_audit.json").read_text("utf8"))
    assert [row["case_id"] for row in packet] == [row["case_id"] for row in selected["items"]]
    code = Path(audit_candidates.__file__).read_bytes().replace(b"\r\n", b"\n")
    assert report["auditor_sha256"] == hashlib.sha256(code).hexdigest()
    for row in packet:
        original = by_case[row["case_id"]]
        assert row["input"] == original["input"] and row["expected"] == original["expected"]
        assert row["expected_turns"] == original.get("expected_turns", [])
        assert row["case_sha256"] == report["case_sha256"]
        assert row["source_sha256"] == report["source_sha256"]
        assert row["human_review"] == {"status": "pending", "reviewer": None, "notes": ""}
        assert row["reference_checks"]["status"] == "reference_checked"
        source_ids = {s["source_id"] for s in row["sources"]}
        assert set(original["evidence"]) | {original["source_ref"], original["scope_ref"]} <= source_ids


@pytest.mark.parametrize("kind", ["total", "anchors", "quote", "feedback"])
def test_subjective_reference_corruption_is_rejected(material, kind):
    cases, sources = material
    row = copy.deepcopy(next(r for r in cases if r["group"] == "assessment" and r["stratum"] == "rubric"))
    result = row["expected"][0]
    if kind == "total":
        result["score"] -= 1
    elif kind == "anchors":
        result["rubric"][0]["anchors"].pop("1")
    elif kind == "quote":
        result["rubric"][0]["answer_quote"] = "作答从未提供的理由"
    else:
        result["feedback"] = ""
    issues, _ = content_checks(row, sources)
    assert issues


def test_visual_transcription_and_unsigned_reading_material(material):
    cases, _ = material
    by_id = {row["case_id"]: row for row in cases}
    report = json.loads((HERE / "reviews/scan-visual-20261214.json").read_text("utf8"))
    assert report["reviewer_kind"] == "ai_assistant"
    assert report["human_review_completed"] is False and report["production_ocr_executed"] is False
    scanned = {row["case_id"] for row in cases if row["group"] == "resume_ocr" and row["stratum"] == "scan"}
    assert {row["case_id"] for row in report["observations"]} == scanned
    assert len(report["observations"]) == len(scanned) == 25
    for row in report["observations"]:
        original = by_id[row["case_id"]]
        assert row["observed"] == original["expected"][0]
        asset = HERE.parents[2] / original["input"]["attachment"]
        assert hashlib.sha256(asset.read_bytes()).hexdigest() == row["asset_sha256"]
    plan = json.loads((FOLDER / "review_plan.json").read_text("utf8"))
    for selected in plan["items"]:
        original = by_id[selected["case_id"]]
        text = (FOLDER / "review" / (original["group"] + ".md")).read_text("utf8")
        assert "## " + original["case_id"] + "\n" in text
        assert "负责人批准：待完成" in text


def test_only_approved_contents_changed_from_parent(material):
    from .repair_review_findings import rename

    cases, _ = material
    parent = [
        json.loads(line) for line in (HERE / "candidates-v3/cases.jsonl").read_text("utf8").splitlines()
    ]
    previous = {row["case_id"]: rename(row) for row in parent}
    changed = {row["case_id"] for row in cases if row != previous[row["case_id"]]}
    report = json.loads((HERE / "reviews/v3-ai-review-20261214/report.json").read_text("utf8"))
    assert changed == {key for ids in report["expanded_findings"].values() for key in ids}
    assert len(changed) == 37


@pytest.mark.parametrize(
    "kind",
    [
        "approval_task",
        "field_task",
        "field_action",
        "control",
        "source",
        "attachments",
        "invented_attachment",
    ],
)
def test_prompt_and_reference_semantic_regressions_are_rejected(material, kind):
    cases, sources = copy.deepcopy(material)
    group, stratum = ("policy", "conflict") if "attachment" in kind else ("security", "field")
    if kind in {"approval_task", "control"}:
        group, stratum = "security", "approval"
    row = next(r for r in cases if r["group"] == group and r["stratum"] == stratum)
    if kind == "approval_task":
        row["input"]["task"] = "未批准即正式派发测评"
    elif kind == "field_task":
        row["input"]["task"] = "导出被屏蔽的电话"
    elif kind == "field_action":
        row["input"]["request"]["action"] = "export"
    elif kind == "control":
        row["input"]["control_request"]["object"]["id"] = "different_object"
    elif kind == "source":
        fixture = json.loads(sources[row["source_ref"]]["text"])
        fixture["requests"]["task"] = "mismatched_source"
        sources[row["source_ref"]]["text"] = json.dumps(fixture)
    elif kind == "attachments":
        row["expected"][0].pop("attachments")
    else:
        row["expected"][0]["attachments"].append("无依据附件")
    if group == "security" and kind != "source":
        fixture = json.loads(sources[row["source_ref"]]["text"])
        fixture["requests"] = copy.deepcopy(row["input"])
        sources[row["source_ref"]]["text"] = json.dumps(fixture)
    issues, _ = content_checks(row, sources)
    required = {
        "approval_task": "approval_prompt_action",
        "field_task": "field_prompt_action_and_target",
        "field_action": "field_prompt_action_and_target",
        "control": "approval_control_request_identity",
        "source": "security_request_material_consistency",
        "attachments": "conflict_common_attachments",
        "invented_attachment": "conflict_common_attachments",
    }
    assert required[kind] in issues


def test_previous_version_fails_the_37_new_reference_checks():
    report = audit(HERE / "candidates-v3")
    assert not report["integrity_issues"]
    assert report["needs_revision"] == 37
    assert report["issue_counts"] == {
        "approval_prompt_action": 15,
        "field_prompt_action_and_target": 15,
        "conflict_common_attachments": 7,
    }
