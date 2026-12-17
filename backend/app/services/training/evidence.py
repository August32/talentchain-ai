"""Frozen development-plan inputs; all reads retain current source authorization."""

from types import SimpleNamespace

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import CourseVersion, PositionVersion
from app.models.mysql_models import Position, TrainingCourse
from app.models.pgsql_models import AssessmentTask, TrainingPlan
from app.models.talent_history import SuccessionCandidate
from app.services.assessments.reports import history
from app.services.tasks.ledger import digest
from app.services.training.gaps import capability_gaps
from app.services.versions import FIELDS, capture


def fail(message):
    raise AppException(ErrorCode.VERSION_CONFLICT, message)


async def succession_source(ctx, job_id, succession_id, *, owner=False):
    """Matching refreshes snapshots through rollback; never lend it a caller transaction."""
    from app.services.access.engine import AccessService
    from app.services.context import Context
    from app.services.matching.service import get_draft, succession

    async with (
        AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as mysql,
        AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg,
    ):
        isolated = Context(mysql, pg, ctx.user)
        isolated.redis, isolated.vectors = ctx.redis, ctx.vectors
        isolated.model_execution_factory = ctx.model_execution_factory
        isolated.request_id = ctx.request_id
        isolated.model_call_key = getattr(ctx, "model_call_key", None)
        isolated.model_task_key = getattr(ctx, "model_task_key", None)
        if ctx.access is not None:
            isolated.access = AccessService(mysql, pg, ctx.user, ctx.access.space)
            await isolated.access.refresh()
        if owner:
            return await get_draft(isolated, job_id, succession_id, record=False)
        return await succession(isolated, job_id, top_k=10**9, rate=False, record=False)


async def baseline(ctx, talent_id, job_id, assessment_id=None):
    stmt = select(AssessmentTask).where(
        AssessmentTask.talent_id == talent_id, AssessmentTask.job_id == job_id,
        AssessmentTask.status == "completed", AssessmentTask.paper_version_id.is_not(None),
    )
    if assessment_id is not None:
        stmt = stmt.where(AssessmentTask.id == assessment_id)
    row = await ctx.pg.scalar(stmt.order_by(AssessmentTask.submitted_at.desc(), AssessmentTask.id.desc())
                              .limit(1).with_for_update())
    if row is None:
        fail("缺少同岗位有效测评报告，请先完成测评及复核")
    reports = await history(ctx, row)
    if not reports:
        fail("测评没有可追溯评分报告")
    report = reports[-1]
    items = report.payload.get("items", [])
    if not items or any(not item.get("rubric") for item in items):
        fail("评分报告缺少原量规与分项证据")
    if any(item.get("review_required") for item in items):
        fail("主观评分尚待独立复核，不能作为培养基线")
    return row, report


async def prepare(ctx, talent, job, assessment_id=None, succession_id=None):
    succession = None
    if succession_id is not None:
        candidate = await ctx.pg.get(SuccessionCandidate, succession_id)
        if candidate is None or candidate.talent_id != talent.id:
            fail("继任培养来源不匹配")
        candidate_job_id = candidate.job_id
        succession = await succession_source(ctx, candidate_job_id, succession_id, owner=True)
        job = await ctx.mysql.get(Position, candidate_job_id, populate_existing=True)
        # A legacy source must be versioned before its succession projection is saved.
        # Capturing it here would invalidate that exact projection after returning a draft.
        from fastapi.encoders import jsonable_encoder

        version = await ctx.mysql.get(PositionVersion, job.current_version_id) if (
            job.current_version_id is not None
        ) else None
        content = jsonable_encoder({key: getattr(job, key) for key in FIELDS["position"]})
        if not version or version.content_hash != digest(content):
            fail("继任来源岗位尚未冻结当前版本，请先保存岗位版本并重新生成继任草稿")
    row, report = await baseline(ctx, talent.id, job.id, assessment_id)
    version = await capture(ctx.mysql, "position", job, ctx.user.user_id, "培养目标冻结")
    proxy = SimpleNamespace(full_name=talent.full_name, talent_level=talent.talent_level,
                            radar_scores=dict(report.dimension_scores))
    weaknesses, missing = capability_gaps(proxy.radar_scores, job.standard_radar_json)
    if missing:
        fail("岗位维度缺少有效测评分项，请先补测")
    return proxy, job, {
        "job_id": job.id, "job_version_id": version.id, "job_hash": version.content_hash,
        "baseline_id": row.id, "report_version": report.report_version,
        "paper_version_id": row.paper_version_id, "dimension_scores": dict(report.dimension_scores),
        "targets": dict(job.standard_radar_json), "weaknesses": weaknesses,
        "succession_id": succession_id, "succession": succession,
    }


