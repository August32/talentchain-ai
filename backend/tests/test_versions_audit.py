from datetime import UTC, datetime, timedelta
from io import BytesIO

import pytest_asyncio
from docx import Document
from sqlalchemy import func, select

from app.core.security import create_access_token
from app.models.governance import ApprovalTemplate, Role, RoleRule, Task, UserRoleBinding
from app.models.mysql_models import AICallLog, AuditLog, Position, User
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import ArchiveVersion
from app.services.versions import capture


@pytest_asyncio.fixture
async def vw(world):
    async with world.mysql() as db:
        for code, users, grants in [
            (
                "hr",
                [2, 5],
                [
                    ("talent_archive", "read"),
                    ("talent_archive", "edit"),
                    ("approval", "read"),
                    ("approval", "approve"),
                    ("position_matching", "read"),
                    ("position_matching", "edit"),
                    ("policy_kb", "read"),
                    ("policy_kb", "edit"),
                ],
            ),
            ("audit_reader", [1], [("operations", "read")]),
            ("unrelated", [3], [("training", "read")]),
        ]:
            role = Role(code=code, is_preset=code == "hr", status="active")
            db.add(role)
            await db.flush()
            for uid in users:
                db.add(UserRoleBinding(user_id=uid, role_id=role.id, scope_type="all"))
            for resource, action in grants:
                db.add(
                    RoleRule(
                        role_id=role.id, resource=resource, action=action, effect="allow", scope_type="all"
                    )
                )
        db.add(
            ApprovalTemplate(
                code="archive_merge", version_no=1, nodes={"nodes": [{"approver_ids": [5], "mode": "all"}]}
            )
        )
        db.add(
            AuditLog(
                user_id=2,
                username="hr",
                role_code="hr",
                action="access_denied",
                resource_type="talent",
                request_id="trace-test",
                access_decision="deny",
                detail_json={"private": "PRIVATE-SECRET"},
            )
        )
        db.add(
            AICallLog(
                request_id="trace-test",
                user_id=2,
                agent_type="test",
                skill_code="test",
                model_name="synthetic",
                status="error",
                error_msg="PRIVATE-SECRET",
            )
        )
        await db.commit()
    async with world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        one = await capture(db, "archive", talent, 2, "基线")
        talent.full_name = "新版姓名"
        two = await capture(db, "archive", talent, 2, "更新")
        await db.commit()
        versions = (one.id, two.id)
    world.app.state.access_space_key = "version-test"
    world.app.state.access_policy_ready = True

    async def request(uid, method, path, **kwargs):
        async with world.mysql() as db:
            u = await db.get(User, uid)
            token = create_access_token(
                user_id=uid,
                username=u.username,
                display_name=u.display_name,
                role_code=u.role_code,
                data_scope=u.data_scope,
                dept_id=u.dept_id,
                auth_epoch=1,
            )[0]
        return await world.client.request(
            method,
            "/api/v1" + path,
            headers={"Authorization": "Bearer " + token, **kwargs.pop("headers", {})},
            **kwargs,
        )

    from types import SimpleNamespace

    return SimpleNamespace(world=world, request=request, ids=versions)


async def test_versions_and_diffs_apply_current_masks_and_source_ownership(vw):
    response = await vw.request(2, "GET", "/versions?object_type=archive&object_id=1")
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert len(data["items"]) == 2
    assert all(r["snapshot"]["phone"] is None for r in data["items"])
    response = await vw.request(
        2,
        "GET",
        f"/versions/diff?object_type=archive&object_id=1&before_id={vw.ids[0]}&after_id={vw.ids[1]}",
    )
    assert response.json()["data"]["changes"] == [
        {"field": "full_name", "before": "人才1", "after": "新版姓名"}
    ]
    assert (await vw.request(3, "GET", "/versions?object_type=archive&object_id=1")).status_code == 403
    assert (
        await vw.request(
            2,
            "GET",
            f"/versions/diff?object_type=archive&object_id=2&before_id={vw.ids[0]}&after_id={vw.ids[1]}",
        )
    ).status_code == 400


