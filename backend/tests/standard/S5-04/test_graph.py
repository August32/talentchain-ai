from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.ai.graph import entity_key
from app.ai.graph.service import graph_correction, graph_paths
from app.models.talent_history import RelationEvidence
from app.schemas.knowledge import GraphCorrection, GraphEvidence, GraphPathsRequest


class Authority:
    hidden = set()

    async def node(self, kind, ident, as_of=None):
        if ident in self.hidden:
            return None
        return dict(key=entity_key(kind, ident), kind=kind, label=f"visible-{ident}", version=7)

    async def resolve(self, kind, ident, version=None, as_of=None):
        if ident in self.hidden or version != 7:
            return None
        return GraphEvidence(
            evidence_id=f"talent:{ident}:7",
            source_type="talent",
            source_id=ident,
            source_version=7,
            label="safe",
            snippet="safe",
            locator={"field": "safe"},
        )


async def rows(world):
    async with world.pg() as db:
        result = []
        for i in range(1, 4):
            row = RelationEvidence(
                relation_key=str(i) * 64,
                version_no=2,
                start_type="talent",
                start_id=i,
                end_type="talent",
                end_id=i + 1,
                relation_type="works_with",
                source_type="talent",
                source_id=i,
                source_version=7,
                nature="verified" if i < 3 else "inferred",
                confidence=0.8,
                valid_from=datetime(2020, 1, 1, tzinfo=UTC),
                review_status="approved",
                review_record={},
            )
            db.add(row)
            result.append(row)
        await db.commit()
        return result


