"""Boundary tests for the shared contract, not authorization implementation claims."""

import importlib.util
import json
from pathlib import Path

import jwt
import pytest
from fastapi import FastAPI
from pydantic import ValidationError

from app.core.config import get_settings
from app.core.exceptions import AppException
from app.core.security import create_access_token, decode_access_token
from app.schemas import access as c
from app.schemas.access_contract import ACCESS_ENDPOINTS

ROOT = Path(__file__).resolve().parents[4]


def rule(**overrides):
    return {
        "resource": "talent_archive", "action": "read", "effect": "allow",
        "scope_type": "selected_depts",
        "targets": [{"object_type": "department", "object_id": 12}],
    } | overrides


def grant(**overrides):
    return {
        "purpose": "核查履历",
        "scope_snapshot": {
            "resource": "talent_archive", "object_ids": [101], "actions": ["read"],
            "scenarios": ["page"], "fields": ["phone", "work_experiences"],
        },
        "starts_at": "2026-12-14T08:00:00Z", "expires_at": "2026-12-14T09:00:00Z",
    } | overrides


@pytest.mark.parametrize("bad_id", [True, False, 0, -1, 2**53, 1.5, "12"])
def test_target_ids_reject_lossy_or_coerced_values(bad_id):
    with pytest.raises(ValidationError):
        c.AccessRuleInput.model_validate(rule(targets=[{"object_type": "department", "object_id": bad_id}]))


@pytest.mark.parametrize("changes", [
    {"scope_type": "selected_depts", "targets": []},
    {"scope_type": "project"},
    {"scope_type": "all"},
    {"targets": [{"object_type": "department", "object_id": 12}] * 2},
    {"resource": "analytics", "action": "approve"},
    {"action": "unknown"},
    {"effect": "unknown"},
    {"scope_type": "unknown"},
    {"actor_id": 1},
])
def test_rule_cannot_mix_actions_targets_or_client_identity(changes):
    with pytest.raises(ValidationError):
        c.AccessRuleInput.model_validate(rule(**changes))


def test_targeted_scopes_stay_on_rule_and_binding_intersects_separately():
    parsed = c.AccessRuleInput.model_validate(rule())
    assert parsed.targets[0].object_id == 12
    assert c.AccessRuleInput.model_validate(rule(scope_type="all", targets=[])).targets == []
    body = {"bindings": [{"role_id": 4, "scope_type": "all"}]}
    assert c.AccessBindingsUpdate.model_validate(body).bindings[0].role_id == 4
    for changes in [
        {"bindings": [{"role_id": 4, "scope_type": "project"}]},
        {"bindings": body["bindings"] * 2},
        {"bindings": [], "auth_epoch": 999},
    ]:
        with pytest.raises(ValidationError):
            c.AccessBindingsUpdate.model_validate(changes)
    # Empty replacement is valid revocation, not an implicit fallback role.
    assert c.AccessBindingsUpdate(bindings=[]).bindings == []


@pytest.mark.parametrize("code", ["admin", "employee", "hr", "executive", "Bad-code", "_x"])
def test_reserved_or_malformed_role_cannot_be_created(code):
    with pytest.raises(ValidationError):
        c.AccessRoleCreate(code=code, rules=[])


def test_role_identity_cannot_be_renamed_or_display_name_silently_discarded():
    assert c.AccessRoleCreate(code="dept_reader", rules=[]).code == "dept_reader"
    for model, data in [
        (c.AccessRoleUpdate, {"status": "active", "rules": [], "code": "renamed"}),
        (c.AccessRoleCreate, {"code": "reader", "rules": [], "display_name": "无存储列"}),
    ]:
        with pytest.raises(ValidationError):
            model.model_validate(data)


@pytest.mark.parametrize("changes", [
    {"scenario": "page_detail"}, {"scenario": "llm_input"}, {"method": "plain"},
    {"method": "hash"}, {"field_name": "password_hash"},
    {"entity": "approval", "field_name": "review_comment", "method": "partial"},
    {"field_name": "resume_file_path", "method": "reveal"},
    {"role_id": 4},
])
def test_mask_contract_rejects_legacy_ui_values_unknown_fields_and_scope_injection(changes):
    with pytest.raises(ValidationError):
        c.MaskRuleInput.model_validate({
            "entity": "talent_archive", "field_name": "phone", "scenario": "page", "method": "partial",
        } | changes)


def test_mask_ruleset_cannot_contain_two_decisions_for_same_field_and_scenario():
    row = {"entity": "talent_archive", "field_name": "phone", "scenario": "page", "method": "partial"}
    assert c.MaskRulesUpdate(rules=[row]).rules[0].method == "partial"
    with pytest.raises(ValidationError):
        c.MaskRulesUpdate(rules=[row, row | {"method": "reveal"}])


@pytest.mark.parametrize("field,value", [
    ("object_ids", []), ("object_ids", [101, 101]), ("object_ids", [True]),
    ("actions", ["export"]), ("actions", ["read_sensitive_detail"]),
    ("scenarios", ["model"]), ("fields", []), ("fields", ["phone", "phone"]),
    ("fields", ["password_hash"]), ("fields", ["resume_file_path"]),
    ("target_ids", [101]),
])
def test_page_grant_never_implies_model_export_download_or_legacy_snapshot(field, value):
    data = grant()
    data["scope_snapshot"][field] = value
    with pytest.raises(ValidationError):
        c.AccessGrantCreate.model_validate(data)


