"""Version-bound sequential/countersign decisions and atomic execution outbox."""

from datetime import timedelta

from sqlalchemy import select

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.core.security import CurrentUser
from app.models.governance import AccessMutationReceipt, ApprovalStep, ApprovalTemplate, ControlEvent, Task
from app.models.mysql_models import HITLApproval, Notification, User
from app.models.records import utc_now
from app.schemas.reviews import TemplateNode
from app.schemas.standard import ReviewDetails, ReviewStep
from app.services.access.engine import AccessService
from app.services.approval_service import validate_payload
from app.services.tasks.ledger import digest


def fail(message="审批版本或节点已变化，请刷新后重试", code=ErrorCode.VERSION_CONFLICT):
    raise AppException(code, message)


async def actor_access(ctx, user_id):
    user = await ctx.mysql.get(User, user_id)
    from app.models.governance import AuthEpoch

    epoch = await ctx.mysql.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == user_id))
    if not user or user.deleted_at or not user.is_active or not epoch:
        fail("审批人未初始化或已停用", ErrorCode.INVALID_PARAMS)
    identity = CurrentUser(
        user_id=user.id,
        username=user.username,
        display_name=user.display_name,
        role_code=user.role_code,
        dept_id=user.dept_id,
        data_scope=user.data_scope,
        auth_epoch=epoch,
        jti="review-validation",
        exp=0,
    )
    access = AccessService(ctx.mysql, ctx.pg, identity, ctx.access.space)
    await access.refresh()
    return access


async def nodes_valid(ctx, nodes, talent=None, initiator=None):
    hr_node = False
    for raw in nodes:
        node = TemplateNode.model_validate(raw)
        all_hr = True
        for uid in node.approver_ids:
            if uid == initiator:
                fail("经办人不能审批自己的草稿", ErrorCode.FORBIDDEN)
            access = await actor_access(ctx, uid)
            all_hr &= access.has_identity("hr")
            if talent is not None:
                await access.authorize("approval", "read", access.ref(talent))
                await access.authorize("approval", "approve", access.ref(talent))
        hr_node |= all_hr
    if not hr_node:
        fail("三类敏感事项必须保留独立 HR 确认节点", ErrorCode.INVALID_PARAMS)


async def templates(ctx):
    await ctx.access.authorize("access_governance", "read")
    rows = (await ctx.mysql.scalars(select(ApprovalTemplate).order_by(ApprovalTemplate.id.desc()))).all()
    return [
        {"id": r.id, "code": r.code, "version_no": r.version_no, "nodes": r.nodes["nodes"]} for r in rows
    ]


async def create_template(ctx, body, key, path):
    await ctx.access.refresh(write=True)
    await ctx.access.authorize("access_governance", "manage")
    intent = Intent(ctx.access.space, ctx.user.user_id, "POST", path, key or "")
    token, stamp = intent.fingerprint(body.model_dump(mode="json"))
    old = await ctx.mysql.scalar(
        select(AccessMutationReceipt).where(AccessMutationReceipt.intent_hash == token).with_for_update()
    )
    if old:
        if old.request_digest != stamp:
            fail()
        return await ctx.mysql.get(ApprovalTemplate, old.result_id)
    nodes = [n.model_dump() for n in body.nodes]
    await nodes_valid(ctx, nodes)
    previous = await ctx.mysql.scalar(
        select(ApprovalTemplate)
        .where(ApprovalTemplate.code == body.code)
        .order_by(ApprovalTemplate.version_no.desc())
        .with_for_update()
    )
    row = ApprovalTemplate(
        code=body.code, version_no=previous.version_no + 1 if previous else 1, nodes={"nodes": nodes}
    )
    ctx.mysql.add(row)
    await ctx.mysql.flush()
    ctx.mysql.add(
        AccessMutationReceipt(
            intent_hash=token,
            request_digest=stamp,
            space_key=ctx.access.space,
            actor_id=ctx.user.user_id,
            method="POST",
            canonical_path=path,
            result_type="approval_template",
            result_id=row.id,
            result_version=row.version_no,
        )
    )
    await ctx.mysql.commit()
    return row


