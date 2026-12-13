from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select

from app.models.pgsql_models import AssessmentTask, TalentArchive
from app.schemas import responses as r
from app.schemas.modules import AssessmentGenerateRequest, AssessmentSubmitRequest
from app.services.assessment_service import assessment_out, generate, submit, tab_switch, task
from app.services.context import get_context, ok, page, roles

router = APIRouter()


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
    allowed = ctx.scope(select(TalentArchive.id).where(TalentArchive.deleted_at.is_(None)))
    stmt = (
        select(AssessmentTask)
        .where(AssessmentTask.talent_id.in_(allowed))
        .order_by(AssessmentTask.id.desc())
    )
    if ctx.user.role_code == "employee":
        stmt = stmt.where(AssessmentTask.status.in_(["assigned", "completed"]))

    def project(row):
        data = assessment_out(row, ctx.user)
        if ctx.user.role_code == "employee" and not row.started_at and row.status != "completed":
            data["questions_snapshot"] = []
        return data

    return ok(request, await page(ctx.pg, stmt, page_no, page_size, project))


@router.get("/assessments/{id}", responses=r.documented(r.mod.AssessmentOut))
async def detail(id: int, request: Request, ctx=Depends(roles("hr", "admin", "employee"))):
    row = await task(ctx, id, start=True)
    result = assessment_out(row, ctx.user)
    await ctx.save()
    return ok(request, result)


@router.post("/assessments/{id}/tab-switch", responses=r.documented(r.mod.TabSwitchData))
async def switch(id: int, request: Request, ctx=Depends(roles("employee"))):
    return ok(request, await tab_switch(ctx, await task(ctx, id)))


@router.post("/assessments/{id}/submit", responses=r.documented(r.mod.AssessmentOut))
async def submit_route(
    id: int, request: Request, body: AssessmentSubmitRequest, ctx=Depends(roles("employee"))
):
    return ok(request, await submit(ctx, await task(ctx, id), body))
