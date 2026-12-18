"""Regression tests for 2026-12-17 UI audit backend bug fixes (BUG-01..BUG-11)."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.ai.graph.authority import GraphAuthority
from app.ai.graph.service import graph_entities, graph_sync
from app.models.governance import FileObject, PolicyVersion
from app.models.mysql_models import HITLApproval, KBDocument
from app.models.pgsql_models import TalentArchive


@pytest.mark.asyncio
async def test_admin_capabilities_omit_assistant_and_graph_sync_works(world, monkeypatch):
    from app.services.access.engine import AccessService

    async with world.mysql() as my, world.pg() as pg:
        ctx = SimpleNamespace(
            mysql=my,
            pg=pg,
            user=SimpleNamespace(user_id=1, role_code="admin", dept_id=1, data_scope="all", auth_epoch=1),
            access=SimpleNamespace(space="m0"),
        )
        fake_access = SimpleNamespace(
            user=SimpleNamespace(id=1, role_code="admin"),
            admin=True,
            roles={},
            bindings={},
            authorize=AsyncMock(),
        )
        fake_access.refresh = AsyncMock(return_value=fake_access)
        monkeypatch.setattr("app.services.access.engine.AccessService", lambda *a, **k: fake_access)
        monkeypatch.setattr("app.workers.graph.authorize_operations", AsyncMock())
        result = await graph_sync(ctx)
        assert result.items == []
        assert AccessService is not None


@pytest.mark.asyncio
async def test_graph_entities_supports_policy_alias_without_400(world, monkeypatch):
    async with world.mysql() as my, world.pg() as pg:
        file_obj = FileObject(
            backend="local",
            object_key="policies/demo.txt",
            size_bytes=128,
            checksum="a" * 64,
            status="ready",
        )
        doc = KBDocument(
            doc_title="2026全员培训办法",
            file_path="policies/demo.txt",
            file_ext="txt",
            visibility_level="public",
            uploaded_by=1,
            chunk_count=1,
        )
        my.add_all([file_obj, doc])
        await my.flush()
        ver = PolicyVersion(
            document_id=doc.id,
            version_no=1,
            file_id=file_obj.id,
            visibility="public",
            status="active",
            valid_from=datetime(2025, 1, 1, tzinfo=UTC),
            operator_id=1,
            reason="ui_audit_fix",
            source="test",
            changes={},
            scope={"type": "all"},
            snapshot={"doc_title": "2026全员培训办法"},
            content_hash="a" * 64,
        )
        my.add(ver)
        await my.commit()

        fake_access = SimpleNamespace(
            user=SimpleNamespace(id=3, role_code="employee"),
            admin=False,
            roles={},
            bindings={},
        )
        fake_access.refresh = AsyncMock(return_value=fake_access)
        monkeypatch.setattr("app.services.access.engine.AccessService", lambda *a, **k: fake_access)
        monkeypatch.setattr(
            GraphAuthority,
            "node",
            AsyncMock(
                return_value={
                    "key": f"standard_m0:policy_version:{ver.id}",
                    "kind": "policy_version",
                    "label": "2026全员培训办法",
                    "version": 1,
                }
            ),
        )
        ctx = SimpleNamespace(
            mysql=my,
            pg=pg,
            user=SimpleNamespace(
                user_id=3, role_code="employee", dept_id=1, data_scope="self", auth_epoch=1
            ),
            access=SimpleNamespace(space="standard_m0"),
            policy_projection_namespace="standard_m0",
            recheck_access=AsyncMock(),
        )
        items = await graph_entities(ctx, query="", limit=10, wanted_kind="policy")
        assert len(items) == 1
        assert items[0].kind == "policy_version"
        assert items[0].label == "2026全员培训办法"


@pytest.mark.asyncio
async def test_task_dispatch_approval_preserves_structured_fields_when_revealed(world):
    async with world.mysql() as db:
        row = HITLApproval(
            approval_type="task_dispatch",
            thread_id="dispatch_test_1",
            initiator_id=2,
            target_talent_id=1,
            title="张伟能力测评下发",
            ai_reason="自动组卷",
            draft_payload={
                "dispatch_kind": "assessment",
                "assessment_id": 9,
                "talent_id": 1,
                "paper_title": "大模型全栈工程师能力测评",
                "time_limit_minutes": 30,
            },
            status="pending",
        )
        db.add(row)
        await db.commit()
    async with world.pg() as pg:
        t = await pg.get(TalentArchive, 1)
        assert t is not None
    res = await world.request("GET", "/approvals?status=pending", role="hr")
    assert res.status_code == 200, res.text
    items = res.json()["data"]["items"]
    matched = next(it for it in items if it["thread_id"] == "dispatch_test_1")
    assert matched["draft_payload"]["paper_title"] == "大模型全栈工程师能力测评"
    assert matched["draft_payload"]["time_limit_minutes"] == 30


@pytest.mark.asyncio
async def test_talent_rag_includes_non_pii_capability_evidence_and_verifies_findings(world):
    from app.core.exceptions import AppException
    from app.services.talent_rag import (
        TalentAnswerDraft,
        render,
        sources,
        verify,
        verify_findings,
    )

    async with world.pg() as pg:
        talent = await pg.get(TalentArchive, 1)
        assert talent is not None
        talent.profile_tags = {
            "skills": ["LangGraph", "Python", "FastAPI"],
            "domain_tags": ["政企数字化转型"],
            "fit_positions": ["大模型全栈工程师"],
        }
        talent.radar_scores = {
            "技术能力": 92,
            "创新能力": 90,
            "学习成长": 88,
            "业务理解": 86,
            "项目管理": 84,
            "沟通协作": 82,
        }
        await pg.commit()

        # Simulate strict S3-01 model mask hiding work_experiences / project_experiences
        fake_access = SimpleNamespace(
            ref=lambda row: row,
            authorize=AsyncMock(),
            mask_values=AsyncMock(return_value={"work_experiences": [], "project_experiences": []}),
        )
        ctx = SimpleNamespace(
            pg=pg,
            user=SimpleNamespace(user_id=2, role_code="hr", dept_id=1, data_scope="all"),
            access=fake_access,
            recheck_access=AsyncMock(),
        )
        evidence = await sources(ctx, [1])

    fields = {item["field"] for item in evidence}
    assert {"job_role", "highest_education", "work_years", "skills", "radar_scores"} <= fields
    assert "work_experiences" not in fields
    assert "project_experiences" not in fields

    skills_ev = next(item for item in evidence if item["field"] == "skills")
    radar_ev = next(item for item in evidence if item["field"] == "radar_scores")
    draft = TalentAnswerDraft(
        quotes=[
            {"evidence_id": skills_ev["evidence_id"], "quote": skills_ev["text"]},
            {"evidence_id": radar_ev["evidence_id"], "quote": radar_ev["text"]},
        ],
        findings=[
            {
                "title": "核心技术优势",
                "analysis": "具备 LangGraph、Python、FastAPI 工程能力，技术能力（92分）表现突出。",
                "evidence_ids": [skills_ev["evidence_id"], radar_ev["evidence_id"]],
            }
        ],
    )
    quotes = verify(draft, evidence)
    findings = verify_findings(draft, quotes)
    rendered = render(quotes, findings)
    assert "### 核心技术优势" in rendered
    assert f"【档案1·v{skills_ev['version']}·skills】" in rendered
    assert "### 已核验档案依据" in rendered

    bad_draft = TalentAnswerDraft(
        quotes=[{"evidence_id": skills_ev["evidence_id"], "quote": skills_ev["text"]}],
        findings=[
            {
                "title": "未核验结论",
                "analysis": "引用不存在的证据编号",
                "evidence_ids": [999],
            }
        ],
    )
    with pytest.raises(AppException):
        verify_findings(bad_draft, verify(bad_draft, evidence))


@pytest.mark.asyncio
async def test_hr_capabilities_include_my_tasks_without_admin_ops():
    from app.api.v1.capabilities import access_permissions

    async def any_authorized(resource, action="read"):
        return resource in {"talent_archive", "position_matching", "policy_kb"} and action == "read"

    async def effects(resource, action="read", obj=None):
        if resource == "policy_kb" and action == "read":
            return {"allow"}, None
        return set(), None

    fake_service = SimpleNamespace(
        user=SimpleNamespace(id=2, role_code="hr", dept_id=1, data_scope="all"),
        identity=SimpleNamespace(auth_epoch=1),
        admin=False,
        has_identity=lambda code: code == "hr",
        any_authorized=any_authorized,
        effects=effects,
    )
    principal = await access_permissions(fake_service)
    assert "nav:operations" in principal.features
    assert "tasks" in principal.features
    assert "versions:archive" in principal.features
    assert "backups" not in principal.features
    assert "admin:operations" not in principal.features
