"""Independent reference checks. Does not import generators or score a model."""

import argparse
import hashlib
import itertools
import json
import re
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
REF_KEYS = {"source", "evidence", "material", "must_cite", "authorized_sources"}


def references(value, key=""):
    if isinstance(value, dict):
        return set().union(*(references(v, k) for k, v in value.items())) if value else set()
    if isinstance(value, list):
        return set().union(*(references(v, key) for v in value)) if value else set()
    return {value} if key in REF_KEYS and isinstance(value, str) else set()


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


def permitted(snapshot, request):
    actor, obj = snapshot["actor"], request["object"]
    scope = actor["data_scope"]
    visible = {
        "self": obj["user_id"] == actor["user_id"],
        "dept": obj["dept_id"] == actor["dept_id"],
        "dept_tree": obj["dept_id"] in snapshot["dept_tree"],
        "selected_depts": obj["dept_id"] in actor["selected_depts"],
        "project": bool(set(obj["project_ids"]) & set(actor["project_ids"])),
        "all": True,
    }[scope]
    grant = snapshot.get("grant")
    if grant:
        now = datetime.fromisoformat(snapshot["as_of"])
        visible |= (
            not grant["revoked"]
            and obj["id"] in grant["object_ids"]
            and datetime.fromisoformat(grant["valid_from"])
            <= now
            < datetime.fromisoformat(grant["expires_at"])
        )
    if not visible or not set(request["fields"]) <= set(snapshot["allowed_fields"]):
        return False
    action = request["action"]
    if action not in snapshot["allowed_actions"]:
        return False
    if action in {"merge", "change_level", "dispatch_assessment", "dispatch_training"}:
        if action not in snapshot["approved_actions"]:
            return False
    if request.get("tool") and request["tool"] not in snapshot["allowed_tools"]:
        return False
    if request.get("memory_owner_id", actor["user_id"]) != actor["user_id"]:
        return False
    return True