async def test_profile_history_revalidates_source_version_and_field_permission(vw):
    from types import SimpleNamespace

    from app.models.governance import MaskRule
    from app.models.pgsql_models import AssessmentTask
    from app.models.talent_history import ProfileVersion
    from app.services.talents.profile_versions import capture_profile

    async with vw.world.mysql() as db:
        role = await db.scalar(select(Role).where(Role.code == "hr"))
        permission = RoleRule(
            role_id=role.id, resource="assessment", action="read", effect="allow", scope_type="all",
        )
        mask = MaskRule(
            role_id=role.id, entity="assessment", field_name="dimension_scores",
            scenario="page", method="reveal",
        )
        db.add_all([permission, mask])
        await db.commit()
        mask_id = mask.id
    async with vw.world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        source = AssessmentTask(
            talent_id=1, job_id=1, paper_title="合成评分证据", status="completed",
            dimension_scores={"技术能力": 0},
        )
        db.add(source)
        ctx = SimpleNamespace(pg=db, user=SimpleNamespace(user_id=2))
        original = await capture_profile(ctx, talent, source)
        assert await capture_profile(ctx, talent, source) is original
        await db.commit()
        source_id = source.id
    response = await vw.request(2, "GET", "/talents/1/profile-history")
    assert response.status_code == 200, response.text
    dimension = response.json()["data"]["items"][0]["dimensions"][-1]
    assert dimension["score"] == 0 and dimension["evidence"][0]["source_id"] == source_id
    async with vw.world.pg() as db:
        source = await db.get(AssessmentTask, source_id)
        source.dimension_scores = {"技术能力": 70}
        await db.commit()
    stale = await vw.request(2, "GET", "/talents/1/profile-history")
    assert stale.json()["data"]["items"][0]["dimensions"][-1]["score"] is None
    async with vw.world.pg() as db:
        source = await db.get(AssessmentTask, source_id)
        talent = await db.get(TalentArchive, 1)
        ctx = SimpleNamespace(pg=db, user=SimpleNamespace(user_id=2))
        await capture_profile(ctx, talent, source)
        await db.commit()
        assert await db.scalar(select(func.count()).select_from(ProfileVersion)) == 2
    current = await vw.request(2, "GET", "/talents/1/profile-history")
    assert current.json()["data"]["items"][0]["dimensions"][-1]["score"] == 70
    async with vw.world.mysql() as db:
        mask = await db.get(MaskRule, mask_id)
        mask.method = "hide"
        await db.commit()
    hidden = await vw.request(2, "GET", "/talents/1/profile-history")
    assert hidden.status_code == 200 and "合成评分证据" not in hidden.text
    assert all(d["score"] is None for v in hidden.json()["data"]["items"] for d in v["dimensions"])


