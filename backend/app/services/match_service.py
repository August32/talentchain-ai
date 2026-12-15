import asyncio
import json
import re

from sqlalchemy import select, update

from app.ai.agents.job_matcher import JobModel, explain_match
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
                "jd_digest": row.jd_raw_text[:1300],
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
    statuses = ([] if not include_in_service else ["in_service"]) + (
        [] if not include_candidates else ["candidate_pool"]
    )
    statement = await scoped_candidates(
        ctx,
        select(TalentArchive).where(
            TalentArchive.deleted_at.is_(None),
            TalentArchive.person_status.in_(statuses),
            TalentArchive.highest_education.in_(EDUCATION[EDUCATION.index(job.min_education) :]),
            TalentArchive.work_years >= job.min_work_years,
        ),
    )
    talents = (await ctx.pg.scalars(statement)).all()
    if not talents:
        return []
    embedding = (await ctx.gateway("skill_job_match", "job_matcher").embed([job.jd_raw_text]))[0]
    hits = await ctx.vectors.search(
        "col_talent_resumes",
        embedding,
        filter="talent_id in " + json.dumps([t.id for t in talents]),
        limit=top_k,
    )
    scores = {h["talent_id"]: round(max(0, min(1, h["score"])) * 100, 2) for h in hits}
    talents = sorted(
        talents, key=lambda t: (t.id not in scores, -scores.get(t.id, 0), -float(t.work_years))
    )[:top_k]
    from app.services.talent_service import model_digest

    archives = {t.id: await model_digest(ctx, t) for t in talents}
    await matching_weights(ctx, job)
    if ctx.access is not None:
        await ctx.mysql.commit()
    sem = asyncio.Semaphore(5)

    async def _eval_candidate(t):
        async with sem:
            return t, await explain_match(
                ctx, job, t, preference, scores.get(t.id, 0.0), candidate_archive=archives[t.id]
            )

    evaluated = await asyncio.gather(*(_eval_candidate(t) for t in talents))
    await ctx.recheck_access()
    results = []
    for talent, state in evaluated:
        report = state["report"]
        row = JobMatchResult(
            job_id=job.id,
            job_name=job.job_name,
            talent_id=talent.id,
            vector_score=state["vector_score"],
            total_score=report["total_score"],
            dimension_scores=report["dimension_scores"],
            explanation_json={
                k: report[k] for k in ("advantages", "shortcomings", "recommendation", "explanation")
            },
        )
        ctx.pg.add(row)
        results.append((row, talent))
    await ctx.pg.flush()
    formatted = [
        {
            **out(row, JobMatchResultOut),
            "talent_name": talent.full_name,
            "dept_name": talent.dept_name,
            "person_status": talent.person_status,
            "talent_level": talent.talent_level,
            "highest_education": talent.highest_education,
            "work_years": float(talent.work_years),
        }
        for row, talent in results
    ]
    return sorted(formatted, key=lambda r: -r["total_score"])[:top_k]


async def reverse_matches(ctx, talent, top_k, preference):
    from app.services.talent_service import model_digest

    stmt = select(Position).where(
        Position.deleted_at.is_(None), Position.min_work_years <= talent.work_years
    )
    jobs = [
        j
        for j in await visible_positions(ctx, stmt)
        if EDUCATION.index(talent.highest_education) >= EDUCATION.index(j.min_education)
    ]
    if not jobs:
        return []
    candidate_archive = await model_digest(ctx, talent)
    for job in jobs:
        await matching_weights(ctx, job)
    if ctx.access is not None:
        await ctx.mysql.commit()
    vector = (await ctx.gateway("skill_job_match", "job_matcher").embed([candidate_archive]))[0]
    hits = await ctx.vectors.search(
        "col_job_models", vector, filter="job_id in " + json.dumps([j.id for j in jobs]), limit=top_k
    )
    scores = {h["job_id"]: round(max(0, min(1, h["score"])) * 100, 2) for h in hits}
    shortlisted_jobs = sorted(jobs, key=lambda j: (j.id not in scores, -scores.get(j.id, 0)))[:top_k]
    sem = asyncio.Semaphore(5)

    async def _eval_job(j):
        async with sem:
            return j, await explain_match(
                ctx, j, talent, preference, scores.get(j.id, 0.0), candidate_archive=candidate_archive
            )

    evaluated_jobs = await asyncio.gather(*(_eval_job(j) for j in shortlisted_jobs))
    await ctx.recheck_access()
    rows = []
    for job, state in evaluated_jobs:
        report = state["report"]
        row = JobMatchResult(
            job_id=job.id,
            job_name=job.job_name,
            talent_id=talent.id,
            vector_score=state["vector_score"],
            total_score=report["total_score"],
            dimension_scores=report["dimension_scores"],
            explanation_json={
                k: report[k] for k in ("advantages", "shortcomings", "recommendation", "explanation")
            },
        )
        ctx.pg.add(row)
        rows.append(row)
    await ctx.pg.flush()
    result = [{**out(row, JobMatchResultOut), "talent_name": talent.full_name} for row in rows]
    return sorted(result, key=lambda r: -r["total_score"])


async def shortages(ctx):
    stmt = select(Position).where(Position.deleted_at.is_(None))
    jobs = await visible_positions(ctx, stmt)
    all_talents = (
        await ctx.pg.scalars(
            await scoped_candidates(ctx, select(TalentArchive).where(TalentArchive.deleted_at.is_(None)))
        )
    ).all()
    alerts = []
    for job in jobs:
        qualified = [
            t
            for t in all_talents
            if t.job_id == job.id
            and t.person_status == "in_service"
            and EDUCATION.index(t.highest_education) >= EDUCATION.index(job.min_education)
            and float(t.work_years) >= float(job.min_work_years)
            and all(float(t.radar_scores.get(d, 0)) >= s for d, s in job.standard_radar_json.items())
        ]
        candidates = [
            t
            for t in all_talents
            if t.person_status == "in_service"
            and t not in qualified
            and EDUCATION.index(t.highest_education) >= EDUCATION.index(job.min_education)
            and float(t.work_years) >= float(job.min_work_years)
        ]
        gap = max(0, job.target_headcount - len(qualified))
        if gap or not candidates:
            dept = await ctx.mysql.get(Department, job.dept_id)
            scored = sorted(
                [
                    (
                        t,
                        sum(
                            min(100, float(t.radar_scores.get(d, 0)) / max(1, s) * 100)
                            for d, s in job.standard_radar_json.items()
                        )
                        / max(1, len(job.standard_radar_json)),
                    )
                    for t in candidates
                ],
                key=lambda item: -item[1],
            )[:3]
            alerts.append(
                {
                    "job_id": job.id,
                    "job_name": job.job_name,
                    "dept_id": job.dept_id,
                    "dept_name": dept.dept_name,
                    "target_headcount": job.target_headcount,
                    "current_qualified_count": len(qualified),
                    "shortage_gap": gap,
                    "risk_level": "high" if gap else "medium",
                    "recommended_backups": [
                        {
                            "talent_id": t.id,
                            "full_name": t.full_name,
                            "dept_name": t.dept_name,
                            "talent_level": t.talent_level,
                            "person_status": t.person_status,
                            "match_score": round(score, 2),
                            "highlight_reason": "已通过硬性门槛，按岗位能力覆盖率排序",
                        }
                        for t, score in scored
                    ],
                }
            )
    return alerts