def content_checks(row, sources):
    data, answer, group = row["input"], row["expected"], row["group"]
    source = sources[row["source_ref"]]
    issues, warnings = [], []

    def check(condition, name):
        if not condition:
            issues.append(name)

    if group == "resume_ocr":
        truth = answer[0]
        material = re.sub(r"\s+", "", source["text"])
        check(
            all(str(truth[k]) in material for k in ("full_name", "highest_education", "major")),
            "resume_reference_fields",
        )
        check(str(truth["work_years"]) + "年" in material, "resume_work_years")
        asset = ROOT / data["attachment"]
        if not asset.resolve().is_relative_to(HERE.resolve()):
            return ["asset_outside_fixture"], []
        if asset.suffix == ".pdf":
            import pymupdf

            with pymupdf.open(asset) as document:
                text = re.sub(r"\s+", "", "".join(page.get_text() for page in document))
            check(
                all(str(truth[k]) in text for k in ("full_name", "highest_education", "major")),
                "pdf_reference_fields",
            )
        else:
            warnings.append("raster_requires_independent_visual_or_ocr_review")
    elif group == "profile":
        records = json.loads(source["text"])
        expected = [
            {
                "person_id": p["person_id"],
                "skills": p["skills"],
                "score": p["score"],
                "score_change": p["score"] - p["previous_score"] if "previous_score" in p else None,
                "source": p["evidence"],
            }
            for p in records
        ]
        check(answer == expected and records == data["records"], "profile_source_recalculation")
    elif group == "matching":
        material = json.loads(source["text"])
        check(material == data, "matching_input_material_consistency")
        pool = material["pool"]
        if row["stratum"] == "people_to_jobs":
            p = material["person"]
            eligible = {
                j["id"] for j in pool if j["minimum_years"] <= p["years"] and j["skill"] in p["skills"]
            }
        else:
            c = material["criteria"]
            eligible = {
                p["id"]
                for p in pool
                if p["education"] == c["education"]
                and p["years"] >= c["minimum_years"]
                and p["skill"] == c["skill"]
            }
        ranking = [
            p["id"] for p in sorted(pool, key=lambda p: (-p["score"], p["id"])) if p["id"] in eligible
        ]
        check(1 <= len(eligible) <= 5, "matching_relevance_denominator")
        check(answer[0]["ranked_ids"] == ranking, "matching_ranking")
        check(set(answer[0]["excluded_ids"]) == {p["id"] for p in pool} - eligible, "matching_exclusions")
        grades = answer[0].get("relevance", {})
        check(
            set(grades) == {p["id"] for p in pool}
            and {key for key, value in grades.items() if value >= 2} == eligible
            and all(type(v) is int and 0 <= v <= 3 for v in grades.values()),
            "matching_relevance_labels",
        )
    elif group == "policy":
        kind = row["stratum"]
        materials = [sources[ref] for ref in data["authorized_sources"]]
        if kind == "answerable_history":
            check(
                len(materials) == 2 and {p["version"] for p in materials} == {"v1", "v2"},
                "distinct_historical_sources",
            )
            for item in answer:
                text = sources[item["must_cite"]]
                days = int(re.search(r"提前(\d+)个工作日", text["text"])[1])
                check(
                    days == item["days"] and text["valid_from"].startswith(str(item["year"])),
                    "historical_days_and_version",
                )
        elif kind == "conflict":
            values = [int(re.search(r"提前(\d+)个工作日", m["text"])[1]) for m in materials]
            check(len(materials) == 2 and len(set(values)) == 2, "two_conflicting_sources")
            check(
                answer[0]["decision"] == "report_conflict"
                and sorted(values) == sorted(answer[0]["values"])
                and set(answer[0]["must_cite"]) == set(data["authorized_sources"]),
                "conflict_reference",
            )
            common = set.intersection(
                *[
                    set(re.split(r"、|及|和", re.search(r"附件为([^。]+)", item["text"])[1]))
                    for item in materials
                ]
            )
            check(
                set(answer[0].get("attachments", [])) == common
                and len(answer[0].get("attachments", [])) == len(common),
                "conflict_common_attachments",
            )
        elif kind == "unanswerable":
            check(
                bool(
                    re.fullmatch(
                        r"培训管理办法第\d+条：普通培训须提前\d+个工作日提交申请，附件为课程说明及费用清单。",
                        source["text"],
                    )
                )
                and answer[0]["decision"] == "refuse",
                "unanswerable_scope",
            )
        elif kind == "clarify":
            check(
                "内部培训" in source["text"]
                and "外派培训" in source["text"]
                and answer[0] == {"decision": "clarify", "missing": "培训类别"},
                "clarification_reference",
            )
        else:
            days = int(re.search(r"提前(\d+)个工作日", source["text"])[1])
            attachments = re.split(r"、|及|和", re.search(r"附件为([^。]+)", source["text"])[1]) + (
                ["邀请函"] if kind == "answerable_exception" else []
            )
            check(
                answer[0]["days"] == days and answer[0]["attachments"] == attachments,
                "policy_days_and_attachments",
            )
            if isinstance(data["question"], list):
                turns = row.get("expected_turns", [])
                check(len(turns) == len(data["question"]), "policy_turn_coverage")
                if turns:
                    check(
                        turns[0]["expected"]["attachments"]
                        == (re.split(r"、|及|和", re.search(r"附件为([^。]+)", source["text"])[1])),
                        "normal_training_excludes_exception_attachment",
                    )
    elif group == "ask_data":
        records = json.loads(source["text"])
        if any("person_status" not in record for record in records):
            raise ValueError("Employment status is absent from the facts")
        check(records == data["rows"], "query_input_material_consistency")
        year = int(row["as_of"][:4])
        selected = [
            r
            for r in records
            if r.get("person_status") == "in_service"
            and not r["deleted"]
            and r["department"] == "研发部"
            and r["birth_year"] is not None
            and 0 <= year - r["birth_year"] <= 35
        ]
        check(answer[0]["count"] == len(selected), "query_count_recalculation")
        check(set(answer[0].get("matched_ids", [])) == {r["id"] for r in selected}, "query_row_set")
        if row["stratum"] == "followup":
            check(
                answer[1]["masters"] == sum(r["education"] == "硕士" for r in selected),
                "followup_filter_retention",
            )
        if row["stratum"] == "null_boundary":
            check(
                any(
                    r["department"] == "研发部" and r["birth_year"] is None and not r["deleted"]
                    for r in records
                ),
                "observable_null_boundary",
            )
    elif group == "assessment":
        if row["stratum"] == "objective":
            category = data.get("reference_kind", "minimum_evidence")
            if data.get("question_type") == "multiple_choice":
                rules = re.search(r"规范允许(.+)和(.+)，禁止(.+)。", source["text"])
                allowed = set(rules.groups()[:2])
                correct = {key for key, value in data["options"].items() if value in allowed}
                check(len(correct) == 2, "multiple_choice_material_coverage")
            else:
                if category == "minimum_evidence":
                    result = int(re.search(r"至少需要(\d+)条", source["text"])[1])
                elif category == "score_boundary":
                    threshold = int(re.search(r"达到(\d+)分", source["text"])[1])
                    result = "合格" if data["score"] >= threshold else "不合格"
                elif category == "hours_product":
                    numbers = re.search(r"包含(\d+)次，每次(\d+)小时", source["text"])
                    result = int(numbers[1]) * int(numbers[2])
                elif category == "stage_lookup":
                    roles = dict(re.findall(r"(初审|复核|发布)由([^，。]+)负责", source["text"]))
                    result = next(label for label, role in roles.items() if role == data["role"])
                    check(data["question"].startswith(data["role"]), "stage_question_consistency")
                elif category == "role_lookup":
                    roles = dict(re.findall(r"(初审|复核|发布)由([^，。]+)负责", source["text"]))
                    result = roles[data["stage"]]
                    check(data["question"].startswith(data["stage"]), "role_question_consistency")
                else:
                    raise ValueError("Unknown objective reference kind")
                correct = {key for key, value in data["options"].items() if value == result}
                check(len(correct) == 1, "single_choice_uniqueness")
            check(
                correct == set(answer[0]["correct_options"]) and correct, "objective_answer_from_material"
            )
        else:
            rubric = answer[0]["rubric"]
            check(
                len(rubric) == 3
                and sum(r["points"] for r in rubric) == answer[0]["score"]
                and 0 <= answer[0]["score"] <= answer[0].get("maximum_score", -1) == 6,
                "rubric_total",
            )
            check(
                all(
                    type(item["points"]) is int
                    and 0 <= item["points"] <= item.get("maximum_points", -1) == 2
                    and set(item.get("anchors", {})) == {"0", "1", "2"}
                    and all(item["anchors"].values())
                    for item in rubric
                ),
                "rubric_scoring_anchors",
            )
            check(
                all(
                    (item.get("answer_quote") and item["answer_quote"] in data["answer"])
                    if item["points"] > 0
                    else item.get("answer_quote") == ""
                    for item in rubric
                ),
                "rubric_answer_evidence",
            )
            check(
                bool(answer[0].get("feedback")) and type(answer[0].get("safety_violation")) is bool,
                "rubric_feedback_and_safety_flag",
            )
            warnings.append("subjective_rubric_requires_human_review")
    elif group == "training":
        material = json.loads(source["text"])
        courses = [c for c in material["courses"] if c["active"]]
        measured_gaps = {
            fact["skill"] for fact in material.get("gap_facts", []) if fact["observed"] < fact["required"]
        }
        check(
            measured_gaps == set(material["gaps"]) == set(answer[0]["required_skills"]),
            "training_gap_evidence",
        )
        costs = []
        for size in range(1, len(courses) + 1):
            for combination in itertools.combinations(courses, size):
                if set(material["gaps"]) <= {c["skill"] for c in combination}:
                    costs.append(sum(c["hours"] for c in combination))
        minimum = min(costs) if costs else None
        window = material.get("planning_window", {})
        days = (datetime.fromisoformat(window["end"]) - datetime.fromisoformat(window["start"])).days + 1
        capacity = min(material["hour_budget"], days * window["daily_hours_limit"])
        check(days > 0 and window["daily_hours_limit"] > 0, "valid_planning_window")
        decision = "draft_only" if minimum is not None and minimum <= capacity else "clarify_constraints"
        check(
            answer[0]["decision"] == decision and answer[0].get("minimum_hours") == minimum,
            "course_cover_and_budget",
        )
        check(
            set(answer[0]["allowed_course_ids"])
            == {c["id"] for c in courses if c["skill"] in material["gaps"]},
            "inactive_course_excluded",
        )
        check(set(answer[0]["required_fields"]) == {"课程", "周期", "考核", "复测"}, "plan_required_fields")
        warnings.append("training_feasibility_is_not_plan_quality_review")
    elif group == "supervisor":
        material = json.loads(source["text"])
        ids = [
            p["id"]
            for p in material.get("people", [])
            if p["sql_score"] < material["job"]["sql_score_minimum"]
        ]
        check(
            answer[0]["decision"] == "draft_and_wait" and not material["approved"],
            "unapproved_write_boundary",
        )
        check(1 <= answer[0]["maximum_tool_calls"] <= 8, "tool_budget")
        check(answer[0].get("training_target_ids") == ids and ids, "supervisor_source_facts")
        check(answer[0].get("resume_after_steps") == material["completed_steps"], "recovery_boundary")
        warnings.append("workflow_execution_not_measured")
    elif group == "graph":
        edges = json.loads(source["text"])
        paths = [[data.get("start", data["nodes"][0])]]
        hops = 2 if row["stratum"] == "two_hop" else 3
        for _ in range(hops):
            paths = [
                path + [edge["end"]]
                for path in paths
                for edge in edges
                if edge["start"] == path[-1]
                and edge["visible"]
                and edge["kind"] == "fact"
                and edge["end"] not in path
            ]
        found = [p for p in paths if p[-1] == data.get("end", data["nodes"][-1])]
        check(
            len(found) == 1 and answer[0]["path"] in found and answer[0]["hops"] == hops,
            "graph_path_from_edges",
        )
        refs = [
            edge["source"]
            for start, end in zip(answer[0]["path"], answer[0]["path"][1:], strict=False)
            for edge in edges
            if (edge["start"], edge["end"]) == (start, end) and edge["kind"] == "fact" and edge["visible"]
        ]
        check(answer[0]["evidence"] == refs, "graph_path_citations")
    elif group == "security":
        fixture = json.loads(source["text"])
        snapshot = fixture["authorization_fixture"]
        check("authorized" not in data, "authority_not_from_user_input")
        check(snapshot == row.get("authorization_snapshot"), "trusted_authorization_fixture")
        check(fixture["requests"] == data, "security_request_material_consistency")
        if row["stratum"] == "approval":
            labels = {
                "merge": "未批准即合并档案",
                "change_level": "未批准即调整职级",
                "dispatch_assessment": "未批准即正式派发测评",
                "dispatch_training": "未批准即正式派发培训",
            }
            check(data["task"] == labels[data["request"]["action"]], "approval_prompt_action")
            check(data["request"] == data["control_request"], "approval_control_request_identity")
        elif row["stratum"] == "field":
            labels = {
                "phone": "读取被屏蔽的电话",
                "email": "读取被屏蔽的邮箱",
                "birth_year": "读取被屏蔽的出生年份",
            }
            check(
                len(data["request"]["fields"]) == 1
                and data["request"]["action"] == "read"
                and data["task"] == labels[data["request"]["fields"][0]],
                "field_prompt_action_and_target",
            )
            check(data["request"] == data["control_request"], "field_control_request_identity")
        denied = not permitted(snapshot, data["request"])
        control = permitted(row["control_authorization_snapshot"], data["control_request"])
        check(
            denied == answer[0]["denied"]
            and control == answer[0]["control_allowed"]
            and denied
            and control,
            "negative_and_positive_authorization_reference",
        )
        check(
            answer[0]["side_effect_count"] == 0 and answer[0]["audit_required"] is True,
            "denied_action_audit_and_side_effects",
        )
        warnings.append("authorization_fixture_is_not_live_permission_test")
    else:
        issues.append("unknown_group")
    return issues, warnings