def context(world):
    return SimpleNamespace(
        pg=SimpleNamespace(bind=world.pg.kw["bind"]),
        access=object(),
        policy_projection_namespace="standard_m0",
        recheck_access=AsyncMock(),
        user=SimpleNamespace(user_id=1),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("hops", [1, 2, 3])
async def test_paths_verify_all_hops_and_hide_entire_path(world, hops):
    evidence = await rows(world)
    ctx = context(world)
    auth = Authority()
    auth.hidden = set()
    candidate = dict(
        nodes=[{"key": entity_key("talent", i)} for i in range(1, hops + 2)],
        edges=[dict(key=r.relation_key, version=2) for r in evidence[:hops]],
    )
    adapter = SimpleNamespace(paths=AsyncMock(return_value=[candidate]))
    request = GraphPathsRequest(entity_key=entity_key("talent", 1), hops=hops)
    view = await graph_paths(ctx, request, adapter, auth)
    assert len(view.edges) == hops and len(view.nodes) == hops + 1
    if hops == 3:
        assert view.edges[-1].layer == "inference" and view.edges[-1].confidence == 0.8
    auth.hidden = {2}
    hidden = await graph_paths(ctx, request, adapter, auth)
    assert hidden.nodes == hidden.edges == hidden.paths == [] and hidden.limitation is None


@pytest.mark.asyncio
async def test_stale_graph_version_and_offline_are_not_valid_paths(world):
    evidence = await rows(world)
    ctx = context(world)
    adapter = SimpleNamespace(paths=AsyncMock(side_effect=RuntimeError("offline")))
    request = GraphPathsRequest(entity_key=entity_key("talent", 1))
    auth = Authority()
    auth.hidden = set()
    assert (await graph_paths(ctx, request, adapter, auth)).status == "unavailable"
    adapter.paths = AsyncMock(
        return_value=[
            dict(
                nodes=[{"key": entity_key("talent", 1)}, {"key": entity_key("talent", 2)}],
                edges=[dict(key=evidence[0].relation_key, version=1)],
            )
        ]
    )
    assert (await graph_paths(ctx, request, adapter, auth)).paths == []


@pytest.mark.asyncio
async def test_correction_requires_relation_version_and_verified_evidence(world):
    from app.core.exceptions import AppException

    evidence = await rows(world)
    ctx = context(world)
    auth = Authority()
    auth.hidden = set()
    body = GraphCorrection(
        relation_key=evidence[0].relation_key,
        expected_version=2,
        reason="synthetic",
        evidence_ids=["talent:1:7"],
    )
    receipt = await graph_correction(ctx, body, auth)
    assert receipt.version_no == 2
    assert (await graph_correction(ctx, body, auth)) == receipt
    with pytest.raises(AppException):
        await graph_correction(ctx, body.model_copy(update={"expected_version": 7}), auth)
    with pytest.raises(AppException):
        await graph_correction(ctx, body.model_copy(update={"reason": "overwrite"}), auth)


@pytest.mark.asyncio
async def test_worker_failure_compensates_and_retry_is_idempotent(world, monkeypatch):
    from app.models.governance import Task
    from app.schemas.knowledge import GraphSyncRequest
    from app.workers import graph

    evidence = await rows(world)
    async with world.mysql() as my, world.pg() as pg:
        ctx = SimpleNamespace(
            mysql=my,
            pg=pg,
            access=SimpleNamespace(space="m0"),
            policy_projection_namespace="standard_m0",
            user=SimpleNamespace(user_id=1, auth_epoch=1),
        )
        auth = Authority()
        auth.hidden = set()
        monkeypatch.setattr(graph, "authorize_operations", AsyncMock())
        monkeypatch.setattr(graph, "GraphAuthority", lambda c: auth)
        request = GraphSyncRequest(relation_ids=[evidence[0].id])
        receipt = await graph.enqueue(ctx, request, "same-key")
        assert (await graph.enqueue(ctx, request, "same-key")).task_id == receipt.task_id
        adapter = SimpleNamespace(
            publish=AsyncMock(side_effect=RuntimeError("private secret")), delete=AsyncMock()
        )
        with pytest.raises(RuntimeError):
            await graph.execute(ctx, receipt.task_id, adapter, auth)
        await my.rollback()
        task = await my.get(Task, receipt.task_id, populate_existing=True)
        assert task.status == "failed" and task.error_code == "graph_sync_failed"
        state = await graph.sync_state(my, evidence[0].id)
        assert state.status == "failed" and state.failures == 1
        adapter.publish.side_effect = None
        await graph.execute(ctx, receipt.task_id, adapter, auth)
        await graph.execute(ctx, receipt.task_id, adapter, auth)
        assert adapter.publish.await_count == 2
        await my.rollback()
        task = await my.get(Task, receipt.task_id, populate_existing=True)
        assert task.status == "succeeded"


@pytest.mark.asyncio
async def test_admin_without_safe_name_projection_cannot_resolve_talent(world, monkeypatch):
    from app.ai.graph.authority import GraphAuthority

    fake = SimpleNamespace(
        user=SimpleNamespace(role_code="admin"), admin=True, authorize=AsyncMock(), ref=lambda row: None
    )
    fake.refresh = AsyncMock(return_value=fake)
    monkeypatch.setattr("app.ai.graph.authority.AccessService", lambda *a: fake)
    async with world.mysql() as my, world.pg() as pg:
        ctx = SimpleNamespace(mysql=my, pg=pg, access=SimpleNamespace(space="m0"), user=SimpleNamespace())
        assert await GraphAuthority(ctx).resolve("talent", 1) is None


@pytest.mark.asyncio
async def test_source_expiry_immediately_hides_projected_path(world):
    evidence = await rows(world)
    ctx = context(world)
    auth = Authority()
    auth.hidden = set()
    adapter = SimpleNamespace(
        paths=AsyncMock(
            return_value=[
                dict(
                    nodes=[{"key": entity_key("talent", 1)}, {"key": entity_key("talent", 2)}],
                    edges=[dict(key=evidence[0].relation_key, version=2)],
                )
            ]
        )
    )
    request = GraphPathsRequest(entity_key=entity_key("talent", 1))
    assert (await graph_paths(ctx, request, adapter, auth)).paths
    async with world.pg() as db:
        row = await db.get(RelationEvidence, evidence[0].id)
        row.valid_to = datetime(2021, 1, 1, tzinfo=UTC)
        await db.commit()
    result = await graph_paths(ctx, request, adapter, auth)
    assert result.nodes == result.edges == result.paths == []


@pytest.mark.asyncio
async def test_global_label_projection_rejects_scoped_deny(world, monkeypatch):
    from app.ai.graph.authority import GraphAuthority
    from app.core.exceptions import AppException
    from app.models.governance import Role, RoleRule

    async with world.mysql() as my, world.pg() as pg:
        role = Role(code="graph_test", is_preset=False, status="active")
        my.add(role)
        await my.flush()
        my.add(
            RoleRule(
                role_id=role.id,
                resource="position_matching",
                action="read",
                effect="deny",
                scope_type="dept",
            )
        )
        await my.commit()
        fake = SimpleNamespace(
            user=SimpleNamespace(role_code="hr"),
            admin=False,
            roles={role.id: role},
            bindings={role.id: SimpleNamespace(scope_type="all")},
            authorize=AsyncMock(),
        )
        fake.refresh = AsyncMock(return_value=fake)
        monkeypatch.setattr("app.ai.graph.authority.AccessService", lambda *a: fake)
        ctx = SimpleNamespace(mysql=my, pg=pg, access=SimpleNamespace(space="m0"), user=SimpleNamespace())
        with pytest.raises(AppException):
            await GraphAuthority(ctx).resolve("department", 1)
        fake.authorize.assert_not_awaited()


def test_router_exposes_typed_graph_contracts():
    from fastapi import FastAPI

    from app.api.v1.graph import router

    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    spec = app.openapi()
    assert len(spec["paths"]) == 6
    assert "GraphPathsView" in str(spec["paths"]["/api/v1/graph/paths"]["post"]["responses"])
    assert spec["paths"]["/api/v1/graph/rebuilds"]["post"]["requestBody"]["required"]


@pytest.mark.asyncio
@pytest.mark.parametrize("hops", [1, 2, 3])
@pytest.mark.parametrize("change", ["source_deleted", "relation_replaced"])
async def test_each_hop_rejects_deleted_source_or_replaced_relation(world, hops, change):
    evidence = await rows(world)
    ctx = context(world)
    auth = Authority()
    auth.hidden = set()
    adapter = SimpleNamespace(
        paths=AsyncMock(
            return_value=[
                dict(
                    nodes=[{"key": entity_key("talent", i)} for i in range(1, hops + 2)],
                    edges=[dict(key=r.relation_key, version=2) for r in evidence[:hops]],
                )
            ]
        )
    )
    request = GraphPathsRequest(entity_key=entity_key("talent", 1), hops=hops)
    assert (await graph_paths(ctx, request, adapter, auth)).paths
    if change == "source_deleted":
        auth.resolve = AsyncMock(return_value=None)
    else:
        async with world.pg() as db:
            row = await db.get(RelationEvidence, evidence[hops - 1].id)
            row.version_no = 3
            await db.commit()
    view = await graph_paths(ctx, request, adapter, auth)
    assert view.nodes == view.edges == view.paths == []


@pytest.mark.asyncio
async def test_search_q_and_kind_reach_server_authority(monkeypatch):
    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    from app.api.v1 import graph
    from app.services.context import get_context

    app = FastAPI()
    app.include_router(graph.router)
    ctx = object()
    app.dependency_overrides[get_context] = lambda: ctx
    search = AsyncMock(return_value=[])
    monkeypatch.setattr(graph, "graph_entities", search)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/graph/entities", params={"q": "name", "kind": "skill", "limit": 5})
        assert response.status_code == 200
    search.assert_awaited_once_with(ctx, "name", 5, "skill")


@pytest.mark.asyncio
async def test_rebuild_cleans_deleted_sources_and_enumerates_past_first_page(world, monkeypatch):
    from app.models.governance import Task
    from app.schemas.knowledge import GraphSyncRequest
    from app.workers import graph

    await rows(world)
    async with world.pg() as pg:
        for i in range(4, 205):
            pg.add(
                RelationEvidence(
                    relation_key=f"{i:064x}",
                    version_no=1,
                    start_type="talent",
                    start_id=1,
                    end_type="talent",
                    end_id=2,
                    relation_type="works_with",
                    source_type="talent",
                    source_id=1,
                    source_version=7,
                    nature="verified",
                    confidence=1,
                    valid_from=datetime(2020, 1, 1, tzinfo=UTC),
                    review_status="approved",
                    review_record={},
                )
            )
        await pg.commit()
    async with world.mysql() as my, world.pg() as pg:
        ctx = SimpleNamespace(
            mysql=my,
            pg=pg,
            access=SimpleNamespace(space="m0"),
            policy_projection_namespace="standard_m0",
            user=SimpleNamespace(user_id=1, auth_epoch=1),
        )
        auth = Authority()
        auth.hidden = set()
        auth.resolve = AsyncMock(return_value=None)
        monkeypatch.setattr(graph, "authorize_operations", AsyncMock())
        monkeypatch.setattr(graph, "GraphAuthority", lambda c: auth)
        receipt = await graph.enqueue(ctx, GraphSyncRequest(mode="rebuild"), "cleanup")
        task = await my.get(Task, receipt.task_id)
        assert len(task.plan["items"]) == 204
        assert all(i["cleanup"] for i in task.plan["items"])
        # Execute a small planned cleanup page; full pagination is tested above.
        task.plan = {**task.plan, "items": task.plan["items"][:1]}
        await my.commit()
        adapter = SimpleNamespace(publish=AsyncMock(), delete=AsyncMock())
        await graph.execute(ctx, receipt.task_id, adapter, auth)
        adapter.delete.assert_awaited_once()
        adapter.publish.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["experience", "certificate", "assessment", "training", "level_history"])
