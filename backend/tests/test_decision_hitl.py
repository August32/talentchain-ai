import base64
import io
import json
import zipfile

import pymupdf
from PIL import Image
from sqlalchemy import select

from app.models.mysql_models import HITLApproval, SkillComponent
from app.models.pgsql_models import (
    AssessmentTask,
    ChatMessage,
    GrowthEvent,
    JobMatchResult,
    TalentArchive,
    TrainingPlan,
)


def events(text):
    return [
        (
            part.splitlines()[0].removeprefix("event: "),
            json.loads(part.splitlines()[1].removeprefix("data: ")),
        )
        for part in text.strip().split("\n\n")
        if part
    ]


async def test_ask_data_event_order_and_chart_history_and_dept_scope(world):
    response = await world.request(
        "POST", "/ask-data/stream", role="dept_hr", json={"question": "统计部门人才数量"}
    )
    stream = events(response.text)
    names = [name for name, _ in stream]
    assert names[0] == "meta" and names[-1] == "done", stream
    chart = next(data for name, data in stream if name == "chart_data")
    assert chart["rows"] == [{"dept_name": "研发部", "cnt": 2}]
    assert names.index("chart_data") < names.index("delta")
    ids = stream[0][1]
    history = await world.request("GET", f"/chat/sessions/{ids['session_id']}/messages", role="dept_hr")
    assert history.json()["data"]["items"][-1]["chart_payload"] == chart


async def approval(world, kind, payload, talent_id=1):
    from app.services.workflow_service import suspend

    async with world.mysql() as db:
        row = HITLApproval(
            approval_type=kind,
            target_talent_id=talent_id,
            title="待确认事项",
            ai_reason="测试依据",
            thread_id="thread-" + kind,
            draft_payload=payload,
        )
        db.add(row)
        await db.commit()
    await suspend(row.thread_id, payload)
    return row.id


async def test_hitl_modified_resume_and_double_approval_conflict(world):
    id = await approval(world, "level_change", {"talent_id": 1, "new_level": "L4"})
    response = await world.request(
        "POST", f"/approvals/{id}/approve", json={"modified_payload": {"new_level": "L3"}}
    )
    assert response.status_code == 200
    async with world.pg() as db:
        assert (await db.get(TalentArchive, 1)).talent_level == "L3"
    again = await world.request("POST", f"/approvals/{id}/approve", json={})
    assert again.json()["code"] == 40901
    async with world.mysql() as db:
        assert (await db.get(HITLApproval, id)).status == "approved"


async def test_merge_transfers_all_historical_assets_and_removes_duplicate_vector(world):
    from datetime import date

    from app.models.talent_history import ArchiveMerge, ArchiveVersion, Certificate

    async with world.pg() as db:
        db.add_all(
            [
                AssessmentTask(talent_id=3, job_id=1, paper_title="历史测评"),
                TrainingPlan(talent_id=3, plan_title="历史培训"),
                JobMatchResult(talent_id=3, job_id=1, job_name="AI工程师", vector_score=80, total_score=85),
                GrowthEvent(talent_id=3, event_type="archive_created", event_title="历史事件"),
                Certificate(talent_id=3, name="来源资质", valid_from=date(2026, 1, 1)),
            ]
        )
        await db.commit()
    await world.vectors.upsert("col_talent_resumes", [{"talent_id": 3, "embedding": [0] * 1024}])
    id = await approval(
        world,
        "archive_merge",
        {
            "primary_talent_id": 1,
            "duplicate_talent_id": 3,
            "after": {"work_years": 6, "ai_summary": "合并后的完整档案"},
        },
    )
    response = await world.request("POST", f"/approvals/{id}/approve", json={})
    assert response.status_code == 200
    async with world.pg() as db:
        assert (await db.get(TalentArchive, 3)).deleted_at is not None
        mapping = await db.scalar(select(ArchiveMerge).where(ArchiveMerge.source_id == 3))
        assert mapping.retained_id == 1 and mapping.approval_id == id
        source_version = await db.scalar(select(ArchiveVersion).where(ArchiveVersion.talent_id == 3))
        assert source_version.snapshot["full_name"] == "人才3"
        assert (await db.scalar(select(Certificate))).talent_id == 3
        for model in (AssessmentTask, TrainingPlan, JobMatchResult, GrowthEvent):
            assert not (await db.scalars(select(model).where(model.talent_id == 3))).all()
    assert not await world.vectors.query("col_talent_resumes", "talent_id == 3")
    again = await world.request("POST", f"/approvals/{id}/approve", json={})
    assert again.status_code == 409