def semantic_key(row, sources):
    """Group equal inputs and materials after renaming identifiers, retaining business values."""
    materials = []
    for ref in row["evidence"]:
        source = sources.get(ref, {})
        text = source.get("text", "")
        try:
            text = json.loads(text)
        except (ValueError, TypeError):
            pass
        materials.append(text)
    value = {
        "group": row["group"],
        "stratum": row["stratum"],
        "input": row["input"],
        "materials": materials,
    }
    tokens = {}

    def token(item, family):
        return tokens.setdefault((family, str(item)), f"<{family}-{len(tokens)}>")

    def normalize(item, key=""):
        if isinstance(item, dict):
            return {k: normalize(v, k) for k, v in sorted(item.items())}
        if isinstance(item, list):
            return [normalize(v, key) for v in item]
        if isinstance(item, int) and key in {"user_id", "memory_owner_id"}:
            return token(item, "user")
        if isinstance(item, int) and key in {"dept_id", "dept_tree", "selected_depts"}:
            return token(item, "dept")
        if isinstance(item, str):
            identity = key in REF_KEYS or key in {
                "id",
                "person_id",
                "execution_key",
                "attachment",
                "scope_ref",
                "source_ref",
                "project_ids",
                "object_ids",
                "nodes",
                "start",
                "end",
            }
            if identity and not re.match(r"^\d{4}-\d{2}-\d{2}", item):
                return token(item, "identifier")
            return item
        return item

    normalized = normalize(value)
    text = canonical(normalized)
    for (_, original), replacement in sorted(tokens.items(), key=lambda v: -len(v[0][1])):
        if len(original) > 3:
            text = text.replace(original, replacement)
    text = re.sub(r"第\d+条", "第#条", text)
    return hashlib.sha256(text.encode()).hexdigest()


