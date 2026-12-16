from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header, Request, Response
from sqlalchemy import select

from app.core.contracts import check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import Position
from app.schemas import matching_m6 as m6
from app.schemas import responses as r
from app.schemas.modules import (
    JobToTalentsMatchRequest,
    PositionOut,
    PositionParseJDRequest,
    PositionUpdateRequest,
    TalentToJobsMatchRequest,
)
from app.services.context import get_context, ok, out, roles
from app.services.match_service import (
    authorize_position,
    matches,
    parse_jd,
    position,
    shortages,
    update_job,
    visible_positions,
)
from app.services.matching import service as matching_m6

router = APIRouter()
legacy_reader = roles("hr", "executive", "admin")
legacy_writer = roles("hr", "admin")


async def reader(ctx=Depends(get_context)):
    return ctx if ctx.access is not None else await legacy_reader(ctx)


async def writer(ctx=Depends(get_context)):
    return ctx if ctx.access is not None else await legacy_writer(ctx)


@router.get("/positions/shortage-alerts", responses=r.documented(r.Items[r.mod.PositionShortageAlertOut]))
async def alerts(request: Request, ctx=Depends(reader)):
    return ok(request, {"items": await shortages(ctx)})


@router.get("/positions", responses=r.documented(r.Items[r.mod.PositionOut]))
async def positions(request: Request, ctx=Depends(reader)):
    stmt = select(Position).where(Position.deleted_at.is_(None)).order_by(Position.id)
    rows = await visible_positions(ctx, stmt)
    return ok(request, {"items": [out(r, PositionOut) for r in rows]})


@router.post("/positions/parse-jd", responses=r.documented(r.mod.PositionOut))
async def jd(request: Request, body: PositionParseJDRequest, ctx=Depends(writer)):
    return ok(request, out(await parse_jd(ctx, body), PositionOut))


@router.put("/positions/{id}", responses=r.documented(r.mod.PositionOut))
async def edit(
    id: int,
    request: Request,
    body: PositionUpdateRequest,
    response: Response,
    if_match: str | None = Header(None),
    ctx=Depends(writer),
):
    job = await position(ctx, id)
    await ctx.mysql.refresh(job, with_for_update=True)
    if job.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    await authorize_position(ctx, job.dept_id, "edit")
    if if_match is not None:
        check_version(if_match, job.row_version)
    updated = await update_job(ctx, job, body)
    response.headers["ETag"] = f'"{updated.row_version}"'
    return ok(request, out(updated, PositionOut))


@router.delete("/positions/{id}", responses=r.documented(None))
async def delete(id: int, request: Request, ctx=Depends(writer)):
    job = await position(ctx, id)
    await authorize_position(ctx, job.dept_id, "edit")
    job.deleted_at = datetime.now(UTC).replace(tzinfo=None)
    await ctx.vectors.delete("col_job_models", f"job_id == {id}")
    await ctx.save()
    return ok(request)


@router.post("/matching/job-to-talents", responses=r.documented(r.Items[r.mod.JobMatchResultOut]))
async def forward(request: Request, body: JobToTalentsMatchRequest, ctx=Depends(reader)):
    skill = await ctx.skill("skill_job_match", rate=True)
    job = await position(ctx, body.job_id)
    result = await matches(
        ctx,
        job,
        include_in_service=body.include_in_service,
        include_candidates=body.include_candidates,
        top_k=body.top_k,
        preference=skill.custom_preference_rule,
    )
    await ctx.save()
    return ok(request, {"items": result})


@router.post("/matching/talent-to-jobs", responses=r.documented(r.Items[r.mod.JobMatchResultOut]))
async def reverse(request: Request, body: TalentToJobsMatchRequest, ctx=Depends(reader)):
    from app.services.match_service import reverse_matches

    skill = await ctx.skill("skill_job_match", rate=True)
    result = await reverse_matches(
        ctx,
        await ctx.talent(body.talent_id, resource="position_matching"),
        body.top_k,
        skill.custom_preference_rule,
    )
    await ctx.save()
    return ok(request, {"items": result})


@router.post("/matching/m6/job-to-talents", responses=r.documented(m6.MatchingResults))
async def m6_forward(request: Request, body: JobToTalentsMatchRequest, ctx=Depends(reader)):
    return ok(request, await matching_m6.forward(ctx, body))


@router.post("/matching/m6/talent-to-jobs", responses=r.documented(m6.MatchingResults))
async def m6_reverse(request: Request, body: TalentToJobsMatchRequest, ctx=Depends(reader)):
    return ok(request, await matching_m6.reverse(ctx, body))


@router.post("/matching/weight-simulations", responses=r.documented(m6.WeightComparison))
async def simulations(request: Request, body: m6.WeightSimulationRequest, ctx=Depends(reader)):
    return ok(request, await matching_m6.compare(ctx, body))


@router.post("/positions/{id}/weight-suggestions", responses=r.documented(m6.WeightSuggestion))
async def weight_suggestion(id: int, request: Request, ctx=Depends(reader)):
    return ok(request, await matching_m6.weight_suggestion(ctx, id))


@router.post("/positions/{id}/succession", responses=r.documented(m6.SuccessionPlan))
async def succession(id: int, request: Request, body: m6.SuccessionRequest, ctx=Depends(reader)):
    return ok(request, await matching_m6.succession(ctx, id, body.top_k))


@router.post("/positions/{id}/succession-drafts", responses=r.documented(m6.SuccessionDraftOut))
async def succession_draft(
    id: int,
    request: Request,
    body: m6.SuccessionDraftRequest,
    version: str | None = Header(None, alias="If-Match"),
    key: str | None = Header(None, alias="Idempotency-Key"),
    ctx=Depends(writer),
):
    return ok(request, await matching_m6.save_draft(ctx, id, body, version, key))


@router.get("/positions/{id}/succession-drafts/{draft_id}", responses=r.documented(m6.SuccessionDraftOut))
async def draft_detail(id: int, draft_id: int, request: Request, ctx=Depends(reader)):
    return ok(request, await matching_m6.get_draft(ctx, id, draft_id))
