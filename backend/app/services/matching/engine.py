"""Deterministic, source-bound matching factors shared by both directions."""

import hashlib
import json
import math
from datetime import UTC, datetime

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import AuthEpoch, WeightVersion
from app.models.mysql_models import Position, User
from app.models.pgsql_models import AssessmentTask, TalentArchive
from app.models.talent_history import Certificate, SkillTag, TalentSkill
from app.schemas.matching_m6 import MatchCandidate, MatchWeights
from app.schemas.talent_m6 import TalentEvidence
from app.services.access.engine import ObjectRef
from app.services.tasks.ledger import digest
from app.services.versions import DEFAULT_WEIGHTS

FACTOR_NAMES = {
    "skill_fit": "核心技能契合",
    "experience_fit": "履历年限匹配",
    "assessment_fit": "测评胜任度",
    "vector_score": "语义经历相关度",
}

EDUCATION = ["其他", "大专", "本科", "硕士", "博士"]
SCOPE = "仅当前授权可见来源；硬条件失败或待核实不排名，缺正权重分项不补零；储备不占在职编制。"


def fail(message="匹配来源或版本已变化，请刷新重试", code=ErrorCode.VERSION_CONFLICT):
    raise AppException(code, message)


async def authorize(ctx, write=False):
    actor = await ctx.mysql.get(User, ctx.user.user_id, populate_existing=True)
    epoch = await ctx.mysql.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == ctx.user.user_id))
    roles = ("hr",) if write else ("hr", "executive")
    if not actor or actor.deleted_at or not actor.is_active or epoch != ctx.user.auth_epoch:
        fail("当前无匹配权限", ErrorCode.FORBIDDEN)
    if ctx.access is None:
        if actor.role_code not in roles or ctx.user.role_code not in roles:
            fail("当前无匹配权限", ErrorCode.FORBIDDEN)
    else:
        await ctx.access.refresh(write=write)
        if ctx.access.admin:
            fail("运维身份不可访问敏感匹配", ErrorCode.FORBIDDEN)
        # Resolve grants against actual departments, including selected-department
        # scopes. An empty ObjectRef cannot establish scoped authority.
        departments = (
            await ctx.mysql.scalars(
                select(Position.dept_id).where(Position.deleted_at.is_(None)).distinct()
            )
        ).all()
        permitted = False
        for dept_id in departments:
            effects, _ = await ctx.access.effects(
                "position_matching", "edit" if write else "read", ObjectRef(dept_id=dept_id)
            )
            if effects == {"allow"}:
                permitted = True
                break
        if not permitted:
            fail("当前没有岗位匹配授权", ErrorCode.FORBIDDEN)
    await ctx.recheck_access()


async def allowed(ctx, resource, obj, action="read"):
    if ctx.access is None:
        return ctx.user.data_scope == "all" or (
            ctx.user.data_scope == "dept" and obj.dept_id == ctx.user.dept_id
        )
    effects, _ = await ctx.access.effects(resource, action, obj)
    return effects == {"allow"}


async def job(ctx, job_id, write=False):
    row = await ctx.mysql.get(Position, job_id, populate_existing=True)
    if not row or row.deleted_at:
        fail("岗位不存在", ErrorCode.NOT_FOUND)
    if not await allowed(
        ctx, "position_matching", ObjectRef(dept_id=row.dept_id), "edit" if write else "read"
    ):
        fail("岗位不可见", ErrorCode.FORBIDDEN)
    return row


async def people(ctx, include_in_service=True, include_candidates=True):
    statuses = (["in_service"] if include_in_service else []) + (
        ["candidate_pool"] if include_candidates else []
    )
    rows = (
        await ctx.pg.scalars(
            select(TalentArchive)
            .where(TalentArchive.deleted_at.is_(None), TalentArchive.person_status.in_(statuses))
            .order_by(TalentArchive.id)
            .execution_options(populate_existing=True)
        )
    ).all()
    result = []
    for row in rows:
        obj = ObjectRef(row.user_id, row.dept_id, row.id)
        if not await allowed(ctx, "position_matching", obj):
            continue
        if ctx.access is None or await allowed(ctx, "talent_archive", obj):
            result.append(row)
        elif not ctx.access.admin:
            archive_effects, _ = await ctx.access.effects("talent_archive", "read", obj)
            if not archive_effects:
                result.append(row)
    return result


def proof(kind, source_id, version, field, tid=None, quote=None):
    return {
        "source_type": kind,
        "source_id": source_id,
        "source_version": version,
        "talent_id": tid,
        "field": field,
        "quote": quote,
    }