async def test_approval_cannot_swap_target_or_modify_unapproved_fields(world):
    id = await approval(world, "level_change", {"talent_id": 1, "new_level": "L4"})
    result = await world.request(
        "POST", f"/approvals/{id}/approve", json={"modified_payload": {"talent_id": 2, "new_level": "L5"}}
    )
    assert result.status_code == 400
    async with world.mysql() as db:
        assert (await db.get(HITLApproval, id)).status == "pending"


async def test_invalid_dispatch_can_be_corrected_without_poisoning_checkpoint(world):
    id = await approval(
        world,
        "task_dispatch",
        {
            "talent_id": 1,
            "dispatch_kind": "training_plan",
            "plan_title": "成长计划",
            "recommended_course_ids": [999],
        },
    )
    first = await world.request("POST", f"/approvals/{id}/approve", json={})
    assert first.status_code == 400
    second = await world.request(
        "POST", f"/approvals/{id}/approve", json={"modified_payload": {"recommended_course_ids": [1]}}
    )
    assert second.status_code == 200


async def test_invalid_merge_types_are_rejected_before_durable_decision(world):
    id = await approval(
        world,
        "archive_merge",
        {"primary_talent_id": 1, "duplicate_talent_id": None, "after": {"work_years": 6}},
    )
    result = await world.request(
        "POST",
        f"/approvals/{id}/approve",
        json={"modified_payload": {"after": {"birth_year": "not-a-year"}}},
    )
    assert result.status_code == 400
    result = await world.request(
        "POST", f"/approvals/{id}/approve", json={"modified_payload": {"after": {"birth_year": 1994}}}
    )
    assert result.status_code == 200


async def test_hitl_retry_after_mysql_failure_does_not_duplicate_pg_effect(world, monkeypatch):
    import pytest

    from app.services.context import Context

    id = await approval(world, "level_change", {"talent_id": 1, "new_level": "L3"})
    save = Context.save
    failures = []

    async def fail_once(ctx):
        if not failures:
            failures.append(True)
            await ctx.pg.commit()
            raise RuntimeError("simulated mysql commit outage")
        await save(ctx)

    monkeypatch.setattr(Context, "save", fail_once)
    with pytest.raises(RuntimeError):
        await world.request("POST", f"/approvals/{id}/approve", json={})
    response = await world.request("POST", f"/approvals/{id}/approve", json={})
    assert response.status_code == 200
    async with world.pg() as db:
        assert len((await db.scalars(select(GrowthEvent))).all()) == 1


async def test_policy_sse_citations_refusal_and_private_history(world):
    response = await world.request(
        "POST",
        "/kb/documents/upload",
        data={"doc_title": "培训办法", "visibility_level": "public"},
        files={
            "file": (
                "policy.txt",
                "培训管理办法：员工每年须完成培训课程并通过培训考核。".encode(),
                "text/plain",
            )
        },
    )
    assert response.status_code == 200
    response = await world.request(
        "POST", "/kb/chat/stream", role="employee", json={"question": "培训管理办法"}
    )
    stream = events(response.text)
    assert stream[0][0] == "meta" and stream[-1][0] == "done"
    assert (
        next(data for name, data in stream if name == "citations")["citations"][0]["doc_title"]
        == "培训办法"
    )
    session = stream[0][1]["session_id"]
    assert (await world.request("GET", f"/chat/sessions/{session}/messages")).status_code == 403
    response = await world.request(
        "POST", "/kb/chat/stream", role="employee", json={"question": "火星殖民政策"}
    )
    stream = events(response.text)
    assert next(data for name, data in stream if name == "citations")["citations"] == []
    assert "未检索到相关规定条款" in "".join(data["content"] for name, data in stream if name == "delta")


async def test_report_exports_embed_png_and_support_table_fallback(world):
    async with world.pg() as db:
        from app.models.pgsql_models import ChatSession

        session = ChatSession(user_id=2, session_type="ask_data", title="统计")
        db.add(session)
        await db.flush()
        message = ChatMessage(
            session_id=session.id,
            sender_role="assistant",
            content="研发部门人才结构分析",
            chart_payload={
                "generated_sql": "SELECT ...",
                "recommended_chart": "bar",
                "columns": ["dept_name", "cnt"],
                "rows": [{"dept_name": "研发部", "cnt": 2}],
            },
        )
        db.add(message)
        await db.commit()
    buffer = io.BytesIO()
    Image.new("RGB", (100, 60), "white").save(buffer, format="PNG")
    image = "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()
    for format in ("docx", "pdf"):
        for snapshot in (image, None):
            result = await world.request(
                "POST",
                "/ask-data/export",
                json={
                    "session_id": session.id,
                    "message_id": message.id,
                    "report_title": "人才统计报告",
                    "export_format": format,
                    "chart_image_base64": snapshot,
                },
            )
            assert result.status_code == 200
            if format == "docx":
                with zipfile.ZipFile(io.BytesIO(result.content)) as archive:
                    assert "研发部" in archive.read("word/document.xml").decode()
                    assert any(name.startswith("word/media/") for name in archive.namelist()) == bool(
                        snapshot
                    )
            else:
                with pymupdf.open(stream=result.content, filetype="pdf") as pdf:
                    assert "人才统计报告" in "".join(page.get_text() for page in pdf)
                    assert bool(pdf[0].get_images()) == bool(snapshot)


