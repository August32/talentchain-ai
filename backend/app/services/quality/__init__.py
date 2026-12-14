"""Quality persistence only. Business records are never assigned or deleted here."""

import json
from datetime import date

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models import (
    AssessmentTask,
    Department,
    ExamQuestion,
    KBDocument,
    Position,
    TalentArchive,
    TrainingPlan,
    User,
)
from app.models.governance import FileObject, PolicyChunk, PolicyVersion, QualityIssue
from app.models.talent_history import Certificate, Project, ProjectMember
from app.services.quality.rules import ACTIONS, RULES, canonical, detect
from app.services.tasks.ledger import digest

CORE = (Department, Position, User, KBDocument, FileObject, PolicyVersion, PolicyChunk)
ANALYTICS = (TalentArchive, Certificate, Project, ProjectMember, AssessmentTask, TrainingPlan, ExamQuestion)


async def snapshot(mysql, pg):
    result = {}
    for db, models in ((mysql, CORE), (pg, ANALYTICS)):
        for model in models:
            result[model.__tablename__] = [
                {c.name: getattr(row, c.name) for c in model.__table__.columns}
                for row in await db.scalars(select(model).order_by(model.id))
            ]
    return result


async def scan(mysql, pg, space, as_of: date, rules=RULES, provider=None):
    data = await snapshot(mysql, pg)
    projections = await provider(space) if provider and "index" in rules else None
    findings = detect(data, as_of, rules, projections)
    ids = []
    for finding in findings:
        evidence = {"space": space, "scan_as_of": as_of.isoformat(), **finding.evidence}
        row = await mysql.scalar(
            select(QualityIssue)
            .where(
                QualityIssue.rule_code == finding.rule,
                QualityIssue.object_type == finding.table,
                QualityIssue.object_id == finding.object_id,
                QualityIssue.source_version == finding.version,
            )
            .with_for_update()
        )
        text = json.dumps(evidence, sort_keys=True, ensure_ascii=False)
        if not row:
            row = QualityIssue(
                rule_code=finding.rule,
                object_type=finding.table,
                object_id=finding.object_id,
                source_version=finding.version,
                issue=text,
                status="open",
            )
            mysql.add(row)
        elif row.issue != text:
            row.issue, row.status, row.repair_draft = text, "open", None
        await mysql.flush()
        ids.append(row.id)
    return {
        "issue_ids": ids,
        "counts": {r: sum(f.rule == r for f in findings) for r in rules},
        "unavailable": (
            ["index"]
            if projections is None
            else [
                "index:" + t
                for t in ("talent_archives", "positions", "policy_chunks", "exam_questions")
                if t not in projections
            ]
        )
        if "index" in rules
        else [],
        "index_checked_tables": sorted(projections) if projections is not None else [],
        "source_digest": digest(canonical(data)),
    }


async def draft(mysql, pg, issue, space, provider=None):
    evidence = json.loads(issue.issue)
    if evidence["space"] != space:
        raise AppException(ErrorCode.FORBIDDEN)
    data = await snapshot(mysql, pg)
    projections = await provider(space) if provider and issue.rule_code == "index" else None
    if issue.rule_code == "index" and projections is None:
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "索引清单尚未接入")
    matches = detect(data, date.fromisoformat(evidence["scan_as_of"]), (issue.rule_code,), projections)
    current = next(
        (
            f
            for f in matches
            if f.table == issue.object_type
            and f.object_id == issue.object_id
            and f.version == issue.source_version
        ),
        None,
    )
    if not current or current.evidence != {
        k: v for k, v in evidence.items() if k not in ("space", "scan_as_of")
    }:
        raise AppException(ErrorCode.VERSION_CONFLICT, "源记录或异常依据已变化，请重新扫描")
    issue.repair_draft = {
        "space": space,
        "status": "draft",
        "action": ACTIONS[issue.rule_code],
        "source_version": issue.source_version,
        "evidence": evidence,
        "requires_confirmation": True,
        "sensitive_approval_required": issue.rule_code == "duplicate",
    }
    return issue.repair_draft