def condition(field, required, actual, evidence, passed=None):
    status = "pending_verification" if passed is None else "passed" if passed else "failed"
    return {"field": field, "required": required, "actual": actual, "status": status, "evidence": evidence}


async def skills(ctx, talent):
    from app.services.talents.governance import evidence

    rows = (
        await ctx.pg.scalars(
            select(TalentSkill).where(
                TalentSkill.talent_id == talent.id, TalentSkill.review_status == "approved"
            )
        )
    ).all()
    result = {}
    for row in rows:
        tag = await ctx.pg.get(SkillTag, row.tag_id, populate_existing=True)
        if not tag or tag.deleted_at:
            continue
        try:
            source = TalentEvidence.model_validate(row.source_locator)
            await evidence(ctx, talent, source)
        except (AppException, ValueError):
            continue
        result[tag.canonical_name] = proof(
            "talent_skill", row.id, row.row_version, "canonical_name", talent.id, tag.canonical_name
        )
    return result


async def pair(ctx, position, talent, vector=None):
    archive = proof(
        "archive", talent.id, talent.row_version, "highest_education", talent.id, talent.highest_education
    )
    sensitive = ctx.access is None or await allowed(
        ctx, "talent_archive", ctx.access.ref(talent), "read_sensitive_detail"
    )
    page_methods = (
        await ctx.access.field_methods(
            "talent_archive", "page", ctx.access.ref(talent), authority_resource="position_matching"
        )
        if ctx.access
        else None
    )

    def revealed(field):
        if field in {"full_name", "highest_education", "work_years", "profile_tags"}:
            return True
        if field == "certificates":
            return sensitive
        from app.schemas.access import MASK_FIELDS

        return (
            sensitive
            and field in MASK_FIELDS["talent_archive"]
            and (page_methods is None or page_methods.get(field) == "reveal")
        )

    degree_known = revealed("highest_education") and talent.highest_education in EDUCATION[1:]
    years = float(talent.work_years) if talent.work_years is not None else None
    years_known = revealed("work_years") and years is not None and years > 0
    checks = [
        condition(
            "highest_education",
            position.min_education,
            talent.highest_education if degree_known else None,
            [archive] if degree_known else [],
            EDUCATION.index(talent.highest_education) >= EDUCATION.index(position.min_education)
            if degree_known and position.min_education in EDUCATION
            else None,
        ),
        condition(
            "work_years",
            float(position.min_work_years),
            years if years_known else None,
            [proof("archive", talent.id, talent.row_version, "work_years", talent.id, str(years))]
            if years_known
            else [],
            years >= float(position.min_work_years) if years_known else None,
        ),
    ]
    certs = (
        await ctx.pg.scalars(
            select(Certificate).where(Certificate.talent_id == talent.id, Certificate.deleted_at.is_(None))
        )
    ).all()
    today = datetime.now(UTC).date()
    for required in position.required_qualifications_json or []:
        found = [c for c in certs if c.name == required] if revealed("certificates") else []
        active = [
            c for c in found if c.valid_from <= today and (c.expires_on is None or today < c.expires_on)
        ]
        cert = active[0] if active else found[0] if found else None
        checks.append(
            condition(
                "qualification:" + required,
                required,
                cert.name if cert else None,
                [
                    proof(
                        "certificate",
                        cert.id,
                        cert.row_version,
                        "validity",
                        talent.id,
                        f"{cert.valid_from}/{cert.expires_on}",
                    )
                ]
                if cert
                else [],
                bool(active) if found else None,
            )
        )
    owned = await skills(ctx, talent) if revealed("profile_tags") else {}
    required = set(position.required_skills_json or [])
    factor_skill = (
        (len(required & owned.keys()) / len(required) * 100)
        if required and owned
        else (100.0 if not required else None)
    )
    skill_evidence = [owned[name] for name in sorted(required & owned.keys())]
    if not required:
        skill_evidence = [
            proof("position", position.id, position.row_version, "required_skills_json", quote="[]")
        ]
    skill_missing = sorted(required - owned.keys())
    # The absence of a reviewed skill cannot prove a zero capability score.
    if skill_missing:
        factor_skill = None
    assessments = (
        await ctx.pg.scalars(
            select(AssessmentTask)
            .where(AssessmentTask.talent_id == talent.id, AssessmentTask.status == "completed")
            .order_by(AssessmentTask.id.desc())
        )
    ).all()
    assessment_score, assessment_evidence = None, []
    dimensions = list((position.standard_radar_json or {}).keys())
    score_access = True
    if ctx.access is not None:
        obj = ctx.access.ref(talent)
        score_access = await allowed(ctx, "assessment", obj)
        if score_access:
            methods = await ctx.access.field_methods("assessment", "page", obj)
            score_access = methods.get("dimension_scores") == "reveal"
    if dimensions and score_access:
        for source in assessments:
            values = source.dimension_scores or {}
            if all(
                type(values.get(d)) in (float, int) and math.isfinite(values[d]) and 0 <= values[d] <= 100
                for d in dimensions
            ):
                assessment_score = sum(values[d] for d in dimensions) / len(dimensions)
                assessment_evidence = [
                    proof(
                        "assessment",
                        source.id,
                        source.row_version,
                        "dimension_scores." + d,
                        talent.id,
                        str(values[d]),
                    )
                    for d in dimensions
                ]
                break
    factors = [
        {
            "key": "skill_fit",
            "score": factor_skill,
            "explanation": "仅计入已审核且来源当前有效的技能；缺项待核实",
            "evidence": skill_evidence,
        },
        {
            "key": "experience_fit",
            "score": min(100, years / max(1, float(position.min_work_years)) * 80) if years_known else None,
            "explanation": "有据年限/岗位最低年限×80，最高100；默认0不作证据",
            "evidence": checks[1]["evidence"],
        },
        {
            "key": "assessment_fit",
            "score": assessment_score,
            "explanation": "同一已完成测评的岗位同名维度均值；缺维度不补零",
            "evidence": assessment_evidence,
        },
        {
            "key": "vector_score",
            "score": vector["score"] if vector else None,
            "explanation": "当前原件摘要一致的受控Milvus召回分数，缺索引不补分",
            "evidence": [
                proof(
                    "job_vector" if vector and vector.get("job_id") else "talent_vector",
                    vector.get("job_id", talent.id),
                    vector.get("job_version", talent.row_version),
                    "cosine_similarity",
                    talent.id,
                    str(vector["score"]),
                )
            ]
            if vector
            else [],
        },
    ]
    status = (
        "failed"
        if any(c["status"] == "failed" for c in checks)
        else (
            "pending_verification"
            if any(c["status"] == "pending_verification" for c in checks)
            else "passed"
        )
    )
    return MatchCandidate(
        talent_id=talent.id,
        talent_name=talent.full_name if revealed("full_name") else "受限人才",
        talent_version=talent.row_version,
        archive_version_id=talent.current_archive_id,
        profile_version_id=talent.current_profile_id,
        person_status=talent.person_status,
        hard_filter_status=status,
        hard_conditions=checks,
        factors=factors,
        advantages=["已核验技能：" + name for name in sorted(required & owned.keys())],
        shortcomings=["技能待核实：" + name for name in skill_missing],
        uncertainty=[FACTOR_NAMES[f["key"]] + "缺少当前有效证据" for f in factors if f["score"] is None],
    ).model_dump(mode="json")