async def test_skills_disable_and_redact_dify_credentials(world):
    async with world.mysql() as db:
        db.add(
            SkillComponent(
                skill_code="dify_private",
                skill_name="扩展",
                provider_type="dify",
                config_json={"base_url": "http://127.0.0.1:1/v1", "api_key": "sensitive-secret"},
            )
        )
        await db.commit()
    listed = await world.request("GET", "/skills")
    assert "sensitive-secret" not in listed.text
    result = await world.request("POST", "/skills/dify_private/execute", json={"inputs": {}})
    assert result.json()["code"] == 50301
    result = await world.request("PUT", "/skills/skill_policy_rag", json={"is_enabled": 0})
    assert result.status_code == 200
    result = await world.request("POST", "/kb/chat/stream", json={"question": "培训制度"})
    assert result.json()["code"] == 42301


async def test_aborted_stream_closes_provider_and_persists_partial_text(world):
    from types import SimpleNamespace

    from app.core.security import create_access_token, decode_access_token
    from app.schemas.modules import KBChatStreamRequest
    from app.services.chat_service import streaming
    from app.services.context import Context

    closed = []

    async def produce(history):
        try:
            yield "delta", {"content": "已生成的部分"}
            yield "delta", {"content": "后续内容"}
        finally:
            closed.append(True)

    token, _ = create_access_token(
        user_id=2, username="hr2", display_name="hr", role_code="hr", data_scope="all"
    )
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, decode_access_token(token))
        response = await streaming(
            ctx,
            SimpleNamespace(state=SimpleNamespace(request_id="req_abort")),
            "policy_rag",
            KBChatStreamRequest(question="培训制度"),
            SimpleNamespace(token_usage={}),
            produce,
        )
        await anext(response.body_iterator)
        await anext(response.body_iterator)
        await response.body_iterator.aclose()
    async with world.pg() as db:
        message = await db.scalar(select(ChatMessage).where(ChatMessage.sender_role == "assistant"))
        assert message.content == "已生成的部分[用户已中止生成]"
    assert closed == [True]


async def test_done_is_emitted_only_after_answer_is_durable(world):
    from types import SimpleNamespace

    from app.core.security import create_access_token, decode_access_token
    from app.schemas.modules import KBChatStreamRequest
    from app.services.chat_service import streaming
    from app.services.context import Context

    async def produce(history):
        yield "delta", {"content": "完整回答"}

    token, _ = create_access_token(
        user_id=2, username="hr2", display_name="hr", role_code="hr", data_scope="all"
    )
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, decode_access_token(token))
        response = await streaming(
            ctx,
            SimpleNamespace(state=SimpleNamespace(request_id="req_done")),
            "policy_rag",
            KBChatStreamRequest(question="培训制度"),
            SimpleNamespace(token_usage={"prompt_tokens": 1, "completion_tokens": 1}),
            produce,
        )
        async for frame in response.body_iterator:
            if frame.startswith("event: done"):
                async with world.pg() as db:
                    message = await db.scalar(
                        select(ChatMessage).where(ChatMessage.sender_role == "assistant")
                    )
                    assert message.content == "完整回答"


async def test_upstream_failure_survives_business_rollback_in_ai_audit(world, monkeypatch):
    import httpx
    from openai import AsyncOpenAI

    from app.ai.llm_gateway import LLMGateway
    from app.core.config import Settings

    monkeypatch.setattr(
        "app.ai.llm_gateway.get_settings", lambda: Settings(ai_mock_mode="false", dashscope_api_key="key")
    )

    async def no_sleep(seconds):
        pass

    monkeypatch.setattr("app.ai.llm_gateway.asyncio.sleep", no_sleep)
    monkeypatch.setattr(
        LLMGateway,
        "client",
        lambda self: AsyncOpenAI(
            api_key="key",
            base_url="http://fake/v1",
            max_retries=0,
            http_client=httpx.AsyncClient(
                transport=httpx.MockTransport(
                    lambda request: httpx.Response(503, json={"error": {"message": "unavailable"}})
                )
            ),
        ),
    )
    response = await world.request(
        "POST",
        "/positions/parse-jd",
        json={"dept_id": 1, "job_name": "架构师", "jd_raw_text": "负责AI业务系统设计和开发工作"},
    )
    assert response.status_code == 502
    response = await world.request("GET", "/admin/ai-call-logs", role="admin")
    assert response.json()["data"]["summary"]["error_rate"] == 1


