"""Synthetic API/ORM evidence for snapshot-backed dashboard metrics."""

from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.models.pgsql_models import TalentArchive
from app.models.talent_history import PerformanceRecord
from app.services.analytics.metrics import comparable_items


@pytest.mark.asyncio
async def test_real_orm_cycle_nine_grid_gap_and_source_revocation(world):
    async with world.pg() as db:
        talents = (await db.scalars(select(TalentArchive))).all()
        for person in talents:
            person.person_status = "in_service"
            person.job_id = 1
        db.add(
            PerformanceRecord(
                talent_id=1,
                period="2026Q4",
                version_no=1,
                performance=80,
                potential=90,
                evidence={"synthetic": True},
            )
        )
        await db.commit()
    from app.core.security import create_access_token

    token = create_access_token(
        user_id=2,
        username="hr2",
        display_name="HR",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    created = await world.client.post(
        "/api/v1/reviews/cycles",
        headers={"Authorization": "Bearer " + token, "Idempotency-Key": "analytics-cycle"},
        json={"period": "2026Q4", "reason": "合成盘点证据"},
    )
    assert created.status_code == 200, created.text
    grid = await world.request("GET", "/dashboard/metrics?metric=nine_grid", role="hr")
    assert grid.status_code == 200, grid.text
    data = grid.json()["data"]
    assert data["status"] == "ready"
    assert any(r["position"] == 9 and r["count"] == 1 for r in data["rows"])
    assert any(r["position"] is None for r in data["rows"])
    gap = await world.request("GET", "/dashboard/metrics?metric=gap", role="hr")
    assert gap.status_code == 200, gap.text
    assert gap.json()["data"]["rows"][0]["target"] == 3
    async with world.pg() as db:
        source = await db.scalar(select(PerformanceRecord))
        source.evidence = {}
        await db.commit()
    grid = await world.request("GET", "/dashboard/metrics?metric=nine_grid", role="hr")
    assert all(r["position"] is None for r in grid.json()["data"]["rows"])


@pytest.mark.asyncio
@pytest.mark.parametrize("metric", ["succession", "training_effect"])
async def test_real_orm_absent_sources_are_unavailable_without_fake_zero(world, metric):
    response = await world.request("GET", f"/dashboard/metrics?metric={metric}", role="hr")
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["status"] == "unavailable" and data["total"] is None


def test_training_comparability_matches_frozen_rubric_and_report_versions():
    item = {
        "capability_dim": "专业",
        "question_version_id": 1,
        "rubric": {"a": 1},
        "score_weight": 1,
        "grading_method": "exact",
    }
    before = SimpleNamespace(
        dimension_scores={"专业": 60},
        paper_version_id=4,
        report_version=1,
        payload={"items": [item], "template_version": "v1"},
    )
    after = SimpleNamespace(
        dimension_scores={"专业": 80},
        paper_version_id=4,
        report_version=2,
        payload={"items": [dict(item)], "template_version": "v1"},
    )
    value = comparable_items(before, after, ["专业"])[0]
    assert value["delta"] == 20 and value["comparable"] == 1
    after.payload["items"][0]["rubric"] = {"a": 2}
    assert comparable_items(before, after, ["专业"])[0]["delta"] is None
    assert comparable_items(before, None, ["专业"])[0]["retest_score"] is None


@pytest.mark.asyncio
async def test_saved_succession_source_is_counted_then_invalidated(world):
    from app.core.security import create_access_token

    token = create_access_token(
        user_id=2,
        username="hr2",
        display_name="HR",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    current = await world.request("POST", "/positions/1/succession", json={"top_k": 3})
    assert current.status_code == 200, current.text
    saved = await world.client.post(
        "/api/v1/positions/1/succession-drafts",
        headers={
            "Authorization": "Bearer " + token,
            "If-Match": '"1"',
            "Idempotency-Key": "analytics-draft",
        },
        json={
            "talent_id": 1,
            "reason": "合成继任统计",
            "snapshot_hash": current.json()["data"]["snapshot_hash"],
        },
    )
    assert saved.status_code == 200, saved.text
    metric = await world.request("GET", "/dashboard/metrics?metric=succession")
    assert metric.status_code == 200, metric.text
    assert metric.json()["data"]["total"] == 1
    async with world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        talent.work_years = 99
        await db.commit()
    metric = await world.request("GET", "/dashboard/metrics?metric=succession")
    assert metric.json()["data"]["status"] == "unavailable"


@pytest.mark.asyncio
async def test_training_dashboard_reads_real_frozen_chain_without_writes(world):
    import runpy
    from pathlib import Path

    from sqlalchemy import func

    from app.models.pgsql_models import GrowthEvent

    helper = runpy.run_path(str(Path(__file__).parents[1] / "S7-03" / "test_training_chain.py"))
    await helper["test_same_paper_retest_comparable_effects_without_succession_id"](world)
    async with world.pg() as db:
        before = await db.scalar(select(func.count()).select_from(GrowthEvent))
    metric = await world.request("GET", "/dashboard/metrics?metric=training_effect")
    assert metric.status_code == 200, metric.text
    data = metric.json()["data"]
    assert data["status"] == "ready" and data["denominator_value"] == 2
    assert data["total"] == 62.5
    assert sorted(r["delta"] for r in data["rows"]) == [25, 100]
    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(GrowthEvent)) == before


@pytest.mark.asyncio
async def test_async_render_rejects_foreign_query_before_render(monkeypatch):
    from unittest.mock import AsyncMock

    from app.core.exceptions import AppException
    from app.schemas.analytics_m8 import AnalyticsExportCreate
    from app.services.analytics import reports

    message = SimpleNamespace(
        session_id=7,
        sender_role="assistant",
        generation_status="completed",
        chart_payload={"analytics_result": {"query_id": "original"}},
    )
    ctx = SimpleNamespace(pg=SimpleNamespace(get=AsyncMock(return_value=message)))
    monkeypatch.setattr(reports, "owned_session", AsyncMock())
    render = AsyncMock(return_value=b"never")
    monkeypatch.setattr(reports, "export_report", render)
    body = AnalyticsExportCreate(
        session_id=7, message_id=9, query_id="other", export_format="docx", report_title="合成报告"
    )
    with pytest.raises(AppException):
        await reports.render_export(ctx, body)
    render.assert_not_called()
    message.chart_payload["analytics_result"]["query_id"] = "other"
    assert await reports.render_export(ctx, body) == b"never"
    render.assert_awaited_once()
    message.generation_status = "interrupted"
    with pytest.raises(AppException):
        await reports.render_export(ctx, body)


def test_ready_noncomparable_summary_does_not_format_unknown_as_number():
    from app.schemas.analytics_m8 import AnalyticsScope
    from app.services.analytics import result, summary

    value = result(AnalyticsScope(metric="training_effect"), "ready", total=None, denominator_value=0)
    assert "暂无可比统计值" in summary(value)