def total(candidate, weights):
    if candidate["hard_filter_status"] != "passed":
        return None
    terms = {f["key"]: f["score"] for f in candidate["factors"]}
    if any(terms[key] is None and weight > 0 for key, weight in weights.items()):
        return None
    return round(sum((terms[key] or 0) * weight for key, weight in weights.items()), 4)


def rank(candidates, weights, simulated=None):
    for item in candidates:
        item["official_score"] = total(item, weights)
        if simulated is not None:
            item["simulated_score"] = total(item, simulated)
    for score, field in [("official_score", "official_rank"), ("simulated_score", "simulated_rank")]:
        ordered = sorted(
            [c for c in candidates if c[score] is not None], key=lambda c: (-c[score], c["talent_id"])
        )
        for index, item in enumerate(ordered, 1):
            item[field] = index
    return sorted(
        candidates, key=lambda c: (c["official_rank"] is None, c["official_rank"] or 0, c["talent_id"])
    )


async def weights(ctx, position):
    version = (
        await ctx.mysql.get(WeightVersion, position.current_weight_id)
        if position.current_weight_id
        else None
    )
    if version and version.position_id != position.id:
        fail()
    return MatchWeights.model_validate(version.weights if version else DEFAULT_WEIGHTS).model_dump()


async def source_signature(ctx, position, candidates):
    from sqlalchemy import inspect

    from app.models.governance import WeightVersion
    from app.models.talent_history import ArchiveVersion, ProfileVersion, TagAlias

    def record(row):
        return {c.key: str(getattr(row, c.key)) for c in inspect(type(row)).columns}

    ids = [t.id for t in candidates]
    sources = {}
    for model in (Certificate, TalentSkill, AssessmentTask, ArchiveVersion, ProfileVersion):
        rows = (
            await ctx.pg.scalars(
                select(model)
                .where(model.talent_id.in_(ids))
                .order_by(model.id)
                .execution_options(populate_existing=True)
            )
        ).all()
        sources[model.__name__] = [record(r) for r in rows]
    for model in (SkillTag, TagAlias):
        rows = (
            await ctx.pg.scalars(select(model).order_by(model.id).execution_options(populate_existing=True))
        ).all()
        sources[model.__name__] = [record(r) for r in rows]
    weights_row = (
        await ctx.mysql.get(WeightVersion, position.current_weight_id, populate_existing=True)
        if position.current_weight_id
        else None
    )
    return digest(
        {
            "job": record(position),
            "people": [record(t) for t in candidates],
            "sources": sources,
            "weight": record(weights_row) if weights_row else None,
            "date": datetime.now(UTC).date().isoformat(),
            "space": ctx.access.space if ctx.access else "legacy",
        }
    )