@pytest.mark.parametrize("changes", [
    {"purpose": "   "}, {"purpose": None}, {"approver_id": 1}, {"status": "approved"},
    {"starts_at": "2026-12-14T08:00:00"}, {"starts_at": 1797235200},
    {"starts_at": True}, {"expires_at": "2026-12-14T08:00:00Z"},
])
def test_grant_rejects_missing_purpose_naive_time_and_client_approval(changes):
    with pytest.raises(ValidationError):
        c.AccessGrantCreate.model_validate(grant(**changes))


def test_grant_normalizes_timezone_without_changing_instant():
    value = c.AccessGrantCreate.model_validate(grant(starts_at="2026-12-14T16:00:00+08:00"))
    assert value.starts_at.isoformat() == "2026-12-14T08:00:00+00:00"
    with pytest.raises(ValidationError):
        c.AccessGrantDecision(action="reject", review_comment=" ")


def test_output_cannot_claim_active_at_expiry_or_approve_itself():
    output = grant() | {
        "id": 51, "applicant_id": 1, "approver_id": 2, "status": "approved", "revoked_at": None,
        "row_version": 1, "is_currently_active": True, "available_actions": ["revoke"],
        "server_time": "2026-12-14T08:30:00Z",
    }
    assert c.AccessGrantOut.model_validate(output).is_currently_active
    for changes in [
        {"server_time": "2026-12-14T09:00:00Z"}, {"approver_id": None}, {"approver_id": 1},
        {"revoked_at": "2026-12-14T08:20:00Z"}, {"available_actions": ["revoke", "revoke"]},
    ]:
        with pytest.raises(ValidationError):
            c.AccessGrantOut.model_validate(output | changes)
    assert not c.AccessGrantOut.model_validate(output | {
        "server_time": "2026-12-14T09:00:00Z", "is_currently_active": False,
    }).is_currently_active


def test_sensitive_read_is_explicit_and_does_not_change_legacy_talent_shape():
    data = {
        "grant_id": 51, "object_id": 101, "purpose": "核查履历",
        "expires_at": "2026-12-14T09:00:00Z", "server_time": "2026-12-14T08:30:00Z",
        "values": {"phone": "synthetic"},
    }
    assert c.SensitiveAccessView.model_validate(data).values["phone"] == "synthetic"
    for changes in [
        {"server_time": data["expires_at"]}, {"values": {"resume_file_path": "/private/path"}},
        {"values": {"password_hash": "secret"}},
    ]:
        with pytest.raises(ValidationError):
            c.SensitiveAccessView.model_validate(data | changes)


def test_old_token_claim_is_absent_and_new_claim_is_strict():
    args = dict(user_id=1, username="synthetic", display_name="验收", role_code="admin")
    old, _ = create_access_token(**args)
    assert decode_access_token(old).auth_epoch is None
    new, _ = create_access_token(**args, auth_epoch=7)
    assert decode_access_token(new).auth_epoch == 7
    settings = get_settings()
    payload = jwt.decode(new, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
    for invalid in [True, 0, -1, "7", 7.5, 2**53]:
        with pytest.raises(ValueError):
            create_access_token(**args, auth_epoch=invalid)
        signed = jwt.encode(payload | {"auth_epoch": invalid}, settings.jwt_secret_key,
                            algorithm=settings.jwt_algorithm)
        with pytest.raises(AppException):
            decode_access_token(signed)


def test_generated_contracts_are_current_and_survive_openapi_component_generation():
    spec = importlib.util.spec_from_file_location("access_generator", ROOT / "scripts/access_contracts.py")
    generator = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(generator)
    for path, expected in generator.artifacts().items():
        assert path.read_text(encoding="utf8") == expected
    models = {model.__name__: model for model in c.ACCESS_MODELS}
    assert len({(row[0], row[1]) for row in ACCESS_ENDPOINTS}) == len(ACCESS_ENDPOINTS)
    app = FastAPI()
    for index, model in enumerate(c.ACCESS_MODELS):
        async def sample():
            raise RuntimeError("Schema-only application; do not execute")
        app.get(f"/schema-only/{index}", response_model=model)(sample)
    components = app.openapi()["components"]["schemas"]
    for _, _, request, response, _, _, _ in ACCESS_ENDPOINTS:
        assert request is None or request in models
        assert response in components
    bundle = json.loads(generator.SCHEMA_PATH.read_text(encoding="utf8"))
    assert bundle["contract"]["registered"] is True
    from app.main import create_app

    paths = create_app().openapi()["paths"]
    for method, path, body, response, query, versioned, idempotent in ACCESS_ENDPOINTS:
        operation = paths["/api/v1" + path][method.lower()]
        params = operation.get("parameters", [])
        assert {p["name"] for p in params if p["in"] == "query"} == set(filter(None, query.split(",")))
        headers = {p["name"].lower() for p in params if p["in"] == "header"}
        assert ("if-match" in headers) == versioned
        assert ("idempotency-key" in headers) == idempotent
        if body:
            ref = operation["requestBody"]["content"]["application/json"]["schema"]["$ref"]
            assert ref.endswith("/" + body)
        schema = operation["responses"]["200"]["content"]["application/json"]["schema"]
        assert response in schema["$ref"]
