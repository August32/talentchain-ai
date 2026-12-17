import hashlib
import re

from sqlalchemy import select, update

from app.ai.agents.job_matcher import JobModel
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import Department, Position
from app.models.pgsql_models import JobMatchResult, TalentArchive
from app.schemas.modules import JobMatchResultOut
from app.services.access.engine import ObjectRef
from app.services.context import out


async def matching_weights(ctx, job):
    from app.models.governance import WeightVersion
    from app.services.versions import DEFAULT_WEIGHTS

    version = await ctx.mysql.get(WeightVersion, job.current_weight_id) if job.current_weight_id else None
    job._match_weights = version.weights if version else DEFAULT_WEIGHTS


async def authorize_position(ctx, dept_id, action="read"):
    if ctx.access is None:
        ctx.check_dept(dept_id)
    else:
        await ctx.access.authorize("position_matching", action, ObjectRef(dept_id=dept_id))


async def visible_positions(ctx, statement):
    if ctx.access is None:
        if ctx.user.data_scope != "all":
            statement = statement.where(Position.dept_id == ctx.user.dept_id)
        return (await ctx.mysql.scalars(statement)).all()
    resolve = await ctx.access.effect_resolver("position_matching", "read")
    rows = (await ctx.mysql.scalars(statement)).all()
    return [row for row in rows if resolve(ObjectRef(dept_id=row.dept_id))[0] == {"allow"}]


async def scoped_candidates(ctx, statement):
    if ctx.access is None:
        return ctx.scope(statement)
    ids = await ctx.access.authorized_talent_ids("position_matching")
    return statement.where(TalentArchive.id.in_(ids))


EDUCATION = ["其他", "大专", "本科", "硕士", "博士"]


async def position(ctx, id):
    job = await ctx.mysql.get(Position, id)
    if not job or job.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    await authorize_position(ctx, job.dept_id)
    return job


async def index_job(ctx, row):
    if ctx.access is not None:
        from app.services.versions import capture

        await capture(ctx.mysql, "position", row, ctx.user.user_id)
        await capture(ctx.mysql, "weights", row, ctx.user.user_id)
    embedding = (await ctx.gateway("skill_job_match", "job_matcher").embed([row.jd_raw_text]))[0]
    await ctx.vectors.upsert(
        "col_job_models",
        [
            {
                "job_id": row.id,
                "dept_id": row.dept_id,
                "min_education": row.min_education,
                "min_work_years": float(row.min_work_years),
                "jd_digest": hashlib.sha256(row.jd_raw_text.encode()).hexdigest(),
                "embedding": embedding,
            }
        ],
    )


async def parse_jd(ctx, body):
    skill = await ctx.skill("skill_job_match", rate=True)
    await authorize_position(ctx, body.dept_id, "edit")
    dept = await ctx.mysql.get(Department, body.dept_id)
    if not dept or dept.deleted_at:
        raise AppException(ErrorCode.INVALID_PARAMS, "部门不存在")
    years = re.search(r"(\d+)\s*年", body.jd_raw_text)
    result = await ctx.gateway("skill_job_match", "job_matcher").structured(
        "structured",
        {"scene": "岗位JD建模", **body.model_dump()},
        JobModel,
        preference=skill.custom_preference_rule,
        mock_data={
            "min_education": next((e for e in reversed(EDUCATION) if e in body.jd_raw_text), "本科"),
            "min_work_years": int(years[1]) if years else 0,
            "standard_radar_json": {
                d: 80 for d in ("专业技术", "数智应用", "业务理解", "项目协同", "创新突破", "管理潜质")
            },
            "required_skills_json": [s for s in ("Python", "SQL", "AI", "Java") if s in body.jd_raw_text],
        },
    )
    row = Position(**body.model_dump(), **result.model_dump())
    ctx.mysql.add(row)
    await ctx.mysql.flush()
    await index_job(ctx, row)
    await ctx.save()
    return row