async def freeze(ctx, position, candidates, *, reverse=False, explain_focus=True):
    from app.services.talent_service import digest as archive_digest

    baseline = await source_signature(ctx, position, candidates)
    preliminary = [await pair(ctx, position, t) for t in candidates]
    eligible = {c["talent_id"] for c in preliminary if c["hard_filter_status"] == "passed"}
    vectors = {}
    can_model_job = True
    if reverse and eligible:
        owner = next(t for t in candidates if t.id in eligible)
        payload = {"skills": position.required_skills_json}
        can_model_talent = True
        if can_model_talent:
            payload = {
                "highest_education": owner.highest_education,
                "work_years": float(owner.work_years),
                "approved_skills": sorted((await skills(ctx, owner)).keys()),
            }
            embedded = (
                await ctx.gateway("skill_job_match", "job_matcher").embed(
                    [json.dumps(payload, ensure_ascii=False)]
                )
            )[0]
            hits = await ctx.vectors.search(
                "col_job_models", embedded, filter=f"job_id in [{position.id}]", limit=1
            )
            for hit in hits:
                value = hit.get("score")
                if (
                    hit.get("job_id") == position.id
                    and hit.get("jd_digest") == hashlib.sha256(position.jd_raw_text.encode()).hexdigest()
                    and type(value) in (float, int)
                    and math.isfinite(value)
                ):
                    vectors[owner.id] = {
                        "score": max(0, min(1, value)) * 100,
                        "job_id": position.id,
                        "job_version": position.row_version,
                    }
    elif eligible and can_model_job:
        query = json.dumps(
            {
                "job_id": position.id,
                "skills": position.required_skills_json,
                "requirements": position.required_qualifications_json,
            },
            ensure_ascii=False,
        )
        embedding = (await ctx.gateway("skill_job_match", "job_matcher").embed([query]))[0]
        hits = await ctx.vectors.search(
            "col_talent_resumes",
            embedding,
            filter="talent_id in " + json.dumps(sorted(eligible)),
            limit=len(eligible),
        )
        by_id = {t.id: t for t in candidates if t.id in eligible}
        for hit in hits:
            owner = by_id.get(hit.get("talent_id"))
            # Raw digest is used solely for local freshness comparison, never sent to a provider.
            if owner and hit.get("resume_digest") == archive_digest(owner):
                value = hit.get("score")
                if type(value) in (float, int) and math.isfinite(value):
                    vectors[owner.id] = {"score": max(0, min(1, value)) * 100}
    # Release repeatable-read snapshots before proving source and scope are still current.
    job_id, ids = position.id, [t.id for t in candidates]
    await ctx.pg.rollback()
    await ctx.mysql.rollback()
    await authorize(ctx)
    position = await job(ctx, job_id)
    current_people = {t.id: t for t in await people(ctx)}
    if set(ids) - current_people.keys():
        fail("候选人授权已变化", ErrorCode.FORBIDDEN)
    current = [current_people[i] for i in ids]
    if baseline != await source_signature(ctx, position, current):
        fail()
    official = await weights(ctx, position)
    result = [await pair(ctx, position, t, vectors.get(t.id)) for t in current]
    if explain_focus:
        from app.services.matching.explanations import explain

        await explain(ctx, job_id, result, baseline, ids)
    return rank(result, official), official, baseline
