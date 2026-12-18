from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header, Query, Request
from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import HITLApproval, TrainingCourse
from app.models.pgsql_models import GrowthEvent, TalentArchive, TrainingPlan
from app.schemas import responses as r
from app.schemas.modules import (
    CourseCheckinRequest,
    GrowthEventOut,
    QuizSubmitRequest,
    TrainingCourseCreate,
    TrainingCourseOut,
    TrainingPlanGenerateRequest,
)
from app.schemas.training_m7 import (
    TrainingEffectsOut,
    TrainingRetestCreate,
    TrainingRetestOut,
    TrainingStepComplete,
    TrainingStepOut,
)
from app.services.access.engine import ObjectRef
from app.services.assessment_service import position_for_exam
from app.services.context import employee_actor, get_context, global_resource, ok, out, page, roles
from app.services.training_service import (
    checkin,
    diagnosis,
    plan,
    plan_out,
    quiz_generate,
    quiz_submit,
)

router = APIRouter()


async def training_staff(ctx=Depends(get_context)):
    return ctx if ctx.access is not None else await roles("hr", "admin")(ctx)


async def training_reader(ctx=Depends(get_context)):
    return ctx if ctx.access is not None else await roles("employee", "hr", "admin")(ctx)


@router.get("/training/courses", responses=r.documented(r.Items[r.mod.TrainingCourseOut]))
async def courses(request: Request, ctx=Depends(get_context)):
    if ctx.access is not None:
        # This is the shared, non-personal course catalogue of the learner portal.
        await ctx.access.authorize(
            "training", "read", ObjectRef(owner_id=ctx.user.user_id, dept_id=ctx.user.dept_id)
        )
    rows = (
        await ctx.mysql.scalars(select(TrainingCourse).where(TrainingCourse.deleted_at.is_(None)))
    ).all()
    return ok(request, {"items": [out(c, TrainingCourseOut) for c in rows]})


@router.post("/training/courses", responses=r.documented(r.mod.TrainingCourseOut))
async def create_course(
    request: Request,
    body: TrainingCourseCreate,
    ctx=Depends(global_resource("training", "edit", "hr", "admin")),
):
    row = TrainingCourse(**body.model_dump())
    ctx.mysql.add(row)
    if ctx.access is not None:
        from app.services.versions import capture

        await capture(ctx.mysql, "course", row, ctx.user.user_id)
    await ctx.save()
    return ok(request, out(row, TrainingCourseOut))


@router.delete("/training/courses/{id}", responses=r.documented(r.Deleted))
async def delete_course(
    id: int,
    request: Request,
    ctx=Depends(global_resource("training", "edit", "hr", "admin")),
):
    row = await ctx.mysql.scalar(
        select(TrainingCourse)
        .where(TrainingCourse.id == id, TrainingCourse.deleted_at.is_(None))
        .with_for_update()
    )
    if not row:
        raise AppException(ErrorCode.NOT_FOUND, "培训课程不存在或已被删除")
    pending = await ctx.mysql.scalars(
        select(HITLApproval.draft_payload).where(
            HITLApproval.approval_type == "task_dispatch", HITLApproval.status == "pending"
        )
    )
    if any(id in draft.get("recommended_course_ids", []) for draft in pending):
        raise AppException(ErrorCode.INVALID_PARAMS, "该课程有待审批的培训计划，请先处理审批。")
    assigned = await ctx.pg.scalars(
        select(TrainingPlan.course_items_json).where(TrainingPlan.status.in_(["active", "overdue"]))
    )
    if any(item["course_id"] == id for courses in assigned for item in courses):
        raise AppException(ErrorCode.INVALID_PARAMS, "该课程仍有学员在学习，请在培训结束后删除。")
    row.deleted_at = datetime.now(UTC).replace(tzinfo=None)
    await ctx.save()
    return ok(request, {"deleted": True})


@router.get("/training/diagnosis/{talent_id}", responses=r.documented(r.mod.CapabilityDiagnosisData))
async def diagnose(talent_id: int, request: Request, ctx=Depends(training_reader)):
    talent = await ctx.talent(talent_id, resource="training")
    return ok(request, await diagnosis(ctx, talent, await position_for_exam(ctx, talent.job_id)))