async def install(ctx, row):
    template = await ctx.mysql.scalar(
        select(ApprovalTemplate)
        .where(ApprovalTemplate.code == row.approval_type)
        .order_by(ApprovalTemplate.version_no.desc())
    )
    if template is None:
        # Existing single-step requests stay in the compatibility view until a
        # real template is maintained; never invent an approver or skip HR.
        return
    talent = await ctx.access.talent(row.target_talent_id)
    await nodes_valid(ctx, template.nodes["nodes"], talent, row.initiator_id)
    row.template_id = template.id
    await reset_steps(ctx, row, template)


async def reset_steps(ctx, row, template):
    for n, node in enumerate(template.nodes["nodes"], 1):
        for uid in node["approver_ids"]:
            ctx.mysql.add(
                ApprovalStep(
                    approval_id=row.id,
                    draft_version=row.draft_version,
                    step_no=n,
                    approver_id=uid,
                    status="pending" if n == 1 else "waiting",
                    expires_at=utc_now() + timedelta(days=3),
                )
            )
    await ctx.mysql.flush()
    await notify_pending(ctx, row)


async def notify_pending(ctx, row):
    pending = (
        await ctx.mysql.scalars(
            select(ApprovalStep).where(
                ApprovalStep.approval_id == row.id,
                ApprovalStep.draft_version == row.draft_version,
                ApprovalStep.status == "pending",
            )
        )
    ).all()
    for step in pending:
        key = f"review:{row.id}:{row.draft_version}:{step.step_no}"
        exists = await ctx.mysql.scalar(
            select(Notification.id).where(
                Notification.receiver_user_id == step.approver_id,
                Notification.event_key == key,
                Notification.notify_type == "review_pending",
            )
        )
        if not exists:
            ctx.mysql.add(
                Notification(
                    receiver_user_id=step.approver_id,
                    notify_type="review_pending",
                    event_key=key,
                    title="有一项业务变更待核对",
                    content="请进入审批详情核对当前版本与证据",
                    target_type="approval",
                    target_id=row.id,
                    link_path=f"/approvals?approval_id={row.id}",
                )
            )


async def load(ctx, approval_id, lock=False):
    row = await ctx.mysql.get(HITLApproval, approval_id, with_for_update=lock, populate_existing=True)
    if row is None:
        fail("审批不存在", ErrorCode.NOT_FOUND)
    talent = await ctx.access.talent(row.target_talent_id)
    await ctx.access.authorize("approval", "read", ctx.access.ref(talent))
    return row, talent


async def steps(ctx, row):
    return (
        await ctx.mysql.scalars(
            select(ApprovalStep)
            .where(ApprovalStep.approval_id == row.id, ApprovalStep.draft_version == row.draft_version)
            .order_by(ApprovalStep.step_no, ApprovalStep.id)
        )
    ).all()


async def view(ctx, row):
    from app.api.v1.approvals import protected_view

    current = await steps(ctx, row)
    actions = []
    if row.status in ("pending", "returned") and row.initiator_id == ctx.user.user_id:
        actions = ["withdraw"]
        if row.status == "returned":
            actions.append("approve")  # Only a changed draft can resubmit.
    elif row.status == "pending" and row.initiator_id != ctx.user.user_id:
        if any(s.approver_id == ctx.user.user_id and s.status == "pending" for s in current):
            talent = await ctx.access.talent(row.target_talent_id)
            effect, _ = await ctx.access.effects("approval", "approve", ctx.access.ref(talent))
            if effect == {"allow"}:
                actions = ["approve", "reject", "return"]
    safe = await protected_view(
        ctx,
        {
            "target_talent_id": row.target_talent_id,
            "approval_type": row.approval_type,
            "draft_payload": row.draft_payload,
        },
    )
    draft = safe["draft_payload"]
    editable = {}
    choices = []
    if "approve" in actions and row.status in ("pending", "returned"):
        if row.approval_type == "level_change":
            editable = {"new_level": draft.get("new_level")}
        elif row.approval_type == "archive_merge":
            allowed = {
                "full_name",
                "phone",
                "email",
                "birth_year",
                "highest_education",
                "work_years",
                "person_status",
            }
            editable = {k: v for k, v in draft.get("after", {}).items() if k in allowed and v is not None}
            source_methods = await ctx.access.field_methods(
                "talent_archive",
                "approval",
                ctx.access.ref(await ctx.access.talent(row.target_talent_id)),
                authority_resource="approval",
            )
            editable = {
                k: v
                for k, v in editable.items()
                if k not in {"phone", "email", "birth_year"} or source_methods.get(k) == "reveal"
            }
        elif row.draft_payload.get("dispatch_kind") == "training_plan":
            from app.models.mysql_models import TrainingCourse

            courses = (
                await ctx.mysql.scalars(select(TrainingCourse).where(TrainingCourse.deleted_at.is_(None)))
            ).all()
            choices = [{"id": c.id, "title": c.course_title} for c in courses]
            editable = {
                "recommended_course_ids": [
                    cid
                    for cid in row.draft_payload.get("recommended_course_ids", [])
                    if cid in {c.id for c in courses}
                ]
            }
    task = await ctx.mysql.scalar(select(Task).where(Task.approval_id == row.id).order_by(Task.id.desc()))
    if (
        row.status == "approved"
        and task
        and task.status == "failed"
        and row.reviewer_id == ctx.user.user_id
    ):
        effect, _ = await ctx.access.effects(
            "approval", "approve", ctx.access.ref(await ctx.access.talent(row.target_talent_id))
        )
        if effect == {"allow"}:
            actions = ["approve"]
    return ReviewDetails(
        id=row.id,
        approval_type=row.approval_type,
        status=row.status,
        row_version=row.row_version,
        draft_version=row.draft_version,
        before_snapshot=draft.get("before"),
        after_snapshot=draft.get("after", draft),
        steps=[ReviewStep(step_no=s.step_no, status=s.status, approver_id=s.approver_id) for s in current],
        actions=actions,
        task_id=task.id if task else None,
        execution_status=task.status if task else None,
        edit_fields=editable,
        course_choices=choices,
    ).model_dump(mode="json")


