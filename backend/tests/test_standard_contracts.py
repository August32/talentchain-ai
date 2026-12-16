"""Lite wire baseline captured from 7b53189 before registering any Standard routes."""

import json
import re
from copy import deepcopy
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.core.contracts import Intent, check_version
from app.core.exceptions import DEFAULT_ERROR_MESSAGES, AppException, ErrorCode
from app.main import app
from app.models import HITLApproval
from app.schemas.responses import EVENTS
from app.schemas.standard import ReviewDecision, TaskDetails
from app.services.chat_service import event

FIXTURE = Path(__file__).parent / "lite_contract.json"
TYPES = FIXTURE.parents[2] / "frontend/src/types"


def signature(spec):
    operations = {}
    for path, methods in spec["paths"].items():
        for verb, op in methods.items():
            key = verb.upper() + " " + path
            body = op.get("requestBody", {})
            fields = {}
            for mime, d in body.get("content", {}).items():
                ref = d["schema"].get("$ref", "").split("/")[-1]
                model = spec["components"]["schemas"].get(ref, {})
                fields[mime] = [ref, sorted(model.get("required", [])), sorted(model.get("properties", {}))]
            operations[key] = {
                "params": sorted(
                    [p["in"], p["name"], p.get("required", False)] for p in op.get("parameters", [])
                ),
                "body_required": body.get("required", False),
                "body": fields,
            }
    return operations