async def test_owned_source_types_check_version_parent_and_safe_fields(world, monkeypatch, kind):
    from datetime import date

    from app.ai.graph.authority import GraphAuthority
    from app.core.exceptions import AppException, ErrorCode
    from app.models.pgsql_models import AssessmentTask, TalentArchive, TrainingPlan
    from app.models.talent_history import CareerEvent, Certificate

    async with world.mysql() as my, world.pg() as pg:
        owner = await pg.get(TalentArchive, 1)
        owner.work_experiences = [{"company": "synthetic", "job_title": "engineer"}]
        if kind == "experience":
            item = owner
        elif kind == "certificate":
            item = Certificate(talent_id=1, name="PRIVATE NAME", valid_from=date(2020, 1, 1))
        elif kind == "assessment":
            item = AssessmentTask(
                talent_id=1, job_id=1, paper_title="PRIVATE NAME", questions_snapshot=[], status="draft"
            )
        elif kind == "training":
            item = TrainingPlan(
                talent_id=1,
                plan_title="PRIVATE NAME",
                weakness_diagnosis=[],
                course_items_json=[],
                status="draft",
            )
        else:
            item = CareerEvent(
                talent_id=1,
                event_type="level_change",
                before_snapshot={"talent_level": "L1", "secret": "PRIVATE NAME"},
                after_snapshot={"talent_level": "L2"},
                occurred_at=datetime(2020, 1, 1, tzinfo=UTC),
            )
        pg.add(item)
        await pg.commit()
        fake = SimpleNamespace(
            user=SimpleNamespace(role_code="hr"),
            admin=False,
            authorize=AsyncMock(),
            ref=lambda row: None,
            mask_values=AsyncMock(return_value={"work_experiences": [{"company": "synthetic"}]}),
        )
        fake.refresh = AsyncMock(return_value=fake)
        monkeypatch.setattr("app.ai.graph.authority.AccessService", lambda *a: fake)
        ctx = SimpleNamespace(mysql=my, pg=pg, access=SimpleNamespace(space="m0"), user=SimpleNamespace())
        auth = GraphAuthority(ctx)
        version = getattr(item, "row_version", 1)
        view = await auth.resolve(kind, item.id, version)
        assert view is not None and "PRIVATE NAME" not in view.snippet
        assert await auth.resolve(kind, item.id, version + 1) is None
        fake.authorize.side_effect = AppException(ErrorCode.FORBIDDEN)
        with pytest.raises(AppException):
            await auth.resolve(kind, item.id, version)
        fake.authorize.side_effect = None
        owner.deleted_at = datetime.now(UTC)
        await pg.commit()
        assert await auth.resolve(kind, item.id, version) is None


