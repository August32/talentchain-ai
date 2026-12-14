"""Deterministic, read-only quality rules over a space-bound snapshot."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from app.services.tasks.ledger import digest

RULES = ("duplicate", "missing", "time_conflict", "expired", "orphan", "index")
REQUIRED = {
    "talent_archives": ("full_name", "highest_education", "person_status"),
    "positions": ("job_name", "jd_raw_text"),
    "departments": ("dept_code", "dept_name"),
    "kb_documents": ("doc_title", "file_path"),
}
LINKS = {
    "positions": {"dept_id": "departments"},
    "talent_archives": {"dept_id": "departments", "job_id": "positions", "user_id": "users"},
    "certificates": {"talent_id": "talent_archives"},
    "project_members": {"talent_id": "talent_archives", "project_id": "projects"},
    "assessment_tasks": {"talent_id": "talent_archives", "job_id": "positions"},
    "training_plans": {"talent_id": "talent_archives", "source_assessment_id": "assessment_tasks"},
    "policy_versions": {"document_id": "kb_documents", "file_id": "file_objects"},
}
ACTIONS = {
    "duplicate": "核对重复候选，必要时提交档案合并审批",
    "missing": "核对原始材料并补充缺失字段",
    "time_conflict": "核对任职及业务时间，保留更正依据",
    "expired": "核验证书续期或标记失效",
    "orphan": "核对引用对象和历史记录，确认后重新关联",
    "index": "核对权威版本后提交索引重建草稿",
}


def canonical(value):
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: canonical(v) for k, v in value.items()}
    if isinstance(value, list):
        return [canonical(v) for v in value]
    if value is None or isinstance(value, (int, float, str, bool)):
        return value
    return str(value)


def fingerprint(row):
    return digest(canonical(row))


def live(row):
    return row.get("deleted_at") is None


@dataclass(frozen=True)
class Finding:
    rule: str
    table: str
    object_id: int
    version: int
    evidence: dict[str, Any]


def detect(data, as_of, rules=RULES, projections=None):
    findings = []

    def add(rule, table, row, **evidence):
        if rule in rules:
            findings.append(
                Finding(
                    rule,
                    table,
                    row["id"],
                    row.get("row_version", 1),
                    {
                        "source_hash": fingerprint(row),
                        "locator": f"{table}/{row['id']}",
                        **canonical(evidence),
                    },
                )
            )

    for table, rows in data.items():
        for row in rows:
            if not live(row):
                continue
            missing = [f for f in REQUIRED.get(table, ()) if not str(row.get(f) or "").strip()]
            if table == "talent_archives" and row.get("person_status") == "in_service":
                missing += [f for f in ("dept_id", "job_id", "user_id") if row.get(f) is None]
            if missing:
                add("missing", table, row, fields=sorted(missing))
            orphan = []
            for field, target in LINKS.get(table, {}).items():
                ref = row.get(field)
                if ref is not None and not any(r["id"] == ref and live(r) for r in data.get(target, [])):
                    orphan.append(field)
            if table == "talent_archives" and row.get("job_id") is not None:
                job = next((j for j in data.get("positions", []) if j["id"] == row["job_id"]), None)
                if job and job["dept_id"] != row.get("dept_id"):
                    orphan.append("job_department")
            if orphan:
                add("orphan", table, row, fields=orphan)
            conflicts = []
            for start, end in (
                ("start_date", "end_date"),
                ("valid_from", "expires_on"),
                ("assigned_at", "submitted_at"),
                ("started_at", "submitted_at"),
                ("valid_from", "valid_to"),
            ):
                if row.get(start) and row.get(end) and str(row[start]) >= str(row[end]):
                    conflicts.append([start, end])
            experiences = row.get("work_experiences") or []
            spans = [(e.get("start_date"), e.get("end_date")) for e in experiences]
            if any(a and b and str(a) >= str(b) for a, b in spans):
                conflicts.append(["work_experiences"])
            for i, (a, b) in enumerate(spans):
                if a and any(
                    c and str(a) < str(d or "9999") and str(c) < str(b or "9999") for c, d in spans[i + 1 :]
                ):
                    conflicts.append(["work_experiences", "overlap"])
                    break
            if conflicts:
                add("time_conflict", table, row, fields=conflicts)
            if row.get("expires_on") and str(row["expires_on"])[:10] <= as_of.isoformat():
                add("expired", table, row, fields=["expires_on"], as_of=as_of)
    people = [r for r in data.get("talent_archives", []) if live(r)]
    groups = defaultdict(list)
    for row in people:
        # A name alone is insufficient evidence for a duplicate.
        for field in ("phone", "email"):
            value = str(row.get(field) or "").strip().casefold()
            if value:
                groups[(field, value)].append(row)
    duplicates = defaultdict(set)
    for (field, _), rows in groups.items():
        if len(rows) > 1:
            for row in rows:
                duplicates[row["id"]].add(field)
    for row in people:
        if row["id"] in duplicates:
            peers = sorted(
                {
                    other["id"]
                    for (field, _), rows in groups.items()
                    if field in duplicates[row["id"]] and row in rows
                    for other in rows
                    if other["id"] != row["id"]
                }
            )
            add(
                "duplicate", "talent_archives", row, fields=sorted(duplicates[row["id"]]), related_ids=peers
            )
    if projections is not None:
        # The provider returns actual source versions grouped by authoritative table.
        for table, indexed in projections.items():
            source = {r["id"]: r for r in data.get(table, []) if live(r)}
            for oid in sorted(set(source) | set(indexed)):
                row = source.get(oid)
                expected = row.get("row_version", 1) if row else None
                actual = indexed.get(oid)
                if expected != actual:
                    add(
                        "index",
                        table,
                        row or {"id": oid},
                        expected_version=expected,
                        indexed_version=actual,
                        reason="missing_or_stale" if row else "deleted_or_orphan",
                    )
    return sorted(findings, key=lambda f: (f.rule, f.table, f.object_id))