def test_lite_operations():
    spec = app.openapi()
    baseline = json.loads(FIXTURE.read_text(encoding="utf8"))
    assert len(baseline) == 64
    from app.schemas.access_contract import ACCESS_ENDPOINTS
    from app.schemas.m3_contract import M3_ENDPOINTS

    current = signature(spec)
    assert set(current) - set(baseline) == {f"{m} /api/v1{p}" for m, p, *_ in ACCESS_ENDPOINTS} | {
        f"{m} /api/v1{p}" for m, p in M3_ENDPOINTS
    } | {
        "GET /api/v1/capabilities",
        "GET /api/v1/eval/datasets",
        "GET /api/v1/eval/runs",
        "POST /api/v1/eval/runs",
        "GET /api/v1/eval/runs/{id}",
        "POST /api/v1/eval/runs/{id}/actions",
        "GET /api/v1/admin/prompts",
        "POST /api/v1/admin/prompts",
        "POST /api/v1/mcp",
        "GET /api/v1/workflows",
        "POST /api/v1/workflows",
        "POST /api/v1/workflows/{id}/actions",
        "GET /api/v1/workflows/runs/{task_id}",
        "GET /api/v1/assistant/briefings",
        "POST /api/v1/mcp/call",
        "GET /api/v1/dashboard/metrics",
        "POST /api/v1/ask-data/exports",
        "GET /api/v1/ask-data/exports/{task_id}/download",
        "GET /api/v1/questions",
        "POST /api/v1/questions",
        "PUT /api/v1/questions/{id}",
        "POST /api/v1/papers",
        "GET /api/v1/papers/{id}",
        "GET /api/v1/assessments/{id}/session",
        "PUT /api/v1/assessments/{id}/answers",
        "GET /api/v1/assessments/{id}/reviews",
        "POST /api/v1/assessments/{id}/reviews",
        "GET /api/v1/training/plans/{id}/steps",
        "POST /api/v1/training/plans/{id}/steps/{step_id}/complete",
        "POST /api/v1/training/plans/{id}/retests",
        "GET /api/v1/training/plans/{id}/effects",
        "GET /api/v1/talents/tags",
        "POST /api/v1/talents/tags",
        "PUT /api/v1/talents/tags/{tag_id}",
        "GET /api/v1/talents/{id}/profile-history",
        "GET /api/v1/talents/tasks",
        "GET /api/v1/talents/{id}/skills",
        "POST /api/v1/talents/{id}/skills",
        "POST /api/v1/talents/{id}/skills/{skill_id}/review",
        "GET /api/v1/talents/tags/{tag_id}/graph-mapping",
        "PUT /api/v1/talents/tags/{tag_id}/graph-mapping",
        "POST /api/v1/talents/tags/{tag_id}/graph-mapping/{mapping_id}/review",
        "GET /api/v1/reviews/cycles",
        "POST /api/v1/reviews/cycles",
        "GET /api/v1/reviews/cycles/{cycle_id}",
        "POST /api/v1/reviews/cycles/{cycle_id}/talents/{talent_id}/calibrations",
        "POST /api/v1/reviews/cycles/{cycle_id}/suggestions",
        "POST /api/v1/matching/m6/job-to-talents",
        "POST /api/v1/matching/m6/talent-to-jobs",
        "POST /api/v1/matching/weight-simulations",
        "POST /api/v1/positions/{id}/weight-suggestions",
        "POST /api/v1/positions/{id}/succession",
        "POST /api/v1/positions/{id}/succession-drafts",
        "GET /api/v1/positions/{id}/succession-drafts/{draft_id}",
        "GET /api/v1/graph/entities",
        "POST /api/v1/graph/paths",
        "POST /api/v1/graph/corrections",
        "GET /api/v1/graph/sync",
        "POST /api/v1/graph/rebuilds",
        "POST /api/v1/graph/stream",
        "GET /api/v1/kb/documents/{id}/versions",
        "POST /api/v1/kb/documents/{id}/versions",
        "POST /api/v1/policy-versions/{id}/retire",
        "POST /api/v1/policy/stream",
        "GET /api/v1/chat/messages/{id}/sources",
        "GET /api/v1/policy-versions/{id}/index",
        "POST /api/v1/policy-versions/{id}/index-rebuild",
        "GET /api/v1/admin/model-routes",
        "PUT /api/v1/admin/model-routes",
        "POST /api/v1/admin/model-routes/{id}/probe",
        "POST /api/v1/assistant/runs",
        "GET /api/v1/assistant/runs/{id}",
        "GET /api/v1/assistant/runs/{id}/checks",
        "POST /api/v1/assistant/runs/{id}/actions",
        "POST /api/v1/assistant/runs/{id}/stream",
        "POST /api/v1/assistant/runs/{id}/drafts",
        "GET /api/v1/assistant/memory",
        "PUT /api/v1/assistant/memory",
        "DELETE /api/v1/assistant/memory/{id}",
        "GET /api/v1/quality/issues",
        "POST /api/v1/quality/scans",
        "POST /api/v1/quality/issues/{id}/drafts",
        "POST /api/v1/simulations",
        "GET /api/v1/simulations/{id}",
        "POST /api/v1/simulations/{id}/actions",
        "GET /api/v1/tasks",
        "GET /api/v1/tasks/{id}",
        "POST /api/v1/tasks/{id}/actions",
        "GET /api/v1/backups",
        "POST /api/v1/backups",
        "PUT /api/v1/backup-schedules/{id}",
        "POST /api/v1/backups/{id}/actions",
    }
    for key, old in baseline.items():
        now = current[key]
        body = deepcopy(now["body"])
        if key == "POST /api/v1/ask-data/stream":
            shape = body["application/json"]
            assert shape[0] == "AnalyticsAskRequest"
            shape[0] = "AskDataStreamRequest"
            for field in ("scope", "previous_message_id"):
                assert field not in shape[1]
                assert field in shape[2]
                shape[2].remove(field)
        if key == "POST /api/v1/training/plans/generate":
            shape = body["application/json"]
            for field in ("succession_candidate_id", "baseline_assessment_id"):
                assert field not in shape[1]
                assert field in shape[2]
                shape[2].remove(field)
        if key == "POST /api/v1/assessments/generate":
            shape = body["application/json"]
            assert "paper_version_id" not in shape[1]
            assert "paper_version_id" in shape[2]
            shape[2].remove("paper_version_id")
        if key == "PUT /api/v1/positions/{id}":
            # M6 approved additive optional field; keep the 64-operation Lite fixture frozen.
            shape = body["application/json"]
            assert "required_qualifications_json" not in shape[1]
            assert "required_qualifications_json" in shape[2]
            shape[2].remove("required_qualifications_json")
        assert body == old["body"] and now["body_required"] == old["body_required"], key
        assert all(p in now["params"] for p in old["params"]), key
        assert not any(p[2] for p in now["params"] if p not in old["params"]), key
        method, path = key.split()
        responses = spec["paths"][path][method.lower()]["responses"]
        content = responses["200"]["content"]
        if path.endswith("/stream"):
            assert set(content) == {"text/event-stream"}
            assert set(content["text/event-stream"]["examples"]) == set(EVENTS)
        elif path.endswith("/export"):
            assert len(content) == 2 and all(d["schema"]["format"] == "binary" for d in content.values())
        else:
            assert "$ref" in content["application/json"]["schema"], key


