"""Graph views reconstructed from current ORM evidence, never graph properties."""

import re
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.graph.adapter import GraphAdapter
from app.ai.graph.authority import GraphAuthority, active, aware
from app.ai.milvus_init import STANDARD_SPACE
from app.core.exceptions import AppException, ErrorCode
from app.models.talent_history import RelationEvidence
from app.schemas.knowledge import GraphEdge, GraphNode, GraphPathsView


def scoped(ctx):
    if ctx.access is None:
        raise AppException(ErrorCode.FORBIDDEN)
    if getattr(ctx, "policy_projection_namespace", None) != STANDARD_SPACE:
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "图谱空间尚未就绪")


def parse_key(key):
    match = re.fullmatch(r"(?:standard_m0:)?([a-z][a-z0-9_]{0,63}):([1-9][0-9]*)", key)
    if not match:
        raise AppException(ErrorCode.INVALID_PARAMS)
    return match[1], int(match[2])


async def current_relation(ctx, key, as_of=None, lock=False, db=None):
    at = aware(as_of or datetime.now(UTC))
    statement = (
        select(RelationEvidence)
        .where(RelationEvidence.relation_key == key, RelationEvidence.valid_from <= at)
        .order_by(RelationEvidence.version_no.desc())
        .limit(1)
    )
    if lock:
        statement = statement.with_for_update()
    if db is not None:
        return await db.scalar(statement)
    async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg:
        return await pg.scalar(statement)


async def edge_view(ctx, row, authority, as_of=None, *, sessions=None):
    at = aware(as_of or datetime.now(UTC))
    if row is None or not active(row, at) or row.review_status not in ("approved", "verified", "accepted"):
        return None
    if sessions is not None and isinstance(authority, GraphAuthority):
        start = await authority.node(row.start_type, row.start_id, as_of, sessions=sessions)
        end = await authority.node(row.end_type, row.end_id, as_of, sessions=sessions)
        evidence = await authority.resolve(
            row.source_type, row.source_id, row.source_version, as_of, sessions=sessions
        )
    else:
        start = await authority.node(row.start_type, row.start_id, as_of)
        end = await authority.node(row.end_type, row.end_id, as_of)
        evidence = await authority.resolve(row.source_type, row.source_id, row.source_version, as_of)
    if start is None or end is None or evidence is None:
        return None
    if row.source_type == "talent_skill" and (
        row.start_type != "talent" or row.start_id != evidence.locator.get("talent_id")
        or row.end_type != "skill" or row.end_id != evidence.locator.get("target_tag_id")
    ):
        return None
    edge = GraphEdge(
        key=row.relation_key,
        start=start["key"],
        end=end["key"],
        kind=row.relation_type,
        layer="fact" if row.nature == "verified" else "inference",
        relation_version=row.version_no,
        evidence=[evidence],
        confidence=float(row.confidence) if row.nature == "inferred" else None,
        source_type=row.source_type,
        source_id=row.source_id,
        source_version=row.source_version,
    )
    return edge, start, end


