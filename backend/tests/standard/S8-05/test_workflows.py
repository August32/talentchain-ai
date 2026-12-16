import json
from contextlib import asynccontextmanager
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import func, select

from app.ai.dify_bridge import UncertainRun
from app.core.security import create_access_token, decode_access_token
from app.models.governance import Task, WorkflowVersion
from app.models.mysql_models import SkillComponent
from app.models.talent_history import ExecutionReceipt
from app.services.context import Context
from app.services.workflows import service
from app.services.workflows.definitions import CODES, definition_hash, expected


@pytest_asyncio.fixture
async def workflows(world, monkeypatch):
    ids = {code: str(uuid4()) for code in CODES}
    second = str(uuid4())
    async with world.mysql() as db:
        bindings = {
            ref: {
                "workflow_id": ref,
                "code": code,
                "base_url": "http://127.0.0.1:28088/v1",
                "api_key": "local-synthetic-only",
                "deterministic": True,
                "definition_hash": definition_hash(code),
            }
            for code, ref in ids.items()
        }
        bindings[second] = {**bindings[ids["talent_monthly"]], "workflow_id": second}
        db.add(
            SkillComponent(
                skill_code="skill_dify_m8",
                skill_name="合成本地流程",
                provider_type="dify",
                config_json={"workflow_bindings": bindings},
            )
        )
        await db.commit()
    calls = []

    async def run(binding, payload, user, started):
        calls.append(binding["workflow_id"])
        run_id = str(uuid4())
        await started(run_id)
        return {
            "id": run_id,
            "workflow_id": binding["workflow_id"],
            "total_tokens": 0,
            "status": "succeeded",
            "outputs": {"result": json.dumps(expected(payload), ensure_ascii=False)},
        }

    monkeypatch.setattr(service, "run_pinned", run)
    token = create_access_token(
        user_id=1,
        username="admin1",
        display_name="admin",
        role_code="admin",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]

    @asynccontextmanager
    async def context():
        async with world.mysql() as mysql, world.pg() as pg:
            yield Context(mysql, pg, decode_access_token(token))

    async def create(code="talent_monthly", ref=None):
        response = await world.request(
            "POST",
            "/workflows",
            role="admin",
            json={
                "code": code,
                "skill_code": "skill_dify_m8",
                "workflow_ref": ref or ids[code],
                "reason": "本地合成定义",
            },
        )
        assert response.status_code == 200, response.text
        return response.json()["data"]

    async def action(row, action, key=None, **extra):
        return await world.client.post(
            f"/api/v1/workflows/{row['id']}/actions",
            headers={"Authorization": "Bearer " + token, "Idempotency-Key": key or str(uuid4())},
            json={"action": action, "expected_version": row["version_no"], **extra},
        )

    return world, context, create, action, calls, ids, second


async def test_lifecycle_pinned_old_run_rollback_and_receipt(workflows):
    world, context, create, action, calls, ids, second = workflows
    row = await create()
    early = await action(row, "publish", confirmed=True)
    assert early.status_code == 409
    tested = await action(row, "test", key="test", scope={"metric": "structure"})
    assert tested.status_code == 200, tested.text
    tid = tested.json()["data"]["task_id"]
    async with context() as ctx:
        await service.execute(ctx, tid)
        await service.execute(ctx, tid)
    assert len(calls) == 1
    assert (await action(row, "publish", confirmed=False)).status_code == 400
    assert (await action(row, "publish", confirmed=True)).status_code == 200
    request = await action(row, "run", key="run", scope={"metric": "structure"})
    pending = request.json()["data"]["task_id"]
    assert (await action(row, "run", key="run", scope={"metric": "structure"})).json()["data"][
        "task_id"
    ] == pending
    assert (await action(row, "run", key="run", scope={"metric": "ladder"})).status_code == 409
    newer = await create(ref=second)
    test2 = (await action(newer, "test", scope={"metric": "structure"})).json()["data"]["task_id"]
    async with context() as ctx:
        await service.execute(ctx, test2)
    assert (await action(newer, "publish", confirmed=True)).status_code == 200
    assert (await action(newer, "rollback", target_version_id=row["id"], confirmed=True)).status_code == 200
    async with context() as ctx:
        await service.execute(ctx, pending)
        result = await service.run_view(ctx, pending)
    assert result.workflow_version_id == row["id"] and calls[-1] == ids["talent_monthly"]
    assert result.output["status"] == "draft" and result.output["requires_hitl"] is True
    async with world.pg() as pg:
        assert await pg.scalar(select(func.count()).select_from(ExecutionReceipt)) == 3
        receipts = (await pg.scalars(select(ExecutionReceipt))).all()
        assert all(len(r.result_ref) < 512 for r in receipts)
    assert (await action(row, "disable", confirmed=True)).status_code == 200
    assert (await action(row, "run", scope={"metric": "structure"})).status_code == 409
    assert (await world.request("GET", f"/workflows/runs/{pending}")).status_code == 403
    assert (
        await world.request(
            "POST", "/skills/skill_dify_m8/execute", role="admin", json={"inputs": {"private": "x"}}
        )
    ).status_code == 403
    catalog = (await world.request("GET", "/skills", role="admin")).json()["data"]
    assert "local-synthetic-only" not in json.dumps(catalog)