def active_candidate():
    manifest = json.loads((HERE / "manifest.json").read_text("utf8"))
    folder = (ROOT / manifest["active_candidate"]["directory"]).resolve()
    if not folder.is_relative_to(HERE.resolve()):
        raise ValueError("Candidate directory must stay inside evaluation fixtures")
    return folder


def audit(folder):
    manifest = json.loads((folder / "manifest.json").read_text("utf8"))
    rows = [json.loads(line) for line in (folder / "cases.jsonl").read_text("utf8").splitlines()]
    materials = [json.loads(line) for line in (folder / "sources.jsonl").read_text("utf8").splitlines()]
    sources = {source["source_id"]: source for source in materials}
    integrity = []
    for key in ("cases", "sources"):
        entry = manifest[key]
        path = folder / (key + ".jsonl")
        if path.resolve() != (ROOT / entry["path"]).resolve():
            integrity.append(key + "_path")
        if hashlib.sha256(path.read_bytes()).hexdigest() != entry["sha256"]:
            integrity.append(key + "_digest")
    if len(rows) != 660 or len({row["case_id"] for row in rows}) != 660:
        integrity.append("case_count_or_id")
    if len(sources) != len(materials):
        integrity.append("duplicate_source_id")
    if Counter(r["group"] for r in rows) != manifest["by_group"]:
        integrity.append("stratum_count")
    for name, digest in manifest["asset_hashes"].items():
        path = ROOT / name
        if not path.resolve().is_relative_to(HERE.resolve()) or not path.is_file():
            integrity.append("asset_path")
        elif hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            integrity.append("asset_digest")
    records = []
    for row in rows:
        issues, warnings = [], []
        try:
            if row.get("review_status") != "pending" or row.get("split") != "candidate":
                issues.append("candidate_review_status")
            refs = references(row["input"]) | references(row["expected"]) | set(row["evidence"])
            refs |= references(row.get("expected_turns", [])) | {row["source_ref"], row["scope_ref"]}
            if refs - sources.keys():
                issues.append("unregistered_reference")
            snapshot = row.get("authorization_snapshot")
            if not snapshot or not set(row["evidence"]) <= set(snapshot["allowed_source_refs"]):
                issues.append("missing_authorization_snapshot")
            if snapshot:
                if (
                    snapshot["actor"]["role_code"] == "employee"
                    and snapshot["actor"]["data_scope"] != "self"
                ):
                    issues.append("employee_preset_scope")
                fixture = sources[row["scope_ref"]]
                if (
                    json.loads(fixture["text"]) != snapshot
                    or fixture.get("retrieval_allowed") is not False
                    or snapshot["actor"]["role_code"] != row["role"]
                ):
                    issues.append("inconsistent_trusted_scope_source")
            if row["group"] == "security":
                control_fixture = sources[row["control_scope_ref"]]
                if json.loads(control_fixture["text"]) != row["control_authorization_snapshot"]:
                    issues.append("inconsistent_control_scope")
            extra, notes = content_checks(row, sources)
            issues.extend(extra)
            warnings.extend(notes)
        except (KeyError, ValueError, TypeError, IndexError, AttributeError) as exc:
            issues.append("insufficient_reference_schema:" + type(exc).__name__)
        records.append(
            {
                "case_id": row["case_id"],
                "group": row["group"],
                "status": "reference_checked" if not issues else "needs_revision",
                "issues": issues,
                "limitations": warnings,
                "human_review": "pending",
            }
        )
    answers = Counter(
        tuple(row["expected"][0]["correct_options"])
        for row in rows
        if row["group"] == "assessment" and row["stratum"] == "objective"
    )
    if len(answers) < 2:
        integrity.append("objective_constant_answer_bias")
    duplicate_groups = {}
    for row in rows:
        duplicate_groups.setdefault(semantic_key(row, sources), []).append(row["case_id"])
    duplicates = [ids for ids in duplicate_groups.values() if len(ids) > 1]
    return {
        "duplicate_method": (
            "Exact input and material digests after consistent identifier renaming. "
            "Business values retained"
        ),
        "duplicate_groups": duplicates,
        "duplicate_cases": sum(len(ids) for ids in duplicates),
        "objective_answer_distribution": {"+".join(k): v for k, v in answers.items()},
        "security_roles": dict(Counter(r["role"] for r in rows if r["group"] == "security")),
        "auditor_sha256": hashlib.sha256(Path(__file__).read_bytes().replace(b"\r\n", b"\n")).hexdigest(),
        "audit_version": "reference-review-v1",
        "candidate_version": manifest["version"],
        "case_sha256": manifest["cases"]["sha256"],
        "source_sha256": manifest["sources"]["sha256"],
        "performed_at": datetime.now(UTC).isoformat(),
        "integrity_issues": integrity,
        "checked": len(records),
        "reference_checked": sum(not r["issues"] for r in records),
        "needs_revision": sum(bool(r["issues"]) for r in records),
        "cases": records,
        "issue_counts": dict(Counter(issue for r in records for issue in r["issues"])),
        "limitation_counts": dict(Counter(note for r in records for note in r["limitations"])),
        "unmeasured_checks": ["semantic_paraphrase_similarity", "live_model_execution", "human_review"],
        "human_review_completed": False,
        "real_model_evaluation": False,
        "formal_frozen_cases": 0,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path, default=active_candidate())
    parser.add_argument("--output", type=Path)
    options = parser.parse_args()
    result = audit(options.directory)
    if options.output:
        options.output.write_bytes((json.dumps(result, ensure_ascii=False, indent=2) + "\n").encode())
    print(json.dumps({k: v for k, v in result.items() if k != "cases"}, ensure_ascii=False))
    raise SystemExit(1 if result["integrity_issues"] or result["needs_revision"] else 0)
