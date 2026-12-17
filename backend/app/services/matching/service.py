"""Read-only comparisons and durable succession drafts with source revalidation."""

import copy

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import User
from app.models.talent_history import SuccessionCandidate, TalentMutationReceipt
from app.schemas.matching_m6 import MatchPair, SuccessionCandidateOut, SuccessionDraftOut
from app.services.matching import engine as e
from app.services.tasks.ledger import digest


async def forward(ctx, body):
    await e.authorize(ctx)
    await ctx.skill("skill_job_match", rate=True)
    job = await e.job(ctx, body.job_id)
    rows = await e.people(ctx, body.include_in_service, body.include_candidates)
    candidates, weights, _ = await e.freeze(ctx, job, rows)
    items = [
        MatchPair(
            job_id=job.id,
            job_name=job.job_name,
            job_version=job.row_version,
            position_version_id=job.current_version_id,
            weight_version_id=job.current_weight_id,
            weights=weights,
            candidate=c,
        ).model_dump(mode="json")
        for c in candidates[: body.top_k]
    ]
    await persist_matches(ctx, items)
    await ctx.recheck_access()
    return {"items": items, "scope_note": e.SCOPE}


async def reverse(ctx, body):
    await e.authorize(ctx)
    await ctx.skill("skill_job_match", rate=True)
    rows = await e.people(ctx)
    talent = next((r for r in rows if r.id == body.talent_id), None)
    if talent is None:
        e.fail("人才不可见", ErrorCode.FORBIDDEN)
    from app.models.mysql_models import Position

    jobs = (
        await ctx.mysql.scalars(select(Position).where(Position.deleted_at.is_(None)).order_by(Position.id))
    ).all()
    pairs = []
    job_ids = [j.id for j in jobs]
    for job_id in job_ids:
        try:
            job = await e.job(ctx, job_id)
        except AppException as error:
            if error.code in (ErrorCode.FORBIDDEN, ErrorCode.NOT_FOUND):
                continue
            raise
        talent = next((t for t in await e.people(ctx) if t.id == body.talent_id), None)
        if talent is None:
            e.fail("人才范围已变化", ErrorCode.FORBIDDEN)
        if not await e.allowed(ctx, "position_matching", e.ObjectRef(dept_id=job.dept_id)):
            continue
        candidates, weights, _ = await e.freeze(ctx, job, [talent], reverse=True)
        pairs.append(
            MatchPair(
                job_id=job.id,
                job_name=job.job_name,
                job_version=job.row_version,
                position_version_id=job.current_version_id,
                weight_version_id=job.current_weight_id,
                weights=weights,
                candidate=candidates[0],
            ).model_dump(mode="json")
        )
    pairs.sort(
        key=lambda p: (
            p["candidate"]["official_score"] is None,
            -(p["candidate"]["official_score"] or 0),
            p["job_id"],
        )
    )
    for rank, pair in enumerate([p for p in pairs if p["candidate"]["official_score"] is not None], 1):
        pair["candidate"]["official_rank"] = rank
    await persist_matches(ctx, pairs[: body.top_k])
    await ctx.recheck_access()
    return {"items": pairs[: body.top_k], "scope_note": e.SCOPE}


async def compare(ctx, body):
    await e.authorize(ctx)
    await ctx.skill("skill_job_match", rate=True)
    job = await e.job(ctx, body.job_id)
    candidates, weights, checksum = await e.freeze(
        ctx, job, await e.people(ctx, body.include_in_service, body.include_candidates)
    )
    # Select the same frozen cohort before applying the second weights.
    frozen = copy.deepcopy(candidates[: body.top_k])
    for c in frozen:
        c["official_rank"] = c["simulated_rank"] = None
    e.rank(frozen, weights, body.weights.model_dump())
    await ctx.recheck_access()
    return {
        "job_id": job.id,
        "job_version": job.row_version,
        "position_version_id": job.current_version_id,
        "snapshot_hash": checksum,
        "official_weight_version_id": job.current_weight_id,
        "official_weights": weights,
        "simulated_weights": body.weights.model_dump(),
        "candidates": frozen,
        "scope_note": e.SCOPE,
        "simulated": True,
    }