async def test_timeout_only_reconciles_and_rejects_output_writes(workflows, monkeypatch):
    world, context, create, action, calls, _, _ = workflows
    row = await create()

    async def uncertain(binding, payload, user, started):
        calls.append("sent")
        await started(str(uuid4()))
        raise UncertainRun()

    monkeypatch.setattr(service, "run_pinned", uncertain)
    response = await action(row, "test", scope={"metric": "structure"})
    tid = response.json()["data"]["task_id"]
    async with context() as ctx:
        await service.execute(ctx, tid)
        await service.execute(ctx, tid)
        assert (await service.run_view(ctx, tid)).status == "paused"
    assert calls == ["sent"]

    async def completed(binding, run_id):
        async with world.mysql() as db:
            task = await db.get(Task, tid)
            payload = task.plan["payload"]
        return {
            "id": run_id,
            "workflow_id": task.plan["workflow_ref"],
            "total_tokens": 0,
            "status": "succeeded",
            "outputs": {"result": json.dumps(expected(payload))},
        }

    monkeypatch.setattr(service, "reconcile_remote", completed)
    reconciled = await action(row, "reconcile", task_id=tid, key="reconcile")
    assert reconciled.status_code == 200, reconciled.text
    assert reconciled.json()["data"]["status"] == "succeeded" and calls == ["sent"]
    replay = await action(row, "reconcile", task_id=tid, key="reconcile")
    assert replay.status_code == 200


async def test_definitions_are_only_start_code_end_and_execute_locally():
    from pathlib import Path

    for code in CODES:
        data = json.loads(Path(service.__file__).with_name(code + ".yml").read_text(encoding="utf-8"))
        nodes = data["workflow"]["graph"]["nodes"]
        assert [n["data"]["type"] for n in nodes] == ["start", "code", "end"]
        namespace = {}
        exec(nodes[1]["data"]["code"], namespace)
        payload = {"code": code, "source_hash": "synthetic", "items": []}
        assert json.loads(namespace["main"](json.dumps(payload))["result"]) == expected(payload)


async def test_real_source_collection_training_policy_and_source_invalidation(workflows):
    import runpy
    from datetime import timedelta
    from pathlib import Path

    from app.models.governance import FileObject, PolicyChunk, PolicyVersion
    from app.models.mysql_models import KBDocument
    from app.models.pgsql_models import ChatMessage
    from app.models.records import utc_now

    world, context, create, action, calls, _, _ = workflows
    chain = runpy.run_path(str(Path(__file__).parents[1] / "S7-03" / "test_training_chain.py"))
    await chain["test_same_paper_retest_comparable_effects_without_succession_id"](world)
    training = await create("department_training")
    tested = await action(training, "test", talent_ids=[1])
    assert tested.status_code == 200, tested.text
    async with context() as ctx:
        tid = tested.json()["data"]["task_id"]
        await service.execute(ctx, tid)
        output = (await service.run_view(ctx, tid)).output
        assert output["requires_hitl"] and output["items"][0]["report_version"] >= 1
        assert "assessment_id" in output["items"][0]
    async with world.mysql() as db:
        file = FileObject(
            backend="local",
            object_key="policies/synthetic.txt",
            size_bytes=1,
            checksum="a" * 64,
            status="ready",
        )
        doc = KBDocument(
            doc_title="合成有效制度",
            file_path="policies/synthetic.txt",
            file_ext="txt",
            visibility_level="public",
            uploaded_by=1,
            index_status="ready",
        )
        db.add_all([file, doc])
        await db.flush()
        version = PolicyVersion(
            document_id=doc.id,
            version_no=1,
            file_id=file.id,
            scope={"type": "all"},
            visibility="public",
            status="active",
            valid_from=utc_now() - timedelta(days=1),
            operator_id=1,
            reason="synthetic",
            source="test",
            changes={},
            snapshot={},
            content_hash="b" * 64,
        )
        db.add(version)
        await db.flush()
        db.add(
            PolicyChunk(
                policy_version_id=version.id,
                depth=1,
                ordinal=0,
                title_path="培养",
                clause="第一条",
                locator={"page": 1},
                body="培养计划须经独立HR批准",
                content_hash="c" * 64,
                rule_version=1,
            )
        )
        await db.commit()
        policy_id = version.id
    policy = await create("policy_impact")
    test = await action(policy, "test", policy_version_ids=[policy_id])
    assert test.status_code == 200, test.text
    tid = test.json()["data"]["task_id"]
    async with context() as ctx:
        await service.execute(ctx, tid)
        output = (await service.run_view(ctx, tid)).output
        assert output["items"][0]["policy_version_id"] == policy_id
    async with world.mysql() as db:
        version = await db.get(PolicyVersion, policy_id)
        version.status, version.repealed_at = "retired", utc_now()
        await db.commit()
    response = await world.request("GET", f"/workflows/runs/{tid}", role="admin")
    assert response.status_code == 403
    async with world.pg() as pg:
        receipt = await pg.scalar(select(ExecutionReceipt).where(ExecutionReceipt.task_id == tid))
        message = await pg.get(ChatMessage, int(receipt.result_ref.split(":")[1]))
        assert message.content == ""
    assert len(calls) == 2


