"""Collect only trusted minimal source projections; re-collect before release."""

from app.core.exceptions import AppException, ErrorCode
from app.services.tasks.ledger import digest


async def collect(ctx, code, body):
    await ctx.recheck_access()
    items = []
    if code == "talent_monthly":
        from app.services.analytics import compute

        if body.scope is None or body.talent_ids or body.policy_version_ids:
            raise AppException(ErrorCode.INVALID_PARAMS, "人才月报仅接受明确统计口径")
        if ctx.access is not None and not await ctx.access.any_authorized("analytics"):
            raise AppException(ErrorCode.FORBIDDEN)
        value = await compute(ctx, body.scope)
        if value.status != "ready":
            raise AppException(ErrorCode.VERSION_CONFLICT, "月报来源当前不可用或需澄清")
        data = value.model_dump(mode="json", exclude={"query_id", "data_as_of"})
        if ctx.access is not None:
            _, hidden = await ctx.access.analytics_projection("model")
            if set(value.columns) & set(hidden):
                raise AppException(ErrorCode.FORBIDDEN)
        items = [data]
    elif code == "department_training":
        from app.services.matching.engine import job as authorized_job
        from app.services.training.evidence import baseline
        from app.services.training.gaps import capability_gaps

        if not body.talent_ids or body.policy_version_ids:
            raise AppException(ErrorCode.INVALID_PARAMS, "培养草稿须指定授权人才")
        for talent_id in sorted(set(body.talent_ids)):
            talent = await ctx.talent(talent_id, resource="training")
            if body.scope and body.scope.department_id and talent.dept_id != body.scope.department_id:
                raise AppException(ErrorCode.FORBIDDEN)
            job = await authorized_job(ctx, talent.job_id)
            task, report = await baseline(ctx, talent_id, job.id)
            if ctx.access is not None:
                methods = await ctx.access.field_methods("assessment", "model", ctx.access.ref(talent))
                if methods.get("dimension_scores") != "reveal":
                    raise AppException(ErrorCode.FORBIDDEN)
            gaps, missing = capability_gaps(report.dimension_scores, job.standard_radar_json)
            items.append(
                {
                    "talent_id": talent.id,
                    "talent_version": talent.row_version,
                    "department_id": talent.dept_id,
                    "job_id": job.id,
                    "job_version": job.row_version,
                    "job_hash": digest(job.standard_radar_json),
                    "assessment_id": task.id,
                    "report_version": report.report_version,
                    "gaps": gaps,
                    "missing": missing,
                    "next_action": "提交独立HR核对培养草稿；未审批不得派发",
                }
            )
    elif code == "policy_impact":
        from app.services.kb_service import versioned_chunks

        if not body.policy_version_ids or body.talent_ids or body.scope:
            raise AppException(ErrorCode.INVALID_PARAMS, "制度影响须指定有效授权制度版本")
        chunks = await versioned_chunks(ctx)
        requested = set(body.policy_version_ids)
        visible = {c["source"].policy_version_id for c in chunks}
        if not requested <= visible:
            raise AppException(ErrorCode.FORBIDDEN, "制度版本失效或不可见")
        for chunk in chunks:
            source = chunk["source"]
            if source.policy_version_id in requested:
                items.append(
                    {
                        "policy_version_id": source.policy_version_id,
                        "evidence_id": source.evidence_id,
                        "clause": source.clause,
                        "snippet": chunk["chunk_text"][:400],
                        "next_action": "人工核对制度衔接与受影响范围；不得直接变更业务记录",
                    }
                )
        items = sorted(items, key=lambda i: i["evidence_id"])
    else:
        raise AppException(ErrorCode.INVALID_PARAMS)
    if len(str(items)) > 60000:
        raise AppException(ErrorCode.INVALID_PARAMS, "来源过多，请缩小流程范围")
    await ctx.recheck_access()
    return {"code": code, "items": items, "source_hash": digest([code, items])}