async def update_job(ctx, row, body):
    data = body.model_dump(exclude_unset=True)
    if ctx.access is not None:
        from app.services.access.engine import ObjectRef

        await ctx.access.authorize("position_matching", "edit", ObjectRef(dept_id=row.dept_id))
        from app.services.versions import capture

        await capture(ctx.mysql, "position", row, ctx.user.user_id, "岗位更新前基线")
    if any(value is None for value in data.values()):
        raise AppException(ErrorCode.INVALID_PARAMS)
    if ctx.access is not None and data.get("dept_id", row.dept_id) != row.dept_id:
        object_id, version = row.id, row.row_version
        await ctx.change_scope("position", object_id, data, version)
        return await ctx.mysql.get(Position, object_id, populate_existing=True)
    if data.get("dept_id"):
        await authorize_position(ctx, data["dept_id"], "edit")
        dept = await ctx.mysql.get(Department, data["dept_id"])
        if not dept or dept.deleted_at:
            raise AppException(ErrorCode.INVALID_PARAMS, "部门不存在")
        await ctx.pg.execute(
            update(TalentArchive)
            .where(TalentArchive.job_id == row.id)
            .values(dept_id=dept.id, dept_name=dept.dept_name)
        )
    for key, value in data.items():
        setattr(row, key, value)
    await ctx.pg.execute(
        update(TalentArchive).where(TalentArchive.job_id == row.id).values(job_name=row.job_name)
    )
    await index_job(ctx, row)
    await ctx.save()
    return row


async def matches(ctx, job, *, include_in_service=True, include_candidates=True, top_k=10, preference=None):
    from app.schemas.modules import JobToTalentsMatchRequest
    from app.services.matching.service import forward

    result = await forward(
        ctx,
        JobToTalentsMatchRequest(
            job_id=job.id,
            include_in_service=include_in_service,
            include_candidates=include_candidates,
            top_k=top_k,
        ),
    )
    return await legacy_results(ctx, result["items"])


async def reverse_matches(ctx, talent, top_k, preference):
    from app.schemas.modules import TalentToJobsMatchRequest
    from app.services.matching.service import reverse

    result = await reverse(ctx, TalentToJobsMatchRequest(talent_id=talent.id, top_k=top_k))
    return await legacy_results(ctx, result["items"])


async def legacy_results(ctx, pairs):
    result = []
    for pair in pairs:
        candidate = pair["candidate"]
        if candidate["hard_filter_status"] != "passed" or candidate["official_score"] is None:
            continue
        result_id = getattr(ctx, "match_result_ids", {}).get((pair["job_id"], candidate["talent_id"]))
        row = await ctx.pg.get(JobMatchResult, result_id) if result_id else None
        if row:
            result.append(
                {
                    **out(row, JobMatchResultOut),
                    "talent_name": candidate["talent_name"],
                    "person_status": candidate["person_status"],
                }
            )
    return result


async def shortages(ctx):
    from app.services.matching.service import succession

    jobs = await visible_positions(ctx, select(Position).where(Position.deleted_at.is_(None)))
    ids = [job.id for job in jobs]
    alerts = []
    for job_id in ids:
        plan = await succession(ctx, job_id, explain_focus=False)
        row = await position(ctx, job_id)
        dept = await ctx.mysql.get(Department, row.dept_id)
        backups = []
        from app.services.matching import engine

        visible = {t.id: t for t in await engine.people(ctx, True, False)}
        for suggestion in plan["candidates"]:
            candidate = suggestion["candidate"]
            talent = visible.get(candidate["talent_id"])
            if (
                talent
                and candidate["hard_filter_status"] == "passed"
                and candidate["official_score"] is not None
            ):
                backups.append(
                    {
                        "talent_id": talent.id,
                        "full_name": candidate["talent_name"],
                        "dept_name": talent.dept_name,
                        "talent_level": talent.talent_level,
                        "person_status": "in_service",
                        "match_score": candidate["official_score"],
                        "highlight_reason": "同一版本分项程序复算，硬性条件通过；待人工任用评审",
                    }
                )
        if plan["vacant"] or not plan["candidates"]:
            alerts.append(
                {
                    "job_id": job_id,
                    "job_name": row.job_name,
                    "dept_id": row.dept_id,
                    "dept_name": dept.dept_name,
                    "target_headcount": plan["target"],
                    "current_qualified_count": plan["qualified_count"],
                    "shortage_gap": plan["vacant"],
                    "risk_level": "high" if plan["vacant"] else "medium",
                    "recommended_backups": backups[:3],
                }
            )
    return alerts
