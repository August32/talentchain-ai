"""Poll the durable approval outbox; a PG receipt prevents duplicate effects."""

import asyncio
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.exceptions import AppException, ErrorCode
from app.core.security import CurrentUser
from app.models.governance import ApprovalStep, ControlEvent, Task
from app.models.mysql_models import HITLApproval, Notification, User
from app.models.pgsql_models import GrowthEvent, TalentArchive
from app.models.records import utc_now
from app.models.talent_history import ExecutionReceipt
from app.services.access.engine import AccessService
from app.services.approval_service import dispatch, merge_archives, validate_effect
from app.services.context import Context
from app.services.review_service import nodes_valid
from app.services.tasks.ledger import digest
from app.services.workflow_service import resume


async def execute(mysql, pgsql, task_id, *, fault=None):
    async with mysql() as db, pgsql() as pg:
        task = await db.get(Task, task_id, with_for_update=True, populate_existing=True)
        if not task or task.task_type != "approval_apply" or task.status == "succeeded":
            return
        if task.status not in ("queued", "retrying", "failed"):
            return
        row = await db.get(HITLApproval, task.approval_id, with_for_update=True, populate_existing=True)
        if (
            not row
            or row.status != "approved"
            or row.draft_version != task.plan["draft_version"]
            or digest(row.draft_payload) != task.plan["input_hash"]
        ):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        user = await db.get(User, task.actor_id)
        identity = CurrentUser(
            user_id=user.id,
            username=user.username,
            display_name=user.display_name,
            role_code=user.role_code,
            dept_id=user.dept_id,
            data_scope=user.data_scope,
            auth_epoch=task.auth_epoch,
            jti="review-worker",
            exp=int(datetime.now(UTC).timestamp()) + 300,
        )
        ctx = Context(db, pg, identity)
        ctx.model_task_key = task.task_key
        ctx.request_id = task.plan.get("request_id")
        ctx.access = AccessService(db, pg, identity, task.plan["space"])
        await ctx.access.refresh()
        talent = await ctx.access.talent(row.target_talent_id)
        await ctx.access.authorize("approval", "approve", ctx.access.ref(talent))
        from app.models.governance import ApprovalTemplate

        template = await db.get(ApprovalTemplate, row.template_id)
        await nodes_valid(ctx, template.nodes["nodes"], talent, row.initiator_id)
        votes = (
            await db.scalars(
                select(ApprovalStep).where(
                    ApprovalStep.approval_id == row.id, ApprovalStep.draft_version == row.draft_version
                )
            )
        ).all()
        for no, node in enumerate(template.nodes["nodes"], 1):
            actual = {s.approver_id for s in votes if s.step_no == no and s.status == "approved"}
            if not actual or (node["mode"] == "all" and actual != set(node["approver_ids"])):
                raise AppException(ErrorCode.FORBIDDEN, "审批凭据不完整")
        receipt = await pg.scalar(
            select(ExecutionReceipt)
            .where(ExecutionReceipt.execution_key == task.task_key)
            .with_for_update()
        )
        if receipt and (
            receipt.input_hash != task.plan["input_hash"] or receipt.approved_version != row.draft_version
        ):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        if (
            receipt and row.approval_type == "archive_merge"
            and row.draft_payload.get("duplicate_talent_id")
        ):
            source = await pg.get(TalentArchive, row.draft_payload["duplicate_talent_id"])
            if source is None:
                raise AppException(ErrorCode.NOT_FOUND)
            # A committed receipt is not permission to acknowledge a now-hidden
            # merge source. Soft deletion preserves the original authorization ref.
            await ctx.access.authorize("approval", "read", ctx.access.ref(source))
        if not receipt:
            expected = (row.evidence_refs or {}).get("expected_version")
            if expected is not None and talent.row_version != expected:
                raise AppException(ErrorCode.VERSION_CONFLICT, "恢复对象已变化，请重新核对草稿")
            await validate_effect(ctx, row, row.draft_payload, False)
            from app.services.versions import capture

            await capture(pg, "archive", talent, task.actor_id, "审批生效前基线")
            await resume(row.thread_id, row.draft_payload, row.draft_payload)
            if row.approval_type == "archive_merge":
                await merge_archives(ctx, row, row.draft_payload)
            elif row.approval_type == "level_change":
                talent.talent_level = row.draft_payload["new_level"]
                pg.add(
                    GrowthEvent(
                        talent_id=talent.id,
                        event_type="level_upgraded",
                        event_title="审批通过后等级变更",
                        snapshot_json={"approval_id": row.id, "talent_level": talent.talent_level},
                    )
                )
            else:
                await dispatch(ctx, row, row.draft_payload)
                # Rebuild a stable notification after the cross-store commit.
                for item in list(db.new):
                    if isinstance(item, Notification):
                        db.expunge(item)
            await capture(pg, "archive", talent, task.actor_id, "审批生效", source="approval")
            pg.add(
                ExecutionReceipt(
                    execution_key=task.task_key,
                    task_id=task.id,
                    approved_version=row.draft_version,
                    input_hash=task.plan["input_hash"],
                    result_ref=f"approval:{row.id}",
                    effective_at=utc_now(),
                )
            )
            await pg.commit()
            if fault:
                await fault("after_pg_commit")
        task.status, task.stage, task.progress = "succeeded", "effective", 100
        task.attempts += 1
        event = await db.scalar(
            select(ControlEvent).where(ControlEvent.event_key == "deliver:" + task.task_key)
        )
        if event:
            event.status = "applied"
        if row.evidence_refs and row.evidence_refs.get("restore_task_id"):
            restore = await db.get(Task, row.evidence_refs["restore_task_id"], with_for_update=True)
            if restore:
                completed = True
                for approval_id in restore.plan["approval_ids"]:
                    other = await db.scalar(select(Task).where(Task.approval_id == approval_id))
                    completed &= bool(other and other.status == "succeeded")
                if completed:
                    restore.status, restore.stage, restore.progress = (
                        "succeeded",
                        "restored_as_new_version",
                        100,
                    )
        if talent.user_id:
            key = "effective:" + task.task_key
            if not await db.scalar(
                select(Notification.id).where(
                    Notification.event_key == key,
                    Notification.receiver_user_id == talent.user_id,
                    Notification.notify_type == "review_effective",
                )
            ):
                db.add(
                    Notification(
                        receiver_user_id=talent.user_id,
                        notify_type="review_effective",
                        event_key=key,
                        title="一项已批准变更已生效",
                        content="请查看本人任务或成长台账",
                        target_type="approval",
                        target_id=row.id,
                        link_path="/training"
                        if row.draft_payload.get("dispatch_kind") == "training_plan"
                        else "/assessments",
                    )
                )
        await db.commit()


