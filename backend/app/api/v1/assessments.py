from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select

from app.models.pgsql_models import AssessmentTask, TalentArchive
from app.schemas import responses as r
from app.schemas.modules import AssessmentGenerateRequest, AssessmentSubmitRequest
from app.services.assessment_service import generate, protected_assessment_out, submit, tab_switch, task
from app.services.context import get_context, ok, page, roles

router = APIRouter()


async def employee_actor(ctx=Depends(get_context)):
    enabled = (
        ctx.access.has_identity("employee") if ctx.access is not None else ctx.user.role_code == "employee"
    )
    if not enabled:
        from app.core.exceptions import AppException, ErrorCode

        raise AppException(ErrorCode.FORBIDDEN)
    return ctx


@router.post("/assessments/generate", responses=r.documented(r.mod.AssessmentGenerateData))
async def generate_route(
    request: Request, body: AssessmentGenerateRequest, ctx=Depends(roles("hr", "admin"))
):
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