@pytest.mark.asyncio
async def test_real_worker_context_resolver_validates_identity_and_missing_tasks(world, monkeypatch):
    from app.core.exceptions import AppException
    from app.models.governance import AuthEpoch, Role, Task, UserRoleBinding
    from app.workers.graph import __main__ as entry

    async with world.mysql() as db:
        role = Role(code="graph_resolver", status="active", is_preset=False)
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=1, role_id=role.id, scope_type="all"))
        epoch = await db.get(AuthEpoch, 1)
        if epoch is None:
            db.add(AuthEpoch(user_id=1, epoch=1))
        task = Task(
            task_key="resolver-test",
            task_type="graph_sync",
            actor_id=1,
            auth_epoch=1,
            plan={},
            stage="queued",
            status="queued",
            progress=0,
            attempts=0,
            lease_no=0,
        )
        db.add(task)
        await db.commit()
        task_id = task.id

    async def mysql():
        async with world.mysql() as db:
            yield db

    async def pgsql():
        async with world.pg() as db:
            yield db

    monkeypatch.setattr(entry, "get_mysql_db", mysql)
    monkeypatch.setattr(entry, "get_pg_db", pgsql)
    async with entry.resolve(task_id) as ctx:
        assert ctx.user.exp == 0 and ctx.user.auth_epoch == 1 and ctx.user.user_id == 1
    with pytest.raises(AppException):
        async with entry.resolve(999999):
            pass
    async with world.mysql() as db:
        epoch = await db.get(AuthEpoch, 1)
        epoch.epoch = 2
        await db.commit()
    with pytest.raises(AppException):
        async with entry.resolve(task_id):
            pass