async def decide(ctx, approval_id, body, version, key, path):
    row, talent = await load(ctx, approval_id, True)
    if not row.template_id:
        fail("请先为该草稿配置审批模板", ErrorCode.WORKFLOW_REQUIRED)
    intent = Intent(ctx.access.space, ctx.user.user_id, "POST", path, key or "")
    token, stamp = intent.fingerprint({"body": body.model_dump(mode="json"), "if_match": version})
    old = await ctx.mysql.scalar(
        select(AccessMutationReceipt).where(AccessMutationReceipt.intent_hash == token).with_for_update()
    )
    if old:
        if old.request_digest != stamp:
            fail()
        return await view(ctx, row)
    check_version(version, row.row_version)
    if row.status == "approved" and body.action == "approve" and body.modified_payload is None:
        task = await ctx.mysql.scalar(select(Task).where(Task.approval_id == row.id).with_for_update())
        if not task or task.status != "failed" or row.reviewer_id != ctx.user.user_id:
            fail()
        await ctx.access.authorize("approval", "approve", ctx.access.ref(talent))
        task.auth_epoch, task.status, task.error_code = ctx.user.auth_epoch, "retrying", None
        row.reviewed_at = utc_now()
        await ctx.mysql.flush()
        ctx.mysql.add(
            AccessMutationReceipt(
                intent_hash=token,
                request_digest=stamp,
                space_key=ctx.access.space,
                actor_id=ctx.user.user_id,
                method="POST",
                canonical_path=path,
                result_type="review",
                result_id=row.id,
                result_version=row.row_version,
            )
        )
        await ctx.mysql.commit()
        return await view(ctx, row)
    if row.status not in ("pending", "returned"):
        fail()
    current = await steps(ctx, row)
    mine = next((s for s in current if s.status == "pending" and s.approver_id == ctx.user.user_id), None)
    initiator = row.initiator_id == ctx.user.user_id
    if body.action == "withdraw":
        if not initiator:
            fail("仅经办人可撤回", ErrorCode.FORBIDDEN)
        row.status = "withdrawn"
    else:
        if not (row.status == "returned" and initiator and body.modified_payload):
            if initiator or mine is None:
                fail("当前节点不由你审批", ErrorCode.FORBIDDEN)
            await ctx.access.authorize("approval", "approve", ctx.access.ref(talent))
        template = await ctx.mysql.get(ApprovalTemplate, row.template_id)
        # Recheck current HR identity and permission at every decision.
        await nodes_valid(ctx, template.nodes["nodes"], talent, row.initiator_id)
        if body.modified_payload and isinstance(body.modified_payload.get("after"), dict):
            updates = body.modified_payload["after"]
            original = row.draft_payload.get("after", {})
            if any(
                field in updates and updates[field] != original.get(field)
                for field in ("dept_id", "dept_name", "job_id", "job_name", "person_status")
            ):
                fail("微调不能改变业务归属或扩大范围，请重新建立受控草稿", ErrorCode.FORBIDDEN)
        modified = (
            validate_payload(row, body.modified_payload)
            if body.modified_payload is not None
            else row.draft_payload
        )
        if modified != row.draft_payload:
            for step in current:
                step.status = "superseded"
            row.draft_payload = modified
            row.draft_version += 1
            row.status = "pending"
            await reset_steps(ctx, row, template)
        elif body.action in ("reject", "return"):
            row.status = "rejected" if body.action == "reject" else "returned"
            mine.status, mine.decision, mine.comment, mine.decided_at = (
                body.action,
                body.action,
                body.review_comment,
                utc_now(),
            )
        else:
            if mine is None or row.status != "pending":
                fail()
            mine.status, mine.decision, mine.comment, mine.decided_at = (
                "approved",
                "approve",
                body.review_comment,
                utc_now(),
            )
            same = [s for s in current if s.step_no == mine.step_no]
            mode = template.nodes["nodes"][mine.step_no - 1]["mode"]
            if mode == "any" or all(s.status == "approved" for s in same):
                for step in same:
                    if step.status == "pending":
                        step.status = "skipped"
                following = [s for s in current if s.step_no == mine.step_no + 1]
                if following:
                    for step in following:
                        step.status = "pending"
                    await ctx.mysql.flush()
                    await notify_pending(ctx, row)
                else:
                    await final_approval(ctx, row)
    if row.status in ("withdrawn", "returned", "rejected"):
        for step in current:
            if step.status in ("waiting", "pending"):
                step.status = "cancelled"
    row.review_comment, row.reviewer_id, row.reviewed_at = body.review_comment, ctx.user.user_id, utc_now()
    await ctx.mysql.flush()
    ctx.mysql.add(
        AccessMutationReceipt(
            intent_hash=token,
            request_digest=stamp,
            space_key=ctx.access.space,
            actor_id=ctx.user.user_id,
            method="POST",
            canonical_path=path,
            result_type="review",
            result_id=row.id,
            result_version=row.row_version,
        )
    )
    ctx.audit("review_" + body.action, "approval", row.id, {})
    await ctx.mysql.commit()
    return await view(ctx, row)