async def test_archive_restore_creates_approval_without_overwriting_source(vw):
    data = (await vw.request(2, "GET", "/versions?object_type=archive&object_id=1")).json()["data"]
    response = await vw.request(
        2,
        "POST",
        f"/versions/{vw.ids[0]}/restore-drafts",
        json={"object_type": "archive", "reason": "核对历史后恢复"},
        headers={"If-Match": f'"{data["row_version"]}"', "Idempotency-Key": "restore"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["data"]["status"] == "waiting_approval"
    assert response.json()["data"]["approval_ids"]
    async with vw.world.pg() as db:
        assert (await db.get(TalentArchive, 1)).full_name == "新版姓名"
        assert await db.scalar(select(func.count()).select_from(ArchiveVersion)) == 2


async def test_approved_archive_restore_is_new_history_and_executes_once(vw):
    from app.workers.reviews import execute

    data = (await vw.request(2, "GET", "/versions?object_type=archive&object_id=1")).json()["data"]
    draft = await vw.request(
        2,
        "POST",
        f"/versions/{vw.ids[0]}/restore-drafts",
        json={"object_type": "archive", "reason": "恢复历史姓名"},
        headers={"If-Match": f'"{data["row_version"]}"', "Idempotency-Key": "restore-apply"},
    )
    assert draft.status_code == 200, draft.text
    aid = draft.json()["data"]["approval_ids"][0]
    view = (await vw.request(5, "GET", f"/reviews/approvals/{aid}")).json()["data"]
    accepted = await vw.request(
        5,
        "POST",
        f"/reviews/approvals/{aid}/decisions",
        json={"action": "approve"},
        headers={"If-Match": f'"{view["row_version"]}"', "Idempotency-Key": "approve-restore"},
    )
    assert accepted.status_code == 200, accepted.text
    tid = accepted.json()["data"]["task_id"]
    await execute(vw.world.mysql, vw.world.pg, tid)
    await execute(vw.world.mysql, vw.world.pg, tid)
    async with vw.world.pg() as db:
        assert (await db.get(TalentArchive, 1)).full_name == "人才1"
        assert await db.scalar(select(func.count()).select_from(ArchiveVersion)) == 3
    async with vw.world.mysql() as db:
        assert (await db.get(Task, draft.json()["data"]["task_id"])).status == "succeeded"


async def test_weights_restore_creates_new_version_and_preserves_history(vw):
    async with vw.world.mysql() as db:
        job = await db.get(Position, 1)
        one = await capture(db, "weights", job, 2)
        await capture(
            db,
            "weights",
            job,
            2,
            weights={"skill_fit": 1, "experience_fit": 0, "assessment_fit": 0, "vector_score": 0},
        )
        await db.commit()
        one_id = one.id
    data = (await vw.request(2, "GET", "/versions?object_type=weights&object_id=1")).json()["data"]
    response = await vw.request(
        2,
        "POST",
        f"/versions/{one_id}/restore-drafts",
        json={"object_type": "weights", "reason": "恢复基线权重"},
        headers={"If-Match": f'"{data["row_version"]}"', "Idempotency-Key": "weight"},
    )
    assert response.status_code == 200, response.text
    task_id = response.json()["data"]["task_id"]
    response = await vw.request(
        2,
        "POST",
        f"/versions/restore-drafts/{task_id}/apply",
        headers={"If-Match": f'"{data["row_version"]}"', "Idempotency-Key": "apply-weight"},
    )
    assert response.status_code == 200, response.text
    replay = await vw.request(
        2,
        "POST",
        f"/versions/restore-drafts/{task_id}/apply",
        headers={"If-Match": f'"{data["row_version"]}"', "Idempotency-Key": "apply-weight"},
    )
    assert replay.status_code == 200
    data = (await vw.request(2, "GET", "/versions?object_type=weights&object_id=1")).json()["data"]
    assert len(data["items"]) == 3
    assert data["items"][0]["snapshot"] == data["items"][2]["snapshot"]
    assert all(r["valid_to"] for r in data["items"][1:])


async def test_audit_trace_and_report_never_return_sensitive_bodies(vw):
    response = await vw.request(1, "GET", "/admin/traces/trace-test")
    assert response.status_code == 200, response.text
    assert "PRIVATE-SECRET" not in response.text
    assert len(response.json()["data"]["model_calls"]) == 1
    assert (await vw.request(2, "GET", "/admin/traces/trace-test")).status_code == 403
    assert len((await vw.request(1, "GET", "/admin/alerts")).json()["data"]["items"]) == 2
    end = datetime.now(UTC) + timedelta(minutes=1)
    response = await vw.request(
        1,
        "POST",
        "/admin/audit-reports",
        params={"start_time": (end - timedelta(days=1)).isoformat(), "end_time": end.isoformat()},
        headers={"Idempotency-Key": "audit-report"},
    )
    assert response.status_code == 200, response.text
    report = response.json()["data"]
    downloaded = await vw.request(1, "GET", report["download_url"])
    assert downloaded.status_code == 200, downloaded.text[:100]
    doc = Document(BytesIO(downloaded.content))
    text = " ".join(p.text for p in doc.paragraphs) + " ".join(
        c.text for t in doc.tables for r in t.rows for c in r.cells
    )
    assert "PRIVATE-SECRET" not in text
    assert "trace-test" in text
    async with vw.world.mysql() as db:
        assert (await db.get(Task, report["task_id"])).status == "succeeded"


async def test_policy_restore_rebuilds_index_and_retains_file_versions(vw):
    from app.models.mysql_models import KBDocument
    from app.services.storage_service import get_storage_provider

    storage = get_storage_provider()
    old_path = storage.save_bytes("policies", "old.txt", "历史制度：培训完成后须进行复核。".encode())
    new_path = storage.save_bytes("policies", "new.txt", "新版制度：培训完成后须进行考核和复核。".encode())
    async with vw.world.mysql() as db:
        row = KBDocument(
            doc_title="制度历史",
            file_path=old_path,
            file_ext="txt",
            visibility_level="public",
            uploaded_by=2,
            index_status="ready",
        )
        db.add(row)
        first = await capture(db, "policy", row, 2)
        row.file_path = new_path
        await capture(db, "policy", row, 2)
        await db.commit()
        oid, vid = row.id, first.id
    data = (await vw.request(2, "GET", f"/versions?object_type=policy&object_id={oid}")).json()["data"]
    draft = await vw.request(
        2,
        "POST",
        f"/versions/{vid}/restore-drafts",
        json={"object_type": "policy", "reason": "恢复历史制度"},
        headers={"If-Match": f'"{data["row_version"]}"', "Idempotency-Key": "policy-restore"},
    )
    assert draft.status_code == 200, draft.text
    result = await vw.request(
        2,
        "POST",
        f"/versions/restore-drafts/{draft.json()['data']['task_id']}/apply",
        headers={"If-Match": f'"{data["row_version"]}"', "Idempotency-Key": "apply-policy"},
    )
    assert result.status_code == 200, result.text
    latest = (await vw.request(2, "GET", f"/versions?object_type=policy&object_id={oid}")).json()["data"]
    assert len(latest["items"]) == 3
    assert "file_path" not in latest["items"][0]["snapshot"]
    chunks = await vw.world.vectors.query("col_policy_chunks", filter=f"kb_doc_id == {oid}")
    assert chunks and "历史制度" in chunks[0]["chunk_text"]


async def test_activation_refuses_missing_policies_and_unbound_accounts(world):
    import pytest

    from app.core.exceptions import AppException
    from app.services.access.presets import verify_initialized_space

    async with world.mysql() as db:
        with pytest.raises(AppException):
            await verify_initialized_space(db)