async def graph_paths(ctx, request, adapter=None, authority=None):
    scoped(ctx)
    await ctx.recheck_access()
    kind, ident = parse_key(request.entity_key)
    canonical_key = f"{STANDARD_SPACE}:{kind}:{ident}"
    authority = authority or GraphAuthority(ctx)
    adapter = adapter or GraphAdapter()
    try:
        if await authority.node(kind, ident, request.as_of) is None:
            return GraphPathsView(status="verified", nodes=[], edges=[], paths=[])
        candidates = await adapter.paths(canonical_key, request.hops, request.relation_types)
    except AppException as exc:
        if exc.code == ErrorCode.FORBIDDEN:
            return GraphPathsView(status="verified", nodes=[], edges=[], paths=[])
        return GraphPathsView(
            status="unavailable", nodes=[], edges=[], paths=[], limitation="图谱服务暂不可用"
        )
    except Exception:
        return GraphPathsView(
            status="unavailable", nodes=[], edges=[], paths=[], limitation="图谱服务暂不可用"
        )
    from app.services.access.engine import AccessService

    nodes, edges, paths = {}, {}, []
    use_shared = (
        isinstance(authority, GraphAuthority)
        and getattr(ctx, "mysql", None) is not None
        and getattr(ctx, "pg", None) is not None
    )
    if use_shared:
        async with (
            AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as my1,
            AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg1,
        ):
            access1 = await AccessService(my1, pg1, ctx.user, ctx.access.space).refresh()
            shared1 = (my1, pg1, access1)
            edge_cache = {}
            valid_paths = []
            for candidate in candidates[:200]:
                path_nodes, path_edges = {}, {}
                chain = [n.get("key") for n in candidate.get("nodes", [])]
                projected = candidate.get("edges", [])
                if (
                    not chain
                    or chain[0] not in (request.entity_key, canonical_key)
                    or len(projected) != len(chain) - 1
                    or not 1 <= len(projected) <= request.hops
                ):
                    continue
                try:
                    for i, item in enumerate(projected):
                        ckey = (item.get("key"), item.get("version"))
                        if ckey not in edge_cache:
                            row = await current_relation(ctx, item.get("key"), request.as_of, db=pg1)
                            if row is None or row.version_no != item.get("version"):
                                edge_cache[ckey] = None
                            else:
                                edge_cache[ckey] = await edge_view(
                                    ctx, row, authority, request.as_of, sessions=shared1
                                )
                        verified = edge_cache[ckey]
                        if verified is None:
                            break
                        edge, start, end = verified
                        if {edge.start, edge.end} != {chain[i], chain[i + 1]} or (
                            request.relation_types and edge.kind not in request.relation_types
                        ):
                            break
                        path_nodes.update({start["key"]: start, end["key"]: end})
                        path_edges[edge.key] = edge
                    else:
                        valid_paths.append((chain, path_nodes, path_edges))
                except AppException as exc:
                    if exc.code != ErrorCode.FORBIDDEN:
                        raise
                    continue
        if valid_paths:
            async with (
                AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as my2,
                AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg2,
            ):
                access2 = await AccessService(my2, pg2, ctx.user, ctx.access.space).refresh()
                shared2 = (my2, pg2, access2)
                rechecked = {}
                for chain, path_nodes, path_edges in valid_paths:
                    try:
                        for key, expected in path_edges.items():
                            if key not in rechecked:
                                fresh = await current_relation(ctx, key, request.as_of, db=pg2)
                                rechecked[key] = await edge_view(
                                    ctx, fresh, authority, request.as_of, sessions=shared2
                                )
                            verified = rechecked[key]
                            if verified is None or verified[0] != expected:
                                break
                        else:
                            nodes.update(path_nodes)
                            edges.update(path_edges)
                            if chain not in paths:
                                paths.append(chain)
                    except AppException as exc:
                        if exc.code != ErrorCode.FORBIDDEN:
                            raise
                        continue
    else:
        for candidate in candidates[:200]:
            path_nodes, path_edges = {}, {}
            chain = [n.get("key") for n in candidate.get("nodes", [])]
            projected = candidate.get("edges", [])
            if (
                not chain
                or chain[0] not in (request.entity_key, canonical_key)
                or len(projected) != len(chain) - 1
                or not 1 <= len(projected) <= request.hops
            ):
                continue
            try:
                for i, item in enumerate(projected):
                    row = await current_relation(ctx, item.get("key"), request.as_of)
                    if row is None or row.version_no != item.get("version"):
                        break
                    verified = await edge_view(ctx, row, authority, request.as_of)
                    if verified is None:
                        break
                    edge, start, end = verified
                    if {edge.start, edge.end} != {chain[i], chain[i + 1]} or (
                        request.relation_types and edge.kind not in request.relation_types
                    ):
                        break
                    path_nodes.update({start["key"]: start, end["key"]: end})
                    path_edges[edge.key] = edge
                else:
                    # Re-read every relation and source after all external graph waits.
                    for key in path_edges:
                        fresh = await current_relation(ctx, key, request.as_of)
                        verified = await edge_view(ctx, fresh, authority, request.as_of)
                        if verified is None or verified[0] != path_edges[key]:
                            break
                    else:
                        nodes.update(path_nodes)
                        edges.update(path_edges)
                        if chain not in paths:
                            paths.append(chain)
            except AppException as exc:
                if exc.code != ErrorCode.FORBIDDEN:
                    raise
                # Entire path is hidden; no hidden counts, labels, or partial neighbors.
                continue
    await ctx.recheck_access()
    return GraphPathsView(
        status="verified",
        nodes=[GraphNode(**{k: v for k, v in n.items() if k != "version"}) for n in nodes.values()],
        edges=list(edges.values()),
        paths=paths,
    )