async def final_approval(ctx, row):
    row.status = "approved"
    execution_key = "review:" + digest([ctx.access.space, row.id, row.draft_version])
    task = Task(
        task_key=execution_key,
        task_type="approval_apply",
        actor_id=ctx.user.user_id,
        approval_id=row.id,
        auth_epoch=ctx.user.auth_epoch,
        stage="awaiting_execution",
        status="queued",
        progress=0,
        attempts=0,
        lease_no=0,
        plan={
            "space": ctx.access.space,
            "request_id": ctx.request_id,
            "draft_version": row.draft_version,
            "input_hash": digest(row.draft_payload),
            "payload": row.draft_payload,
        },
    )
    ctx.mysql.add(task)
    await ctx.mysql.flush()
    ctx.mysql.add(
        ControlEvent(
            event_key="deliver:" + execution_key,
            action="approval_apply",
            object_type="task",
            object_id=task.id,
            source_version=row.draft_version,
            payload_ref=execution_key,
            status="pending",
        )
    )


async def inbox(ctx):
    notifications = (
        await ctx.mysql.scalars(
            select(Notification)
            .where(Notification.receiver_user_id == ctx.user.user_id)
            .order_by(Notification.id.desc())
            .limit(100)
        )
    ).all()
    result = []
    for n in notifications:
        link = n.link_path
        if n.target_type == "approval" and n.target_id:
            try:
                await load(ctx, n.target_id)
            except AppException:
                link = None
        result.append(
            {
                "id": n.id,
                "notify_type": n.notify_type,
                "title": "审批待办" if n.target_type == "approval" else n.title,
                "content": "请核对当前可见详情" if n.target_type == "approval" else n.content,
                "is_read": bool(n.is_read),
                "link_path": link,
                "target_type": n.target_type,
                "target_id": n.target_id if link else None,
            }
        )
    return {"items": result}
