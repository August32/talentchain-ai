"""Offline interview evaluation management; frozen model data is never executed."""

import hashlib
import subprocess
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.exceptions import AppException, ErrorCode
from app.models.evaluation import DatasetVersion, EvalCase, EvalResult, EvalRun
from app.models.governance import AuthEpoch, PromptVersion
from app.models.mysql_models import User
from app.schemas.evaluation_m9 import EvaluationCaseResult, EvaluationRunView, PromptVersionView
from app.services.evaluation import store
from app.workers.evaluation import execute

LIMITS = [
    "面试版离线程序检查，不等价AI模型效果评测；冻结660仅登记未执行；无外发/费用",
    "结果为当前每案例最新尝试，旧尝试追加保存；比较限同一数据集与分母",
]
PROMPTS = Path(__file__).resolve().parents[2] / "ai/prompts"


async def authorize(ctx, manage=False):
    await ctx.recheck_access()
    user = await ctx.mysql.get(User, ctx.user.user_id, populate_existing=True)
    stamp = await ctx.mysql.scalar(
        select(AuthEpoch)
        .where(AuthEpoch.user_id == ctx.user.user_id)
        .execution_options(populate_existing=True)
    )
    if (
        not user
        or user.deleted_at
        or not user.is_active
        or not stamp
        or stamp.blocked_by
        or stamp.epoch != ctx.user.auth_epoch
    ):
        raise AppException(ErrorCode.FORBIDDEN)
    if ctx.access is not None:
        await ctx.access.authorize("operations", "manage" if manage else "read")
    elif ctx.user.role_code != "admin":
        raise AppException(ErrorCode.FORBIDDEN)


def source_templates():
    return {p.stem: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(PROMPTS.glob("*.yaml"))}


def code_head():
    return subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=store.ROOT, text=True, timeout=3
    ).strip()


async def versions(ctx, body):
    if body.model_version != "offline-no-model" or body.index_version != "offline":
        raise AppException(ErrorCode.INVALID_PARAMS, "本入口仅无模型/无外部索引离线检查")
    head = code_head()
    if body.code_version not in ("working-tree", head):
        raise AppException(ErrorCode.INVALID_PARAMS, "代码版本由服务端实际HEAD记录")
    templates = source_templates()
    prompt = "repository:" + store.digest(templates)[:40]
    if body.prompt_version != "repository":
        try:
            prefix, number = body.prompt_version.split(":")
            row = await ctx.mysql.get(PromptVersion, int(number)) if prefix == "id" else None
        except (ValueError, TypeError):
            row = None
        if row is None or row.status != "evaluation_only":
            raise AppException(ErrorCode.INVALID_PARAMS, "评测偏好版本须为repository或id:<评测偏好ID>")
        prompt = f"prompt:{row.id}:" + row.template_hash[:40]
    return {
        "model_version": "offline-no-model",
        "prompt_version": prompt,
        "index_version": "offline",
        "code_version": head,
    }


async def datasets(ctx):
    await authorize(ctx)
    async with store.database() as db:
        rows = (await db.scalars(select(DatasetVersion).order_by(DatasetVersion.id))).all()
        result = {
            "items": [
                {
                    "version": r.dataset_key,
                    "kind": r.strata["kind"],
                    "case_count": r.strata["count"],
                    "frozen": True,
                    "manifest_hash": r.manifest_hash,
                    "status": "available_offline"
                    if r.strata["kind"] == "offline_non_model_baseline"
                    else "not_run",
                }
                for r in rows
            ]
        }
        await db.commit()
        return result


async def get_run(db, run_id):
    row = await db.get(EvalRun, run_id)
    if row is None:
        raise AppException(ErrorCode.NOT_FOUND)
    return row


