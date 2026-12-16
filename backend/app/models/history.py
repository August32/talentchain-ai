"""Transactional history primitives. Callers own authorization, approval and commit."""

from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import event, inspect, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session, with_loader_criteria

from app.models.governance import CourseVersion, PolicyVersion, PositionVersion, WeightVersion
from app.models.mysql_models import AuditLog, KBDocument, Position, TrainingCourse
from app.models.pgsql_models import ExamQuestion, TalentArchive
from app.models.records import Revocable, Snapshot
from app.models.talent_history import (
    ArchiveMerge,
    ArchiveVersion,
    AssessmentReport,
    ExecutionReceipt,
    LearningRecord,
    Paper,
    PaperVersion,
    ProfileVersion,
    QuestionVersion,
    ScoreReview,
)

VERSIONS = {
    PositionVersion: (Position, "position_id", "current_version_id"),
    WeightVersion: (Position, "position_id", "current_weight_id"),
    CourseVersion: (TrainingCourse, "course_id", "current_version_id"),
    PolicyVersion: (KBDocument, "document_id", "current_version_id"),
    ArchiveVersion: (TalentArchive, "talent_id", "current_archive_id"),
    ProfileVersion: (TalentArchive, "talent_id", "current_profile_id"),
    QuestionVersion: (ExamQuestion, "question_id", "current_version_id"),
    PaperVersion: (Paper, "paper_id", "current_version_id"),
}


@event.listens_for(Session, "do_orm_execute")
def exclude_revoked(query):
    if query.is_select and not query.execution_options.get("include_revoked"):
        query.statement = query.statement.options(
            with_loader_criteria(Revocable, lambda cls: cls.deleted_at.is_(None), include_aliases=True)
        )


@event.listens_for(Session, "before_flush")
def protect_history(session, flush_context, instances):
    for item in session.dirty | session.deleted:
        if isinstance(item, (
            AuditLog, ExecutionReceipt, ArchiveMerge, AssessmentReport, ScoreReview, LearningRecord,
        )):
            raise ValueError("Append-only record")
        if isinstance(item, Snapshot):
            changed = {a.key for a in inspect(item).attrs if a.history.has_changes()}
            allowed = {"valid_to"}
            if isinstance(item, PolicyVersion) and {"status", "repealed_at"} <= changed:
                status = inspect(item).attrs.status.history
                repeal = inspect(item).attrs.repealed_at.history
                if (list(status.deleted) == ["active"] and list(status.added) == ["retired"]
                        and list(repeal.deleted) == [None] and item.repealed_at is not None
                        and as_utc(item.valid_from) <= as_utc(item.repealed_at) <= datetime.now(UTC)):
                    allowed |= {"status", "repealed_at"}
            if item in session.deleted or changed - allowed:
                raise ValueError("Immutable snapshot")


def as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


async def append_version(db: AsyncSession, version: Snapshot, *, expected_id: int | None):
    """Install an effective snapshot, closing only the preceding open interval."""
    kind = type(version)
    owner, field, pointer = VERSIONS[kind]
    if not inspect(version).transient:
        raise ValueError("Expected a new snapshot")
    owner_id = getattr(version, field)
    entity = await db.get(owner, owner_id, with_for_update=True, populate_existing=True)
    if entity is None or getattr(entity, "deleted_at", None) is not None:
        raise ValueError("Source unavailable")
    if getattr(entity, pointer) != expected_id:
        raise ValueError("Stale version pointer")
    previous = await db.scalar(
        select(kind)
        .where(getattr(kind, field) == owner_id)
        .order_by(kind.version_no.desc())
        .limit(1)
        .with_for_update()
    )
    if (previous.id if previous else None) != expected_id:
        raise ValueError("History pointer mismatch")
    if isinstance(version, WeightVersion):
        weights = [Decimal(str(v)) for v in version.weights.values()]
        if any(not w.is_finite() or w < 0 for w in weights) or sum(weights) != 1:
            raise ValueError("Invalid weights")
    start = as_utc(version.valid_from)
    if start > datetime.now(UTC) or version.valid_to is not None:
        raise ValueError("Expected an effective open interval")
    if previous:
        if start <= as_utc(previous.valid_from) or (
            previous.valid_to is not None and start < as_utc(previous.valid_to)
        ):
            raise ValueError("Overlapping version")
        if previous.valid_to is None:
            previous.valid_to = start
    version.valid_from = start
    version.previous_id = expected_id
    version.version_no = previous.version_no + 1 if previous else 1
    db.add(version)
    await db.flush()
    setattr(entity, pointer, version.id)
    await db.flush()
    return version.id


async def record_merge(db: AsyncSession, source_id: int, retained_id: int, approval_id: int):
    """Only merge two active roots. Lock in ID order to serialize competing redirects."""
    ids = sorted({source_id, retained_id})
    locked = await db.scalars(
        select(TalentArchive.id)
        .where(TalentArchive.id.in_(ids), TalentArchive.deleted_at.is_(None))
        .order_by(TalentArchive.id)
        .with_for_update()
    )
    if len(locked.all()) != 2:
        raise ValueError("Invalid merge endpoints")
    if await db.scalar(select(ArchiveMerge.id).where(ArchiveMerge.source_id.in_(ids)).limit(1)):
        raise ValueError("Archive already redirected")
    db.add(ArchiveMerge(source_id=source_id, retained_id=retained_id, approval_id=approval_id))
    await db.flush()