async def graph_entities(ctx, query="", limit=30, wanted_kind=""):
    from app.models.mysql_models import Department, Position, TrainingCourse
    from app.models.pgsql_models import TalentArchive
    from app.models.talent_history import Project, SkillTag

    scoped(ctx)
    await ctx.recheck_access()
    if not 1 <= limit <= 50 or len(query) > 100:
        raise AppException(ErrorCode.INVALID_PARAMS)
    authority = GraphAuthority(ctx)
    items = []
    tables = [
        ("department", Department, "dept_name", ctx.mysql.bind),
        ("position", Position, "job_name", ctx.mysql.bind),
        ("talent", TalentArchive, "full_name", ctx.pg.bind),
        ("project", Project, "name", ctx.pg.bind),
        ("skill", SkillTag, "canonical_name", ctx.pg.bind),
        ("course", TrainingCourse, "course_title", ctx.mysql.bind),
    ]
    from app.models.governance import PolicyVersion
    from app.models.pgsql_models import AssessmentTask, TrainingPlan
    from app.models.talent_history import CareerEvent, Certificate

    tables.extend(
        [
            ("policy_version", PolicyVersion, None, ctx.mysql.bind),
            ("experience", TalentArchive, None, ctx.pg.bind),
            ("certificate", Certificate, None, ctx.pg.bind),
            ("assessment", AssessmentTask, None, ctx.pg.bind),
            ("training", TrainingPlan, None, ctx.pg.bind),
            ("level_history", CareerEvent, None, ctx.pg.bind),
        ]
    )
    if wanted_kind == "policy":
        wanted_kind = "policy_version"
    if wanted_kind and wanted_kind not in {t[0] for t in tables}:
        raise AppException(ErrorCode.INVALID_PARAMS)
    from app.services.access.engine import AccessService

    async with (
        AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as my,
        AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg,
    ):
        access = await AccessService(my, pg, ctx.user, ctx.access.space).refresh()
        shared = (my, pg, access)
        for kind, model, field, bind in tables:
            if wanted_kind and kind != wanted_kind:
                continue
            db = my if bind is ctx.mysql.bind else pg
            statement = select(model.id).order_by(model.id).limit(200)
            if field is not None:
                statement = statement.where(getattr(model, field).contains(query, autoescape=True))
            ids = (await db.scalars(statement)).all()
            for ident in ids:
                try:
                    node = await authority.node(kind, ident, sessions=shared)
                except AppException as exc:
                    if exc.code == ErrorCode.FORBIDDEN:
                        continue
                    raise
                if node and (field is not None or query in node["label"]):
                    items.append(GraphNode(key=node["key"], kind=kind, label=node["label"]))
                if len(items) >= limit:
                    await ctx.recheck_access()
                    return items
    await ctx.recheck_access()
    return items


async def graph_correction(ctx, body, authority=None):
    from app.schemas.knowledge import GraphCorrectionReceipt

    scoped(ctx)
    await ctx.recheck_access()
    authority = authority or GraphAuthority(ctx)
    async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg:
        row = await current_relation(ctx, body.relation_key, lock=True, db=pg)
        if row is None or row.version_no != body.expected_version:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        view = await edge_view(ctx, row, authority)
        if view is None or not set(body.evidence_ids) <= {e.evidence_id for e in view[0].evidence}:
            raise AppException(ErrorCode.FORBIDDEN)
        proposal = dict(
            status="pending",
            requested_by=ctx.user.user_id,
            reason=body.reason,
            evidence_ids=sorted(set(body.evidence_ids)),
        )
        existing = row.correction or {}
        pending = existing.get("pending")
        if pending and pending != proposal:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        if not pending:
            row.correction = {"history": existing.get("history", []), "pending": proposal}
            await pg.commit()
        return GraphCorrectionReceipt(relation_key=row.relation_key, version_no=row.version_no)


async def graph_sync(ctx):
    from app.models.governance import Task
    from app.schemas.knowledge import GraphSyncStateView, GraphSyncView
    from app.workers.graph import KIND, authorize_operations, sync_state

    await authorize_operations(ctx, "read")
    authority = GraphAuthority(ctx)
    async with (
        AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as my,
        AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg,
    ):
        rows = (await pg.scalars(select(RelationEvidence).order_by(RelationEvidence.id).limit(200))).all()
        task = await my.scalar(
            select(Task)
            .where(Task.task_type == KIND, Task.actor_id == ctx.user.user_id)
            .order_by(Task.id.desc())
            .limit(1)
        )
        from app.services.access.engine import AccessService

        task_item_ids = {i["id"] for i in (task.plan or {}).get("items", [])} if task else set()
        access = await AccessService(my, pg, ctx.user, ctx.access.space).refresh()
        shared = (my, pg, access)
        items = []
        for row in rows:
            try:
                if await edge_view(ctx, row, authority, sessions=shared) is None:
                    continue
            except AppException as exc:
                if exc.code == ErrorCode.FORBIDDEN:
                    continue
                raise
            state = await sync_state(my, row.id)
            items.append(
                GraphSyncStateView(
                    relation_id=row.id,
                    source_version=row.source_version,
                    status=state.status if state else "missing",
                    watermark=state.watermark if state else None,
                    failures=state.failures if state else 0,
                    task_id=task.id if task and row.id in task_item_ids else None,
                )
            )
    return GraphSyncView(items=items)