async def test_manual_level_change_enforces_separation_of_duties_and_updates_notifications(world):
    from app.models.mysql_models import Notification

    put_resp = await world.request("PUT", "/talents/1", role="hr", json={"talent_level": "L4"})
    assert put_resp.status_code == 200
    listing = await world.request("GET", "/approvals?status=pending", role="executive")
    assert listing.status_code == 200
    approval_id = listing.json()["data"]["items"][0]["id"]

    # HR (initiator / HR role) cannot self-approve manual level promotion
    self_approve = await world.request("POST", f"/approvals/{approval_id}/approve", role="hr", json={})
    assert self_approve.status_code == 403
    assert self_approve.json()["code"] == 40301

    # Executive peer/higher review succeeds and updates notification status tag
    exec_approve = await world.request(
        "POST",
        f"/approvals/{approval_id}/approve",
        role="executive",
        json={"review_comment": "管理层复核通过"},
    )
    assert exec_approve.status_code == 200
    async with world.pg() as db:
        assert (await db.get(TalentArchive, 1)).talent_level == "L4"
    async with world.mysql() as db:
        notifs = (
            await db.scalars(
                select(Notification).where(
                    Notification.link_path == f"/approvals?approval_id={approval_id}"
                )
            )
        ).all()
        assert notifs
        assert all(n.is_read == 1 and n.content.startswith("[已批准生效]") for n in notifs)

    # Training plans talent_id query filter strictly isolates selected employee
    async with world.pg() as db:
        db.add(TrainingPlan(talent_id=1, plan_title="人才1专属计划", status="active"))
        await db.commit()
    t1_plans = await world.request("GET", "/training/plans?talent_id=1", role="hr")
    t2_plans = await world.request("GET", "/training/plans?talent_id=2", role="hr")
    assert len(t1_plans.json()["data"]["items"]) == 1
    assert t2_plans.json()["data"]["items"] == []


async def test_archive_merge_backfills_before_snapshot_on_list(world):
    id = await approval(
        world,
        "archive_merge",
        {
            "primary_talent_id": 1,
            "duplicate_talent_id": None,
            "after": {
                "full_name": "张伟",
                "work_years": 9.0,
                "ai_summary": "新增最新项目履历摘要",
                "resume_file_path": "/tmp/new_resume.pdf",
            },
        },
    )
    listing = await world.request("GET", "/approvals?status=pending&approval_type=archive_merge", role="hr")
    assert listing.status_code == 200
    items = [it for it in listing.json()["data"]["items"] if it["id"] == id]
    assert len(items) == 1
    before = items[0]["draft_payload"]["before"]
    assert before["full_name"] == "人才1"
    assert isinstance(before["work_years"], float)
    assert "resume_file_path" not in before


async def test_delete_talent_supersedes_pending_approvals_and_orphan_can_reject(world):
    from datetime import UTC, datetime

    # 1. Deleting a talent automatically supersedes its pending approvals
    aid1 = await approval(world, "level_change", {"talent_id": 2, "new_level": "L4"}, talent_id=2)
    del_resp = await world.request("DELETE", "/talents/2", role="hr")
    assert del_resp.status_code == 200
    async with world.mysql() as db:
        row1 = await db.get(HITLApproval, aid1)
        assert row1.status == "superseded"

    # 2. Historical orphan pending approval (target talent already soft-deleted) can still be rejected
    aid2 = await approval(world, "level_change", {"talent_id": 3, "new_level": "L4"}, talent_id=3)
    async with world.pg() as db:
        t3 = await db.get(TalentArchive, 3)
        t3.deleted_at = datetime.now(UTC)
        await db.commit()
    approve_resp = await world.request("POST", f"/approvals/{aid2}/approve", role="hr", json={})
    assert approve_resp.status_code == 400
    assert "已被删除" in approve_resp.json()["message"]

    reject_resp = await world.request(
        "POST", f"/approvals/{aid2}/reject", role="hr", json={"review_comment": "档案已删清理待办"}
    )
    assert reject_resp.status_code == 200
    async with world.mysql() as db:
        row2 = await db.get(HITLApproval, aid2)
        assert row2.status == "rejected"