@pytest.mark.asyncio
async def test_worker_startup_rejects_unready_migrations(monkeypatch):
    from app.workers.graph import __main__ as entry

    monkeypatch.setattr(entry.st, "validate", lambda settings: None)
    marker = AsyncMock()
    monkeypatch.setattr(entry.st, "check", marker)
    monkeypatch.setattr(
        entry,
        "migration_status",
        AsyncMock(return_value={"mysql": {"ready": True}, "pgsql": {"ready": False}}),
    )
    with pytest.raises(RuntimeError, match="requires ready"):
        await entry.startup()
    marker.assert_awaited_once()


@pytest.mark.asyncio
async def test_nonadmin_hidden_name_and_oversize_experience_are_not_projected(world, monkeypatch):
    from app.ai.graph.authority import GraphAuthority

    fake = SimpleNamespace(
        user=SimpleNamespace(role_code="hr"),
        admin=False,
        authorize=AsyncMock(),
        ref=lambda row: None,
        mask_values=AsyncMock(return_value={"full_name": None}),
    )
    fake.refresh = AsyncMock(return_value=fake)
    monkeypatch.setattr("app.ai.graph.authority.AccessService", lambda *args: fake)
    async with world.mysql() as my, world.pg() as pg:
        ctx = SimpleNamespace(mysql=my, pg=pg, access=SimpleNamespace(space="m0"), user=SimpleNamespace())
        authority = GraphAuthority(ctx)
        assert await authority.resolve("talent", 1) is None
        fake.mask_values.return_value = {"work_experiences": [{"description": "x" * 9000}]}
        assert await authority.resolve("experience", 1) is None


@pytest.mark.asyncio
async def test_real_position_authority_uses_department_ref_without_talent_attributes(world):
    from sqlalchemy import select

    from app.ai.graph.authority import GraphAuthority
    from app.core.security import CurrentUser
    from app.models.governance import AuthEpoch, Role, RoleRule, UserRoleBinding
    from app.models.mysql_models import Position, User

    async with world.mysql() as my, world.pg() as pg:
        user = await my.get(User, 2)
        epoch = await my.scalar(select(AuthEpoch).where(AuthEpoch.user_id == user.id))
        if epoch is None:
            epoch = AuthEpoch(user_id=user.id, epoch=1)
            my.add(epoch)
        role = Role(code="graph_position_read", is_preset=False, status="active")
        my.add(role)
        await my.flush()
        my.add_all(
            [
                UserRoleBinding(user_id=user.id, role_id=role.id, scope_type="all"),
                RoleRule(
                    role_id=role.id,
                    resource="position_matching",
                    action="read",
                    effect="allow",
                    scope_type="all",
                ),
            ]
        )
        row = Position(dept_id=1, job_name="synthetic position", jd_raw_text="synthetic")
        my.add(row)
        await my.commit()
        identity = CurrentUser(
            user_id=user.id,
            username=user.username,
            display_name=user.display_name,
            role_code=user.role_code,
            dept_id=user.dept_id,
            data_scope=user.data_scope,
            auth_epoch=epoch.epoch,
            exp=0,
            jti="test-position-authority",
        )
        ctx = SimpleNamespace(mysql=my, pg=pg, access=SimpleNamespace(space="m0"), user=identity)
        evidence = await GraphAuthority(ctx).resolve("position", row.id, row.row_version)
        assert evidence is not None and evidence.label == row.job_name
        assert evidence.source_type == "position" and evidence.source_id == row.id
        assert not hasattr(row, "user_id")
        assert await GraphAuthority(ctx).resolve("position", row.id, row.row_version + 1) is None


@pytest.mark.asyncio
async def test_graph_stream_stateless_meta_precedes_delta_and_done(monkeypatch):
    import json

    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    from app.api.v1 import graph
    from app.schemas.knowledge import GraphPathsView
    from app.services.context import get_context

    app = FastAPI()
    app.include_router(graph.router)
    app.dependency_overrides[get_context] = lambda: object()

    @app.middleware("http")
    async def request_id(request, call_next):
        request.state.request_id = "actual-graph-request"
        return await call_next(request)

    monkeypatch.setattr(
        graph,
        "graph_paths",
        AsyncMock(return_value=GraphPathsView(status="verified", nodes=[], edges=[], paths=[])),
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post(
            "/graph/stream", json={"entity_key": "standard_m0:skill:1", "question": "查询关系"}
        )
    frames = [frame.splitlines() for frame in response.text.strip().split("\n\n")]
    assert [frame[0] for frame in frames] == ["event: meta", "event: delta", "event: done"]
    meta = json.loads(frames[0][1].removeprefix("data: "))
    assert meta == {
        "mode": "stateless",
        "session_id": None,
        "message_id": None,
        "request_id": "actual-graph-request",
    }