async def freeze_courses(ctx, items):
    frozen = []
    for item in items:
        course = await ctx.mysql.get(TrainingCourse, item["course_id"], with_for_update=True)
        if course is None or course.deleted_at is not None:
            fail("课程来源已失效")
        version = await capture(ctx.mysql, "course", course, ctx.user.user_id, "培养课程冻结")
        frozen.append({**item, "course_version_id": version.id, "course_hash": version.content_hash})
    return frozen


def manifest_hash(row):
    return digest({
        "title": row.plan_title, "baseline_id": row.baseline_id,
        "manifest": row.comparable_dimensions,
        "courses": [{k: c[k] for k in ("course_id", "course_version_id", "course_hash")}
                    for c in row.course_items_json],
    })


async def validate(ctx, row):
    manifest = row.comparable_dimensions or {}
    if manifest.get("schema") != "training_m7:1":
        fail("旧培养计划未冻结有效报告和课程，请重新生成并审批")
    await ctx.talent(row.talent_id, resource="training")
    source, report = await baseline(ctx, row.talent_id, manifest["job_id"], row.baseline_id)
    if (report.report_version != manifest["report_version"]
            or source.paper_version_id != manifest["paper_version_id"]):
        fail("培养基线评分已更新，请重新生成并审批")
    job = await ctx.mysql.get(Position, manifest["job_id"], populate_existing=True)
    version = await ctx.mysql.get(PositionVersion, manifest["job_version_id"])
    if not job or job.deleted_at or not version or job.current_version_id != version.id:
        fail("培养目标岗位版本已变化")
    from fastapi.encoders import jsonable_encoder

    current_job = jsonable_encoder({key: getattr(job, key) for key in FIELDS["position"]})
    if digest(current_job) != manifest["job_hash"]:
        fail("培养目标岗位内容已变化")
    if manifest.get("succession_id"):
        # The saved projection is authorized and verified at drafting. Current
        # talent/profile versions can change through approved learning; source
        # approval retains the exact saved projection instead of silently replacing it.
        candidate = await ctx.pg.get(SuccessionCandidate, manifest["succession_id"])
        if candidate is None or candidate.talent_id != row.talent_id or candidate.job_id != job.id:
            fail("继任培养来源已失效")
        if row.status == "draft":
            from app.services.matching.service import verify_draft_projection

            saved_snapshot_hash = candidate.evidence.get("snapshot_hash")
            current = await succession_source(ctx, job.id, manifest["succession_id"])
            if saved_snapshot_hash != current["snapshot_hash"]:
                fail("继任来源投影已变化，请重新生成培养计划")
            projected = next((c for c in current["candidates"]
                              if c["candidate"]["talent_id"] == row.talent_id), None)
            if projected is None:
                fail("继任来源当前不可见")
            verify_draft_projection(manifest["succession"]["candidate"], projected)
    for item in row.course_items_json:
        course = await ctx.mysql.get(TrainingCourse, item["course_id"], populate_existing=True)
        frozen = await ctx.mysql.get(CourseVersion, item["course_version_id"])
        if not course or course.deleted_at or not frozen or course.current_version_id != frozen.id:
            fail("课程版本已变化，请重新审批")
        content = jsonable_encoder({key: getattr(course, key) for key in FIELDS["course"]})
        if digest(content) != item["course_hash"] or frozen.content_hash != item["course_hash"]:
            fail("冻结课程内容不一致")
    await ctx.recheck_access()
    return manifest


async def approved_plan(ctx, data):
    if ctx.access is not None:
        if not ctx.access.has_identity("hr"):
            raise AppException(ErrorCode.FORBIDDEN, "培养派发必须由独立HR审批")
    elif ctx.user.role_code != "hr":
        raise AppException(ErrorCode.FORBIDDEN, "培养派发必须由独立HR审批")
    row = await ctx.pg.get(TrainingPlan, data.get("plan_id"), with_for_update=True, populate_existing=True)
    if not row or row.talent_id != data["talent_id"]:
        fail("培养计划不存在")
    await validate(ctx, row)
    if data.get("training_manifest_hash") != manifest_hash(row):
        fail("培养计划内容已变化，请重新审批")
    if data.get("plan_title") != row.plan_title or data.get("due_days") != 21:
        fail("培养标题或期限已变化，请重新生成计划")
    if data.get("recommended_course_ids") != [c["course_id"] for c in row.course_items_json]:
        fail("课程选择已变化，请重新生成计划")
    return row
