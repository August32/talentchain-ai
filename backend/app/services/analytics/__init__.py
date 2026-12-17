"""Program-owned statistics. Scope describes intent and never grants access."""

import hashlib
import json
from collections import Counter
from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import ChatMessage, TalentArchive
from app.schemas.analytics_m8 import AnalyticsResult, AnalyticsScope
from app.services.chat_service import owned_session


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def result(scope, status, **values):
    return AnalyticsResult(
        query_id=uuid4().hex, scope=scope, data_as_of=datetime.now(UTC), status=status, **values
    )


def summary(value):
    if value.clarification:
        return value.clarification
    if value.status != "ready":
        return "；".join(value.limitations)
    total = "暂无可比统计值" if value.total is None else f"{value.total:g}"
    denominator = "未知" if value.denominator_value is None else f"{value.denominator_value:g}"
    label = {
        "structure": "人才结构",
        "ladder": "人才梯队",
        "nine_grid": "九宫格人数",
        "gap": "岗位缺口",
        "succession": "继任草稿人数",
        "training_effect": "可比维度平均提升",
    }[value.scope.metric]
    return f"{label}统计值：{total}；分母：{denominator}。" + "；".join(value.limitations)


async def resolve_scope(ctx, body):
    previous = None
    if body.previous_message_id:
        if not body.session_id:
            raise AppException(ErrorCode.INVALID_PARAMS, "追问必须指定原会话")
        await owned_session(ctx, body.session_id, "ask_data")
        previous = await ctx.pg.get(ChatMessage, body.previous_message_id)
        if (
            not previous
            or previous.session_id != body.session_id
            or previous.sender_role != "assistant"
            or previous.generation_status != "completed"
        ):
            raise AppException(ErrorCode.INVALID_PARAMS, "追问来源无效")
        await validate_message(ctx, previous)
        payload = previous.chart_payload or {}
        prior = payload.get("analytics_result", {}).get("scope")
        if not prior:
            raise AppException(ErrorCode.INVALID_PARAMS, "历史缺少统计口径，请明确指标与范围")
    else:
        prior = None
    if body.scope:
        supplied = body.scope.model_dump(exclude_unset=True)
        return AnalyticsScope.model_validate({**(prior or {}), **supplied})
    if prior:
        text = body.question.strip()
        changes = {}
        for word, dimension in (
            ("学历", "education"),
            ("部门", "department"),
            ("职级", "level"),
            ("月份", "month"),
        ):
            if word in text:
                if "dimension" in changes:
                    ctx.analytics_clarification = "请明确选择一个分组维度"
                    return AnalyticsScope.model_validate(prior)
                changes["dimension"] = dimension
        if "去年同期" in text:
            if not prior.get("start_date") or not prior.get("end_date"):
                ctx.analytics_clarification = "原查询没有时间区间，请明确去年同期的起止日期"
            else:
                from datetime import date

                for name in ("start_date", "end_date"):
                    old = date.fromisoformat(prior[name])
                    try:
                        changes[name] = old.replace(year=old.year - 1)
                    except ValueError:
                        ctx.analytics_clarification = "闰日同期存在歧义，请明确起止日期"
        elif not changes:
            preserve = any(word in text for word in ("沿用上一问口径", "保持原口径", "口径不变"))
            if not preserve:
                ctx.analytics_clarification = "请明确要变更的时间、人口、指标或分组条件"
        return AnalyticsScope.model_validate({**prior, **changes})
    return None


async def compute(ctx, scope, action="read"):
    await ctx.recheck_access()
    if scope.start_date or scope.end_date or scope.dimension == "month":
        return result(scope, "unavailable", limitations=["当前档案不能重建历史时点，需历史快照"])
    if scope.denominator not in (None, "当前授权筛选人口"):
        return result(scope, "clarification_required", clarification="请确认分母是否为当前授权筛选人口")
    if scope.metric in ("nine_grid", "gap", "succession", "training_effect"):
        from app.services.analytics.metrics import snapshot_metrics, succession_metrics, training_metrics

        handler = {
            "nine_grid": snapshot_metrics,
            "gap": snapshot_metrics,
            "succession": succession_metrics,
            "training_effect": training_metrics,
        }[scope.metric]
        value = await handler(ctx, scope, action)
        await ctx.recheck_access()
        return value
    columns = {"department": "dept_name", "education": "highest_education", "level": "talent_level"}
    dimension = columns[scope.dimension]
    fields = [dimension]
    if scope.metric == "ladder":
        fields = [dimension, "talent_level"]
    elif scope.metric == "nine_grid":
        fields = ["talent_level", "potential_grade"]
    fields = list(dict.fromkeys(fields))
    required = set(fields) | {"person_status", "dept_id"}
    stmt = select(*(getattr(TalentArchive, name) for name in fields)).where(
        TalentArchive.deleted_at.is_(None)
    )
    if ctx.access is not None:
        ids, hidden = await ctx.access.analytics_projection(
            "export" if action == "export" else "page", action=action
        )
        if action == "export":
            read_ids, read_hidden = await ctx.access.analytics_projection("page")
            ids = sorted(set(ids) & set(read_ids))
            hidden = set(hidden) | set(read_hidden)
        if required & set(hidden):
            raise AppException(ErrorCode.FORBIDDEN, "统计字段未获授权")
        stmt = stmt.where(TalentArchive.id.in_(ids))
    elif ctx.user.data_scope == "dept":
        stmt = (
            stmt.where(TalentArchive.dept_id == ctx.user.dept_id) if ctx.user.dept_id else stmt.where(False)
        )
    elif ctx.user.data_scope == "self":
        stmt = stmt.where(TalentArchive.user_id == ctx.user.user_id)
    if scope.department_id:
        stmt = stmt.where(TalentArchive.dept_id == scope.department_id)
    if scope.population != "all":
        stmt = stmt.where(
            TalentArchive.person_status
            == ("in_service" if scope.population == "active" else "candidate_pool")
        )
    stmt = stmt.order_by(*(getattr(TalentArchive, name) for name in fields))
    counts = Counter(tuple(row) for row in (await ctx.pg.execute(stmt)).all())
    await ctx.recheck_access()
    if not counts:
        return result(scope, "empty", limitations=["当前授权筛选下无数据"])
    total = sum(counts.values())
    rows = [
        {**dict(zip(fields, key, strict=True)), "count": count, "percentage": round(count * 100 / total, 4)}
        for key, count in counts.items()
    ]
    return result(
        scope,
        "ready",
        columns=[*fields, "count", "percentage"],
        rows=rows,
        total=total,
        denominator_value=total,
        limitations=["当前授权筛选人口；缺失维度保留为空；建议不代表已证实因果"],
    )


async def validate_message(ctx, message, readonly=None):
    if message.sender_role != "assistant":
        return
    source = message.source_query or (message.chart_payload or {}).get("analytics_source")
    valid = False
    if isinstance(source, dict) and source.get("kind") == "analytics_m8":
        try:
            scope = AnalyticsScope.model_validate(source["scope"])
            current = await compute(ctx, scope)
            valid = source.get("auth_epoch") == ctx.user.auth_epoch and source.get("digest") == fingerprint(
                current.model_dump(exclude={"query_id", "data_as_of"})
            )
        except (AppException, ValueError, KeyError):
            valid = False
    if not valid and readonly is not None:
        from app.services.analytics.history import validate_sql_message

        valid = await validate_sql_message(ctx, message, readonly)
    if not valid:
        message.content = "统计来源或权限已变化，请重新查询。"
        message.chart_payload = None
        message.generated_sql = None
        message.source_query = None
        await ctx.pg.flush()