async def view(db, run):
    dataset = await db.get(DatasetVersion, run.dataset_version_id)
    cases = (
        await db.scalars(
            select(EvalCase).where(EvalCase.dataset_version_id == dataset.id).order_by(EvalCase.sample_key)
        )
    ).all()
    results = (
        await db.scalars(
            select(EvalResult)
            .where(EvalResult.run_id == run.id)
            .order_by(EvalResult.attempt_no, EvalResult.id)
        )
    ).all()
    latest = {r.case_id: r for r in results}
    items = []
    for case in cases:
        row = latest.get(case.id)
        score = float(row.score) if row and row.score is not None else None
        status = "not_run" if score is None else "passed" if score == 1 else "failed"
        items.append(
            EvaluationCaseResult(
                case_id=case.sample_key,
                status=status,
                score=score,
                reason=row.failure_reason if row else "未执行",
                attempt_no=row.attempt_no if row else 1,
            )
        )
    passed = sum(i.status == "passed" for i in items)
    failed = sum(i.status == "failed" for i in items)
    total, executed = len(items), passed + failed
    assert total == executed + sum(i.status == "not_run" for i in items)
    registry = await root(db)
    replay_versions = sorted(
        {
            v["replay_code_version"]
            for v in registry.strata.get("requests", {}).values()
            if v.get("run_id") == run.id and v.get("replay_code_version")
        }
    )
    limitations = LIMITS + ["重放实际代码版本：" + value for value in replay_versions]
    return EvaluationRunView(
        id=run.id,
        dataset_version=dataset.dataset_key,
        kind=dataset.strata["kind"],
        model_version=run.model_version,
        prompt_version=run.prompt_version,
        index_version=run.index_version,
        code_version=run.code_version,
        status=run.status,
        total=total,
        executed=executed,
        passed=passed,
        failed=failed,
        untested=total - executed,
        cost="0",
        currency="CNY",
        external_calls=0,
        results=items,
        limitations=limitations,
    )


async def runs(ctx, run_id=None):
    await authorize(ctx)
    async with store.database() as db:
        if run_id is not None:
            result = await view(db, await get_run(db, run_id))
        else:
            rows = (await db.scalars(select(EvalRun).order_by(EvalRun.id.desc()).limit(50))).all()
            result = {"items": [await view(db, r) for r in rows]}
        await db.commit()
        return result


async def root(db):
    return await db.scalar(select(DatasetVersion).order_by(DatasetVersion.id).limit(1))


def request_token(ctx, endpoint, key):
    if not key or len(key) > 128:
        raise AppException(ErrorCode.INVALID_PARAMS, "须提供1至128字符的幂等键")
    return store.digest([ctx.user.user_id, endpoint, key])


async def register_request(db, record, token, fingerprint, value):
    metadata = dict(record.strata)
    requests = dict(metadata.get("requests", {}))
    requests[token] = {"hash": fingerprint, **value}
    record.strata = {**metadata, "requests": requests}


async def append_results(db, run, cases, rows, attempts):
    # Model freeze never reaches the program adapter.
    dataset = await db.get(DatasetVersion, run.dataset_version_id)
    actual = execute(rows) if dataset.strata["kind"] == "offline_non_model_baseline" else {}
    for case in cases:
        score, reason = actual.get(case.sample_key, (None, "冻结模型案例未执行；未授权模型评测"))
        db.add(
            EvalResult(
                run_id=run.id,
                case_id=case.id,
                attempt_no=attempts.get(case.id, 0) + 1,
                score=score,
                cost=0,
                currency="CNY",
                failure_reason=reason,
            )
        )
    await db.flush()


async def create(ctx, body, key):
    await authorize(ctx, True)
    trace = await versions(ctx, body)
    token = request_token(ctx, "create", key)
    fingerprint = store.digest(body.model_dump(mode="json"))
    async with store.database() as db:
        metadata = await root(db)
        old = metadata.strata["requests"].get(token)
        if old:
            if old["hash"] != fingerprint:
                raise AppException(ErrorCode.VERSION_CONFLICT)
            result = await view(db, await get_run(db, old["run_id"]))
        else:
            dataset = await db.scalar(
                select(DatasetVersion).where(DatasetVersion.dataset_key == body.dataset_version)
            )
            if not dataset:
                raise AppException(ErrorCode.INVALID_PARAMS, "未知冻结数据集版本")
            run = EvalRun(dataset_version_id=dataset.id, status="running", **trace)
            db.add(run)
            await db.flush()
            cases = (
                await db.scalars(select(EvalCase).where(EvalCase.dataset_version_id == dataset.id))
            ).all()
            rows = next(rows for key, _, _, rows in store.catalog() if key == dataset.dataset_key)
            await append_results(db, run, cases, rows, {})
            result = await view(db, run)
            run.status = (
                "not_run" if result.kind == "frozen_model" else "failed" if result.failed else "completed"
            )
            result.status = run.status
            await register_request(db, metadata, token, fingerprint, {"run_id": run.id})
        await authorize(ctx, True)
        await db.commit()
    ctx.audit("evaluation_create", "eval_run", result.id)
    await ctx.mysql.commit()
    return result