async def test_malformed_output_no_receipt_and_unknown_without_id_never_reposts(workflows, monkeypatch):
    world, context, create, action, calls, _, _ = workflows
    from app.core.exceptions import AppException

    row = await create()

    async def malformed(binding, payload, user, started):
        calls.append("bad")
        run_id = str(uuid4())
        await started(run_id)
        return {
            "id": run_id,
            "workflow_id": binding["workflow_id"],
            "total_tokens": 0,
            "status": "succeeded",
            "outputs": {"result": json.dumps({"status": "approved", "dispatch": True})},
        }

    monkeypatch.setattr(service, "run_pinned", malformed)
    response = await action(row, "test", scope={"metric": "structure"})
    tid = response.json()["data"]["task_id"]
    async with context() as ctx:
        with pytest.raises(AppException):
            await service.execute(ctx, tid)
    async with world.pg() as pg:
        assert await pg.scalar(select(func.count()).select_from(ExecutionReceipt)) == 0
    async with world.mysql() as db:
        assert (await db.get(Task, tid)).stage == "output_rejected"
        assert (await db.get(WorkflowVersion, row["id"])).test_status == "failed"

    async def missing_id(binding, payload, user, started):
        calls.append("uncertain")
        raise UncertainRun()

    monkeypatch.setattr(service, "run_pinned", missing_id)
    response = await action(row, "test", scope={"metric": "structure"})
    tid = response.json()["data"]["task_id"]
    async with context() as ctx:
        await service.execute(ctx, tid)
        await service.execute(ctx, tid)
        await service.reconcile(ctx, tid)
        view = await service.run_view(ctx, tid)
        assert view.status == "paused" and view.external_run_id is None
    assert calls == ["bad", "uncertain"]


async def test_bridge_pinned_stream_route_and_remote_id_capture(monkeypatch):
    import httpx

    from app.ai.dify_bridge import run_pinned

    workflow_id, run_id = str(uuid4()), str(uuid4())
    binding = {
        "workflow_id": workflow_id,
        "base_url": "http://127.0.0.1:28088/v1",
        "api_key": "synthetic-only",
        "deterministic": True,
    }
    seen = []

    def transport(request):
        assert str(request.url).endswith(f"/workflows/{workflow_id}/run")
        body = json.loads(request.content)
        assert body["response_mode"] == "streaming" and set(body["inputs"]) == {"payload"}
        frames = [
            {"event": "workflow_started", "workflow_run_id": run_id},
            {
                "event": "workflow_finished",
                "data": {
                    "id": run_id,
                    "workflow_id": workflow_id,
                    "status": "succeeded",
                    "outputs": {"result": "{}"},
                    "total_tokens": 0,
                },
            },
        ]
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            text="\n\n".join("data: " + json.dumps(f) for f in frames),
        )

    factory = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kwargs: factory(transport=httpx.MockTransport(transport), **kwargs)
    )

    async def started(value):
        seen.append(value)

    result = await run_pinned(
        binding, {"code": "talent_monthly", "items": [], "source_hash": "synthetic"}, 1, started
    )
    assert seen == [run_id] and result["workflow_id"] == workflow_id
