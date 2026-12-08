from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select

from app.models.mysql_models import Position
from app.schemas.modules import (
    JobToTalentsMatchRequest,
    PositionOut,
    PositionParseJDRequest,
    PositionUpdateRequest,
    TalentToJobsMatchRequest,
)
from app.services.context import ok, out, roles
from app.services.match_service import matches, parse_jd, position, shortages, update_job

router = APIRouter()
reader = roles("hr", "executive", "admin")
writer = roles("hr", "admin")


@router.get("/positions/shortage-alerts")
async def alerts(request: Request, ctx=Depends(reader)):
    return ok(request, {"items": await shortages(ctx)})


@router.get("/positions")
async def positions(request: Request, ctx=Depends(reader)):
    stmt = select(Position).where(Position.deleted_at.is_(None)).order_by(Position.id)
    if ctx.user.data_scope != "all":
        stmt = stmt.where(Position.dept_id == ctx.user.dept_id)
    rows = (await ctx.mysql.scalars(stmt)).all()
    return ok(request, {"items": [out(r, PositionOut) for r in rows]})


@router.post("/positions/parse-jd")
async def jd(request: Request, body: PositionParseJDRequest, ctx=Depends(writer)):
    return ok(request, out(await parse_jd(ctx, body), PositionOut))


@router.put("/positions/{id}")
async def edit(id: int, request: Request, body: PositionUpdateRequest, ctx=Depends(writer)):
    return ok(request, out(await update_job(ctx, await position(ctx, id), body), PositionOut))


@router.delete("/positions/{id}")
async def delete(id: int, request: Request, ctx=Depends(writer)):
    job = await position(ctx, id)
    job.deleted_at = datetime.now(UTC).replace(tzinfo=None)
    await ctx.vectors.delete("col_job_models", f"job_id == {id}")
    await ctx.save()
    return ok(request)


@router.post("/matching/job-to-talents")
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


@router.post("/matching/talent-to-jobs")
async def reverse(request: Request, body: TalentToJobsMatchRequest, ctx=Depends(reader)):
    from app.services.match_service import reverse_matches

    skill = await ctx.skill("skill_job_match", rate=True)
    result = await reverse_matches(
        ctx, await ctx.talent(body.talent_id), body.top_k, skill.custom_preference_rule
    )
    await ctx.save()
    return ok(request, {"items": result})