async def action(ctx, run_id, body, key):
    await authorize(ctx, True)
    token = request_token(ctx, f"action:{run_id}", key)
    fingerprint = store.digest(body.model_dump(mode="json"))
    async with store.database() as db:
        metadata = await root(db)
        run = await get_run(db, run_id)
        old = metadata.strata["requests"].get(token)
        if old and old["hash"] != fingerprint:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        result = await view(db, run)
        if body.action == "compare":
            if body.other_run_id is None:
                raise AppException(ErrorCode.INVALID_PARAMS, "须选择比较运行")
            other = await view(db, await get_run(db, body.other_run_id))
            if result.dataset_version != other.dataset_version or result.total != other.total:
                raise AppException(ErrorCode.VERSION_CONFLICT, "仅同数据集同分母运行可比较")
            before = {i.case_id: i for i in other.results}
            result.compared_to = other.id
            result.differences = [
                {
                    "case_id": i.case_id,
                    "before": before[i.case_id].status,
                    "after": i.status,
                    "score_delta": i.score - before[i.case_id].score
                    if i.score is not None and before[i.case_id].score is not None
                    else None,
                }
                for i in result.results
                if i.status != before[i.case_id].status or i.score != before[i.case_id].score
            ]
        elif not old and body.action == "replay":
            if run.status == "cancelled":
                raise AppException(ErrorCode.VERSION_CONFLICT, "已取消运行不可重放")
            # Failed program cases only; frozen 660 always remain not_run.
            selected = {i.case_id for i in result.results if i.status == "failed"}
            if result.kind == "offline_non_model_baseline" and selected:
                cases = (
                    await db.scalars(
                        select(EvalCase).where(
                            EvalCase.dataset_version_id == run.dataset_version_id,
                            EvalCase.sample_key.in_(selected),
                        )
                    )
                ).all()
                rows = [
                    r
                    for key, _, _, rows in store.catalog()
                    if key == result.dataset_version
                    for r in rows
                    if r["case_id"] in selected
                ]
                attempts = {
                    case.id: next(i.attempt_no for i in result.results if i.case_id == case.sample_key)
                    for case in cases
                }
                await append_results(db, run, cases, rows, attempts)
                result = await view(db, run)
                run.status = "failed" if result.failed else "completed"
                result.status = run.status
        elif not old and body.action == "cancel":
            if run.status not in ("running", "not_run"):
                raise AppException(ErrorCode.VERSION_CONFLICT, "短离线运行已完成，不改写其结果")
            run.status = result.status = "cancelled"
        if not old:
            await register_request(
                db,
                metadata,
                token,
                fingerprint,
                {"run_id": run.id, "replay_code_version": code_head() if body.action == "replay" else None},
            )
        await authorize(ctx, True)
        await db.commit()
    ctx.audit("evaluation_" + body.action, "eval_run", run_id)
    await ctx.mysql.commit()
    return result


async def prompts(ctx):
    await authorize(ctx)
    items = [
        PromptVersionView(
            id=2**52 + int(checksum[:12], 16),
            code=code,
            version_no=1,
            template_hash=checksum,
            preference="",
            status="repository_readonly",
        )
        for code, checksum in source_templates().items()
    ]
    rows = (
        await ctx.mysql.scalars(
            select(PromptVersion)
            .where(PromptVersion.status == "evaluation_only")
            .order_by(PromptVersion.id.desc())
        )
    ).all()
    items.extend(
        PromptVersionView(
            id=r.id,
            code=r.code,
            version_no=r.version_no,
            template_hash=r.template_hash,
            preference=r.preference_slot,
            status=r.status,
        )
        for r in rows
    )
    return {"items": items}


async def create_prompt(ctx, body):
    await authorize(ctx, True)
    templates = source_templates()
    if body.code not in templates:
        raise AppException(ErrorCode.INVALID_PARAMS, "须选择仓库已有模板code")
    await ctx.mysql.get(User, ctx.user.user_id, with_for_update=True)
    rows = (
        await ctx.mysql.scalars(
            select(PromptVersion).where(PromptVersion.code == body.code).with_for_update()
        )
    ).all()
    row = PromptVersion(
        code=body.code,
        version_no=max((r.version_no for r in rows), default=0) + 1,
        template_hash=templates[body.code],
        preference_slot=body.preference,
        status="evaluation_only",
    )
    ctx.mysql.add(row)
    try:
        await ctx.mysql.flush()
        await authorize(ctx, True)
        await ctx.mysql.commit()
    except IntegrityError:
        await ctx.mysql.rollback()
        raise AppException(ErrorCode.VERSION_CONFLICT) from None
    return PromptVersionView(
        id=row.id,
        code=row.code,
        version_no=row.version_no,
        template_hash=row.template_hash,
        preference=row.preference_slot,
        status=row.status,
    )