async def succession(ctx, job_id, top_k=3, *, rate=True, record=True, explain_focus=True):
    await e.authorize(ctx)
    await ctx.skill("skill_job_match", rate=rate, record=record)
    job = await e.job(ctx, job_id)
    all_visible = await e.people(ctx)
    internals = [t for t in all_visible if t.person_status == "in_service"]
    candidates, weights, checksum = await e.freeze(
        ctx, job, internals, explain_focus=explain_focus
    )
    all_visible = await e.people(ctx)
    incumbents = [t for t in all_visible if t.job_id == job.id]
    actual = sum(t.person_status == "in_service" for t in incumbents)
    scored_by_id = {c["talent_id"]: c for c in candidates}
    qualified = sum(
        scored_by_id[t.id]["hard_filter_status"] == "passed"
        and scored_by_id[t.id]["official_score"] is not None
        for t in incumbents
        if t.person_status == "in_service"
    )
    pending = sum(
        scored_by_id[t.id]["hard_filter_status"] == "pending_verification"
        or (
            scored_by_id[t.id]["hard_filter_status"] == "passed"
            and scored_by_id[t.id]["official_score"] is None
        )
        for t in incumbents
        if t.person_status == "in_service"
    )
    items = []
    for candidate in candidates:
        if candidate["hard_filter_status"] == "failed":
            continue
        # Preparation duration needs a separately approved measurable plan; never invent months.
        score = candidate["official_score"]
        tier = "pending_verification" if score is None else "ready" if score >= 80 else "developing"
        facts = [p for f in candidate["factors"] for p in f["evidence"]]
        gaps = []
        from app.models.pgsql_models import AssessmentTask

        source_ids = {
            p["source_id"]
            for f in candidate["factors"]
            if f["key"] == "assessment_fit"
            for p in f["evidence"]
        }
        assessment = await ctx.pg.get(AssessmentTask, next(iter(source_ids))) if source_ids else None
        for dimension, target in (job.standard_radar_json or {}).items():
            current = (assessment.dimension_scores or {}).get(dimension) if assessment else None
            current_text = current if current is not None else "待核实"
            difference = max(0, target - current) if current is not None else "待核实"
            gaps.append(f"{dimension}：当前{current_text}，岗位目标{target}，差值{difference}")
        items.append(
            SuccessionCandidateOut(
                candidate=candidate,
                tier=tier,
                expected_months=None,
                preparation_basis="暂无获准培养计划或同口径准备周期证据，需人工核实",
                gaps=gaps,
                evidence=facts,
                uncertainty=[*candidate["uncertainty"], "仅继任初筛，尚未经人工任用评审"],
            ).model_dump(mode="json")
        )
    await ctx.recheck_access()
    return {
        "job_id": job.id,
        "job_version": job.row_version,
        "snapshot_hash": digest(
            {
                "matches": checksum,
                "headcount": job.target_headcount,
                "incumbents": [
                    {"id": t.id, "version": t.row_version, "status": t.person_status} for t in incumbents
                ],
            }
        ),
        "target": job.target_headcount,
        "in_service": actual,
        "candidate_pool": sum(t.person_status == "candidate_pool" for t in incumbents),
        "vacant": max(0, job.target_headcount - actual),
        "overstaffed": max(0, actual - job.target_headcount),
        "qualified_count": qualified,
        "qualification_pending_count": pending,
        "candidates": items[:top_k],
        "scope_note": e.SCOPE,
        "draft_only": True,
    }