@router.post("/training/plans/generate", responses=r.documented(r.PlanDraft))
async def generate(
    request: Request, body: TrainingPlanGenerateRequest,
    key: str | None = Header(default=None, alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(training_staff),
):
    from uuid import uuid4

    from app.services.training.drafting import generate as generate_draft

    return ok(request, await generate_draft(ctx, body, key or uuid4().hex))


@router.get("/training/plans", responses=r.documented(r.Page[r.mod.TrainingPlanOut]))
async def plans(
    request: Request,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    talent_id: int | None = None,
    ctx=Depends(get_context),
):
    allowed = (
        await ctx.access.authorized_talent_ids("training")
        if ctx.access is not None
        else ctx.scope(select(TalentArchive.id).where(TalentArchive.deleted_at.is_(None)))
    )
    stmt = select(TrainingPlan).where(TrainingPlan.talent_id.in_(allowed)).order_by(TrainingPlan.id.desc())
    if talent_id is not None:
        stmt = stmt.where(TrainingPlan.talent_id == talent_id)
    if ctx.user.role_code == "employee":
        stmt = stmt.where(TrainingPlan.status.in_(["active", "completed", "overdue"]))
    result = await page(ctx.pg, stmt, page_no, page_size)
    from app.services.training.evidence import validate

    projected = []
    for row in result["items"]:
        if (row.comparable_dimensions or {}).get("schema") == "training_m7:1":
            await validate(ctx, row)
        projected.append(plan_out(row, ctx.user))
    result["items"] = projected
    return ok(request, result)


@router.post("/training/plans/{id}/checkin", responses=r.documented(r.mod.TrainingPlanOut))
async def checkin_route(id: int, request: Request, body: CourseCheckinRequest, ctx=Depends(employee_actor)):
    return ok(request, await checkin(ctx, await plan(ctx, id), body.course_id))


@router.post("/training/plans/{id}/quiz/generate", responses=r.documented(r.QuizPlan))
async def quiz(id: int, request: Request, ctx=Depends(employee_actor)):
    return ok(request, await quiz_generate(ctx, await plan(ctx, id)))


@router.post("/training/plans/{id}/quiz/submit", responses=r.documented(r.mod.TrainingPlanOut))
async def quiz_submit_route(
    id: int, request: Request, body: QuizSubmitRequest, ctx=Depends(employee_actor)
):
    return ok(request, await quiz_submit(ctx, await plan(ctx, id), body.answers))


@router.get("/talents/{id}/growth-timeline", responses=r.documented(r.mod.GrowthTimelineData))
async def growth(id: int, request: Request, ctx=Depends(get_context)):
    is_emp = ctx.access is not None and ctx.user.role_code == "employee"
    talent = await ctx.talent(id, resource="training" if is_emp else "talent_archive")
    rows = (
        await ctx.pg.scalars(
            select(GrowthEvent)
            .where(GrowthEvent.talent_id == id)
            .order_by(GrowthEvent.occurred_at, GrowthEvent.id)
        )
    ).all()
    return ok(
        request,
        {
            "talent_id": id,
            "full_name": talent.full_name,
            "current_level": talent.talent_level,
            "events": [out(r, GrowthEventOut) for r in rows],
        },
    )


@router.get("/training/plans/{id}/steps", responses=r.documented(r.Items[TrainingStepOut]))
async def steps_route(id: int, request: Request, ctx=Depends(get_context)):
    from app.services.training.learning import steps

    return ok(request, await steps(ctx, id))


@router.post("/training/plans/{id}/steps/{step_id}/complete", responses=r.documented(TrainingStepOut))
async def complete_route(
    id: int, step_id: int, request: Request, body: TrainingStepComplete,
    key: str = Header(..., alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(employee_actor),
):
    from app.services.training.learning import complete

    return ok(request, await complete(ctx, id, step_id, body, key))


@router.post("/training/plans/{id}/retests", responses=r.documented(TrainingRetestOut))
async def retest_route(
    id: int, request: Request, body: TrainingRetestCreate,
    key: str = Header(..., alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(training_staff),
):
    from app.services.training.retests import create

    return ok(request, await create(ctx, id, body, key))


@router.get("/training/plans/{id}/effects", responses=r.documented(TrainingEffectsOut))
async def effects_route(id: int, request: Request, ctx=Depends(get_context)):
    from app.services.training.retests import effects

    return ok(request, await effects(ctx, id))