def test_shared_enums():
    from enum import StrEnum

    from app.models import enums
    from app.schemas.standard import Scope, TaskStatus

    unions = {}
    for filename in ("enums.ts", "standard.ts"):
        source = (TYPES / filename).read_text(encoding="utf8")
        unions.update(re.findall(r"export type (\w+) =([^;]+);", source))
    shared = {
        name: cls
        for name, cls in vars(enums).items()
        if isinstance(cls, type) and issubclass(cls, StrEnum) and cls is not StrEnum
    }
    shared.update(StandardScope=Scope, TaskStatus=TaskStatus)
    for name, cls in shared.items():
        assert set(re.findall(r"'([^']+)'", unions[name])) == set(cls), name


async def test_extended_scope_cannot_fall_through_to_all():
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.services.context import get_context

    live = SimpleNamespace(is_active=True, deleted_at=None, role_code="hr", data_scope="dept_tree")
    mysql = SimpleNamespace(get=AsyncMock(return_value=live))
    with pytest.raises(AppException) as error:
        await anext(get_context(mysql, None, SimpleNamespace(user_id=2)))
    assert error.value.code == ErrorCode.FORBIDDEN


def test_errors_and_events():
    expected = [
        0,
        40001,
        40002,
        40003,
        40004,
        40101,
        40301,
        40401,
        40901,
        42301,
        42901,
        50000,
        50001,
        50301,
    ]
    values = {k: v for k, v in vars(ErrorCode).items() if k.isupper()}
    assert sorted(values.values()) == sorted([*expected, 40902, 40903, 50302])
    ts = (TYPES / "enums.ts").read_text(encoding="utf8")
    for k, v in values.items():
        assert f"{k}: {v}," in ts
        if v:
            assert DEFAULT_ERROR_MESSAGES[v][0] == (502 if v == 50001 else v // 100)
    assert len(EVENTS) == 7
    assert set(EVENTS) == set(
        re.findall(r"event: '([a-z_]+)'", (TYPES / "api.ts").read_text(encoding="utf8"))
    )
    for name, (cls, sample) in EVENTS.items():
        frame = event(name, sample)
        assert frame.startswith(f"event: {name}\ndata: ") and frame.endswith("\n\n")
        assert json.loads(frame.splitlines()[1][6:]) == cls.model_validate(sample).model_dump()


async def test_capabilities_and_health(world, monkeypatch):
    public = await world.client.get("/api/v1/capabilities")
    assert public.status_code == 401
    for role in ("hr", "employee", "executive", "admin"):
        data = (await world.request("GET", "/capabilities", role)).json()["data"]
        assert data == {
            "features": ["backups", "quality", "simulations", "tasks"] if role == "admin" else ["tasks"],
            "actions": [
                "backups:manage", "health:probe", "policy:manage", "quality:scan", "simulations:manage"
            ]
            if role == "admin"
            else ["policy:manage"] if role == "hr" else [],
        }
    assert (await world.request("GET", "/health?probe_db=true", "employee")).status_code == 403

    async def probe():
        return {"mysql": "healthy"}

    monkeypatch.setattr("app.main.check_infrastructure_health", probe)
    assert (await world.request("GET", "/health?probe_db=true", "admin")).status_code == 200
    assert (await world.request("GET", "/tasks")).status_code == 200


async def test_conditional_put_and_legacy_client(world):
    path = "/positions/1"
    first = await world.request("PUT", path, json={"job_name": "岗位甲"})
    assert first.status_code == 200
    version = first.json()["data"]["row_version"]
    assert first.headers["etag"] == f'"{version}"'
    # world.request attaches identity. Use the same test session for explicit headers.
    from app.core.security import create_access_token

    token = create_access_token(
        auth_epoch=1,
        user_id=2,
        username="hr2",
        display_name="hr",
        role_code="hr",
        dept_id=1,
        data_scope="all",
    )[0]

    async def edit(tag):
        return await world.client.put(
            "/api/v1" + path,
            json={"job_name": "岗位乙"},
            headers={"Authorization": f"Bearer {token}", "If-Match": tag},
        )

    assert (await edit("1")).json()["code"] == 40001
    assert (await edit(f'"{version + 1}"')).json()["code"] == 40902
    assert (await edit(first.headers["etag"])).status_code == 200
    assert (await edit(first.headers["etag"])).status_code == 409


async def test_unsafe_ids_and_new_approval_not_exposed(world):
    unsafe = 2**53
    assert (await world.request("GET", f"/talents/{unsafe}")).json()["code"] == 40001
    assert (await world.request("POST", "/matching/job-to-talents", json={"job_id": unsafe})).json()[
        "code"
    ] == 40001
    async with world.mysql() as db:
        db.add(
            HITLApproval(
                id=991,
                thread_id="two-step",
                draft_version=2,
                target_talent_id=1,
                approval_type="level_change",
                title="draft",
                ai_reason="sample",
                draft_payload={},
            )
        )
        await db.commit()
    result = (await world.request("GET", "/approvals")).json()["data"]
    assert result["total"] == 0
    for decision in ("approve", "reject"):
        response = await world.request("POST", f"/approvals/991/{decision}", json={})
        assert response.status_code == 409 and response.json()["code"] == 40903


def test_intent_and_preconditions():
    op = Intent("std", 3, "POST", "/tasks/2/actions", "opaque")
    body = {"action": "cancel"}
    scope, digest = op.fingerprint(body)
    assert Intent("std", 4, op.method, op.path, op.key).fingerprint(body)[0] != scope
    assert op.check(body, recorded_digest=digest, if_match='"1"', current=2)
    with pytest.raises(AppException) as exc:
        op.check({"action": "retry"}, recorded_digest=digest, if_match='"2"', current=2)
    assert exc.value.code == 40902
    with pytest.raises(AppException) as exc:
        check_version(None, 1)
    assert exc.value.code == 40001
    for data in ({"action": "return"}, {"action": "approve", "modified_payload": {"approver_id": 4}}):
        with pytest.raises(ValidationError):
            ReviewDecision(**data)
    with pytest.raises(ValidationError):
        TaskDetails(
            task_id=1,
            status="waiting_approval",
            stage="review",
            progress=10,
            row_version=1,
            actions=["resume"],
            succeeded=0,
            failed=0,
            unexecuted=1,
            result_refs=[],
            error_code=None,
        )


def test_mcp_transport_and_read_only_authorization():
    from app.schemas.mcp import PROTOCOL, ToolCall, authorized_tools, negotiate

    accepted = "application/json, text/event-stream"
    assert negotiate("2025-03-26", accepted)["protocolVersion"] == PROTOCOL
    with pytest.raises(ValueError):
        negotiate(PROTOCOL, "application/json")
    actions = frozenset({"mcp:search_policy", "mcp:delete_policy"})
    assert authorized_tools(PROTOCOL, actions) == ["search_policy"]
    with pytest.raises(ValueError):
        authorized_tools("unsupported", actions)
    ToolCall(name="search_policy").authorize(actions)
    with pytest.raises(PermissionError):
        ToolCall(name="query_metrics").authorize(actions)
    with pytest.raises(ValidationError):
        ToolCall(name="delete_policy")