def verify_draft_projection(saved, current):
    """Stored prose may only be returned while every supporting value is visible."""
    previous, now = saved["candidate"], current["candidate"]
    keys = (
        "talent_id",
        "talent_name",
        "person_status",
        "hard_filter_status",
        "hard_conditions",
        "factors",
        "official_score",
        "official_rank",
    )
    if any(previous.get(key) != now.get(key) for key in keys):
        e.fail("草稿字段权限或可见证据已变化，请重新生成", ErrorCode.FORBIDDEN)
    if any(saved.get(key) != current.get(key) for key in ("gaps", "evidence", "expected_months", "tier")):
        e.fail("草稿依据当前不可复用", ErrorCode.FORBIDDEN)


async def save_draft(ctx, job_id, body, version, key):
    await e.authorize(ctx, True)
    job = await e.job(ctx, job_id, True)
    await ctx.mysql.get(User, ctx.user.user_id, with_for_update=True)
    intent = Intent(
        ctx.access.space if ctx.access else "legacy",
        ctx.user.user_id,
        "POST",
        f"/positions/{job_id}/succession-drafts",
        key or "",
    )
    token, stamp = intent.fingerprint({"body": body.model_dump(), "if_match": version})
    old = await ctx.pg.scalar(
        select(TalentMutationReceipt).where(TalentMutationReceipt.intent_hash == token).with_for_update()
    )
    if old:
        if old.request_digest != stamp:
            e.fail()
        return await get_draft(ctx, job_id, old.result_id)
    check_version(version, job.row_version)
    plan = await succession(ctx, job_id, top_k=10**9)
    job = await e.job(ctx, job_id, True)
    check_version(version, job.row_version)
    if plan["snapshot_hash"] != body.snapshot_hash:
        e.fail("继任依据已变化，请刷新并重新确认草稿")
    selected = next((c for c in plan["candidates"] if c["candidate"]["talent_id"] == body.talent_id), None)
    if selected is None:
        e.fail("候选人已不可见或硬条件未通过", ErrorCode.FORBIDDEN)
    # Cross a fresh transaction boundary before freezing any returned draft projection.
    await ctx.pg.rollback()
    await ctx.mysql.rollback()
    fresh = await succession(ctx, job_id, top_k=10**9, rate=False)
    if fresh["snapshot_hash"] != body.snapshot_hash:
        e.fail("保存前来源已变化，请刷新")
    current = next((c for c in fresh["candidates"] if c["candidate"]["talent_id"] == body.talent_id), None)
    if current is None:
        e.fail("保存前人才范围已变化", ErrorCode.FORBIDDEN)
    verify_draft_projection(selected, current)
    selected = current
    job = await e.job(ctx, job_id, True)
    check_version(version, job.row_version)
    await ctx.mysql.get(User, ctx.user.user_id, with_for_update=True)
    record = SuccessionCandidate(
        run_key=token,
        job_id=job_id,
        talent_id=body.talent_id,
        tier=selected["tier"],
        expected_months=selected["expected_months"],
        total_score=selected["candidate"]["official_score"],
        evidence={},
    )
    ctx.pg.add(record)
    try:
        await ctx.pg.flush()
        response = SuccessionDraftOut(
            id=record.id,
            job_id=job_id,
            talent_id=body.talent_id,
            job_version=job.row_version,
            candidate=selected,
            reason=body.reason,
            created_at=record.created_at,
        ).model_dump(mode="json")
        record.evidence = {
            "draft": response,
            "owner_id": ctx.user.user_id,
            "space": ctx.access.space if ctx.access else "legacy",
            "request_digest": stamp,
            "payload": body.model_dump(),
            "snapshot_hash": body.snapshot_hash,
            "job_version": job.row_version,
            "source_versions": selected["evidence"],
        }
        ctx.pg.add(
            TalentMutationReceipt(
                intent_hash=token, request_digest=stamp, result_id=record.id, result_version=job.row_version
            )
        )
        await ctx.save()
    except IntegrityError as error:
        await ctx.pg.rollback()
        e.fail(type(error).__name__)
    return response