async def tick(mysql, pgsql):
    async with mysql() as db:
        overdue = (
            await db.scalars(
                select(ApprovalStep)
                .where(ApprovalStep.status == "pending", ApprovalStep.expires_at <= utc_now())
                .with_for_update(skip_locked=True)
                .limit(100)
            )
        ).all()
        for step in overdue:
            key = f"review-reminder:{step.id}"
            if not await db.scalar(
                select(Notification.id).where(
                    Notification.event_key == key,
                    Notification.receiver_user_id == step.approver_id,
                    Notification.notify_type == "review_reminder",
                )
            ):
                db.add(
                    Notification(
                        receiver_user_id=step.approver_id,
                        notify_type="review_reminder",
                        event_key=key,
                        title="审批待办已到提醒时间",
                        content="超时不会自动批准，请核对当前节点",
                        target_type="approval",
                        target_id=step.approval_id,
                        link_path=f"/approvals?approval_id={step.approval_id}",
                    )
                )
        await db.commit()
        ids = list(
            await db.scalars(
                select(Task.id)
                .where(Task.task_type == "approval_apply", Task.status.in_(["queued", "retrying"]))
                .order_by(Task.id)
                .limit(16)
            )
        )
    for tid in ids:
        try:
            await execute(mysql, pgsql, tid)
        except Exception as exc:
            async with mysql() as db:
                task = await db.get(Task, tid, with_for_update=True)
                if task and task.status != "succeeded":
                    task.status, task.stage = "failed", "execution_failed"
                    task.error_code = str(
                        exc.code if isinstance(exc, AppException) else ErrorCode.INTERNAL_ERROR
                    )
                    await db.commit()


async def run():
    from app.core.readiness import migration_status
    from app.core.standard import check

    cfg = get_settings()
    await check(cfg)
    if not all(v["ready"] for v in (await migration_status(cfg)).values()):
        raise RuntimeError("migration required")
    engines = [create_async_engine(dsn, pool_pre_ping=True) for dsn in (cfg.mysql_dsn, cfg.pg_dsn)]
    factories = [async_sessionmaker(e, expire_on_commit=False) for e in engines]
    try:
        while True:
            await tick(*factories)
            await asyncio.sleep(2)
    finally:
        for engine in engines:
            await engine.dispose()


if __name__ == "__main__":
    asyncio.run(run())
