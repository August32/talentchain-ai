from fastapi import APIRouter, Depends, Header, Query, Request
from sqlalchemy import select

from app.models.pgsql_models import AssessmentTask, TalentArchive
from app.schemas import responses as r
from app.schemas.assessment_m7 import (
    AssessmentAnswersSave,
    AssessmentSessionState,
    PaperCreate,
    PaperOut,
    QuestionOut,
    QuestionWrite,
    ScoreReportOut,
    ScoreReviewCreate,
)
from app.schemas.modules import AssessmentGenerateRequest, AssessmentSubmitRequest
from app.services.assessment_service import generate, protected_assessment_out, submit, tab_switch, task
from app.services.context import employee_actor, get_context, ok, page, roles

router = APIRouter()


async def generator(ctx=Depends(get_context)):
    if ctx.access is None:
        return await roles("hr", "admin")(ctx)
    return ctx


@router.post("/assessments/generate", responses=r.documented(r.mod.AssessmentGenerateData))
async def generate_route(request: Request, body: AssessmentGenerateRequest, ctx=Depends(generator)):
    return ok(request, await generate(ctx, body))


@router.get("/assessments", responses=r.documented(r.Page[r.mod.AssessmentOut]))
async def listing(
    request: Request,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(get_context),
):
    allowed = (
        await ctx.access.authorized_talent_ids("assessment")
        if ctx.access is not None
        else ctx.scope(select(TalentArchive.id).where(TalentArchive.deleted_at.is_(None)))
    )
    stmt = (
        select(AssessmentTask)
        .where(AssessmentTask.talent_id.in_(allowed))
        .order_by(AssessmentTask.id.desc())
    )
    if ctx.user.role_code == "employee":
        stmt = stmt.where(AssessmentTask.status.in_(["assigned", "completed"]))

    result = await page(ctx.pg, stmt, page_no, page_size)
    projected = []
    for row in result["items"]:
        data = await protected_assessment_out(ctx, row)
        if ctx.user.role_code == "employee" and not row.started_at and row.status != "completed":
            data["questions_snapshot"] = []
        projected.append(data)
    result["items"] = projected
    return ok(request, result)


@router.get("/assessments/{id}", responses=r.documented(r.mod.AssessmentOut))
async def detail(id: int, request: Request, ctx=Depends(get_context)):
    row = await task(ctx, id, start=True)
    result = await protected_assessment_out(ctx, row)
    await ctx.save()
    return ok(request, result)


@router.post("/assessments/{id}/tab-switch", responses=r.documented(r.mod.TabSwitchData))
async def switch(id: int, request: Request, ctx=Depends(employee_actor)):
    return ok(request, await tab_switch(ctx, await task(ctx, id)))


@router.post("/assessments/{id}/submit", responses=r.documented(r.mod.AssessmentOut))
async def submit_route(
    id: int, request: Request, body: AssessmentSubmitRequest, ctx=Depends(employee_actor)
):
    return ok(request, await submit(ctx, await task(ctx, id), body))


@router.get("/assessments/{id}/session", responses=r.documented(AssessmentSessionState))
async def session_route(id: int, request: Request, ctx=Depends(employee_actor)):
    from app.services.assessments.sessions import owner, session_state

    row = await task(ctx, id, start=True)
    await owner(ctx, row)
    await ctx.recheck_access()
    await ctx.save()
    return ok(request, session_state(row))


@router.put("/assessments/{id}/answers", responses=r.documented(AssessmentSessionState))
async def answers_route(
    id: int,
    request: Request,
    body: AssessmentAnswersSave,
    key: str = Header(..., alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(employee_actor),
):
    from app.services.assessments.sessions import save_answers

    return ok(request, await save_answers(ctx, await task(ctx, id), body, key))


@router.post("/questions", responses=r.documented(QuestionOut))
async def create_question_route(
    request: Request,
    body: QuestionWrite,
    key: str = Header(..., alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(generator),
):
    from app.services.assessments.bank import mutate

    return ok(request, await mutate(ctx, body, key))


@router.put("/questions/{id}", responses=r.documented(QuestionOut))
async def update_question_route(
    id: int,
    request: Request,
    body: QuestionWrite,
    version: str = Header(..., alias="If-Match", pattern=r'"[1-9][0-9]*"'),
    key: str = Header(..., alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(generator),
):
    from app.services.assessments.bank import mutate

    return ok(
        request, await mutate(ctx, body, key, question_id=id, expected_version=int(version.strip('"')))
    )


@router.get("/questions", responses=r.documented(r.Page[QuestionOut]))
async def questions_route(
    request: Request,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(generator),
):
    from app.models.pgsql_models import ExamQuestion
    from app.services.assessments.bank import manager, question_out

    await manager(ctx)
    result = await page(
        ctx.pg,
        select(ExamQuestion)
        .where(
            ExamQuestion.current_version_id.is_not(None),
        )
        .order_by(ExamQuestion.id.desc()),
        page_no,
        page_size,
    )
    result["items"] = [await question_out(ctx, row.current_version_id) for row in result["items"]]
    return ok(request, result)


@router.post("/papers", responses=r.documented(PaperOut))
async def paper_create_route(
    request: Request,
    body: PaperCreate,
    key: str = Header(..., alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(generator),
):
    from app.services.assessments.bank import mutate

    return ok(request, await mutate(ctx, body, key, paper=True))


@router.get("/papers/{id}", responses=r.documented(PaperOut))
async def paper_detail_route(id: int, request: Request, ctx=Depends(generator)):
    from app.services.assessments.bank import manager, paper_out

    await manager(ctx)
    return ok(request, await paper_out(ctx, id))


@router.get("/assessments/{id}/reviews", responses=r.documented(r.Items[ScoreReportOut]))
async def reviews_route(id: int, request: Request, ctx=Depends(get_context)):
    from app.services.assessments.reports import history, report_out

    reports = await history(ctx, await task(ctx, id))
    return ok(
        request,
        {"items": [report_out(report, reports[max(0, index - 1)]) for index, report in enumerate(reports)]},
    )


@router.post("/assessments/{id}/reviews", responses=r.documented(ScoreReportOut))
async def review_route(
    id: int,
    request: Request,
    body: ScoreReviewCreate,
    key: str = Header(..., alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(generator),
):
    from app.services.assessments.reports import review

    return ok(request, await review(ctx, await task(ctx, id), body, key))