async def get_draft(ctx, job_id, draft_id, *, record=True):
    await e.authorize(ctx)
    await e.job(ctx, job_id)
    row = await ctx.pg.get(SuccessionCandidate, draft_id, populate_existing=True)
    if (
        not row
        or row.job_id != job_id
        or row.evidence.get("owner_id") != ctx.user.user_id
        or row.evidence.get("space") != (ctx.access.space if ctx.access else "legacy")
    ):
        e.fail("草稿不存在或当前不可见", ErrorCode.NOT_FOUND)
    stored = copy.deepcopy(row.evidence)
    talent_id = row.talent_id
    plan = await succession(ctx, job_id, top_k=10**9, rate=False, record=record)
    if stored.get("snapshot_hash") != plan["snapshot_hash"]:
        e.fail("草稿来源已过时，请重新生成")
    current = next((c for c in plan["candidates"] if c["candidate"]["talent_id"] == talent_id), None)
    if current is None:
        e.fail("候选人当前不可见", ErrorCode.FORBIDDEN)
    verify_draft_projection(stored["draft"]["candidate"], current)
    await ctx.recheck_access()
    return SuccessionDraftOut.model_validate(stored["draft"]).model_dump(mode="json")


async def weight_suggestion(ctx, job_id):
    await e.authorize(ctx)
    await ctx.skill("skill_job_match", rate=True)
    job = await e.job(ctx, job_id)
    weights = await e.weights(ctx, job)
    from pydantic import BaseModel

    class Choice(BaseModel):
        retain_current: bool

    frozen_version, frozen_weights = job.row_version, copy.deepcopy(weights)
    result = await ctx.gateway("skill_job_match", "job_matcher").structured(
        "matching_m6_weights",
        {"job_id": job.id, "weights": weights},
        Choice,
        mock_data={"retain_current": True},
    )
    if not result.retain_current:
        e.fail("模型建议未通过受限选项核验", ErrorCode.DEPENDENCY_UNAVAILABLE)
    await ctx.pg.rollback()
    await ctx.mysql.rollback()
    await e.authorize(ctx)
    job = await e.job(ctx, job_id)
    if job.row_version != frozen_version or await e.weights(ctx, job) != frozen_weights:
        e.fail()
    await ctx.recheck_access()
    return {
        "job_id": job.id,
        "job_version": job.row_version,
        "weights": weights,
        "reason": "缺少独立评测支持替换权重，建议先保留当前版本并用同批证据试算。",
        "evidence": [e.proof("weights", job.current_weight_id or "default", None, "weights")],
        "draft_only": True,
    }


async def persist_matches(ctx, pairs):
    import uuid

    from app.models.pgsql_models import JobMatchResult

    run_key = "match_" + uuid.uuid4().hex
    saved = {}
    for pair in pairs:
        candidate = pair["candidate"]
        factors = {f["key"]: f["score"] for f in candidate["factors"]}
        if candidate["official_score"] is None or any(v is None for v in factors.values()):
            continue
        row = JobMatchResult(
            run_key=run_key,
            job_id=pair["job_id"],
            job_name=pair["job_name"],
            talent_id=candidate["talent_id"],
            position_version_id=pair["position_version_id"],
            profile_version_id=candidate["profile_version_id"],
            weight_version_id=pair["weight_version_id"],
            vector_score=factors["vector_score"],
            total_score=candidate["official_score"],
            dimension_scores=factors,
            hard_conditions=candidate["hard_conditions"],
            evidence={"factors": candidate["factors"], "talent_version": candidate["talent_version"]},
            explanation_json={
                "advantages": candidate["advantages"],
                "shortcomings": candidate["shortcomings"],
                "recommendation": "待人工复核",
                "explanation": "程序按固定分项与版本权重复算",
            },
        )

        ctx.pg.add(row)
        await ctx.pg.flush()
        saved[(pair["job_id"], candidate["talent_id"])] = row.id
    await ctx.save()
    ctx.match_result_ids = saved
