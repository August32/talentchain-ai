from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.core.exceptions import AppException
from app.schemas.analytics_m8 import AnalyticsScope
from app.services.analytics import compute, validate_message


def context(rows=(), ids=(1, 2), hidden=()):
    executed = SimpleNamespace(all=lambda: rows)
    return SimpleNamespace(
        recheck_access=AsyncMock(),
        access=SimpleNamespace(analytics_projection=AsyncMock(return_value=(list(ids), set(hidden)))),
        pg=SimpleNamespace(execute=AsyncMock(return_value=executed), flush=AsyncMock()),
        user=SimpleNamespace(auth_epoch=1),
    )


@pytest.mark.asyncio
async def test_recompute_denominator_and_keep_missing_dimension():
    ctx = context([("A",), ("A",), (None,)])
    value = await compute(ctx, AnalyticsScope(metric="structure"))
    assert value.total == value.denominator_value == 3
    assert value.rows == [
        {"dept_name": "A", "count": 2, "percentage": 66.6667},
        {"dept_name": None, "count": 1, "percentage": 33.3333},
    ]
    sql = str(ctx.pg.execute.call_args.args[0].compile(compile_kwargs={"literal_binds": True}))
    assert "IN (1, 2)" in sql and "in_service" in sql


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "scope,status",
    [
        ({"start_date": "2025-01-01"}, "unavailable"),
        ({"denominator": "所有人员"}, "clarification_required"),
        ({"dimension": "month"}, "unavailable"),
    ],
)
async def test_unknown_never_fills_zero(scope, status):
    ctx = context()
    value = await compute(ctx, AnalyticsScope.model_validate({"metric": "structure", **scope}))
    assert value.status == status and value.total is None and value.rows == []
    ctx.pg.execute.assert_not_called()


@pytest.mark.asyncio
async def test_hidden_grouping_field_blocks_before_query():
    ctx = context(hidden=["dept_name"])
    with pytest.raises(AppException):
        await compute(ctx, AnalyticsScope(metric="structure"))
    ctx.pg.execute.assert_not_called()


@pytest.mark.asyncio
async def test_unverifiable_history_clears_all_output():
    ctx = context()
    message = SimpleNamespace(
        sender_role="assistant",
        source_query=None,
        chart_payload={"rows": [{"secret": 42}]},
        content="secret",
        generated_sql="SELECT secret",
    )
    await validate_message(ctx, message)
    assert message.chart_payload is None and message.generated_sql is None
    assert "secret" not in message.content


@pytest.mark.asyncio
async def test_export_uses_export_authorization():
    ctx = context([("A",)])
    await compute(ctx, AnalyticsScope(metric="structure"), action="export")
    ctx.access.analytics_projection.assert_any_await("export", action="export")


@pytest.mark.asyncio
async def test_empty_is_unknown_instead_of_zero():
    value = await compute(context(), AnalyticsScope(metric="structure"))
    assert value.status == "empty"
    assert value.total is None and value.denominator_value is None


@pytest.mark.asyncio
async def test_scope_inherits_denominator_population_department(monkeypatch):
    import app.services.analytics as analytics
    from app.schemas.analytics_m8 import AnalyticsAskRequest

    prior = AnalyticsScope(
        metric="structure", department_id=8, population="reserve", denominator="当前授权筛选人口"
    )
    msg = SimpleNamespace(
        session_id=7,
        sender_role="assistant",
        generation_status="completed",
        chart_payload={"analytics_result": {"scope": prior.model_dump(mode="json")}},
    )
    ctx = context()
    ctx.pg.get = AsyncMock(return_value=msg)
    monkeypatch.setattr(analytics, "owned_session", AsyncMock())
    monkeypatch.setattr(analytics, "validate_message", AsyncMock())
    body = AnalyticsAskRequest(
        question="改按学历",
        session_id=7,
        previous_message_id=9,
        scope={"metric": "structure", "dimension": "education"},
    )
    value = await analytics.resolve_scope(ctx, body)
    assert value.department_id == 8 and value.population == "reserve"
    assert value.dimension == "education" and value.denominator == prior.denominator
    msg.session_id = 999
    with pytest.raises(AppException):
        await analytics.resolve_scope(ctx, body)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "question,dimension,clarify",
    [
        ("改按学历", "education", False),
        ("改按学历和部门", "department", True),
        ("去年同期呢", "department", True),
        ("再分析一下", "department", True),
        ("沿用上一问口径，说明占比和未知项。", "department", False),
        ("保持原口径", "department", False),
        ("口径不变", "department", False),
    ],
)
async def test_natural_followup_changes_only_unambiguous_conditions(
    monkeypatch, question, dimension, clarify
):
    import app.services.analytics as analytics
    from app.schemas.analytics_m8 import AnalyticsAskRequest

    prior = AnalyticsScope(metric="structure", department_id=8, population="reserve")
    msg = SimpleNamespace(
        session_id=7,
        sender_role="assistant",
        generation_status="completed",
        chart_payload={"analytics_result": {"scope": prior.model_dump(mode="json")}},
    )
    ctx = context()
    ctx.pg.get = AsyncMock(return_value=msg)
    monkeypatch.setattr(analytics, "owned_session", AsyncMock())
    monkeypatch.setattr(analytics, "validate_message", AsyncMock())
    value = await analytics.resolve_scope(
        ctx, AnalyticsAskRequest(question=question, session_id=7, previous_message_id=9)
    )
    assert value.department_id == 8 and value.population == "reserve"
    assert value.dimension == dimension
    assert bool(getattr(ctx, "analytics_clarification", None)) == clarify
