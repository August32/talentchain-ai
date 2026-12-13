"""T-04 核心横切底座单元测试（健康探针、统一响应信封、24h JWT、四角色 RBAC、登出黑名单、文件存储防呆）."""

from pathlib import Path

import pytest
from fastapi import Depends, Request
from httpx import ASGITransport, AsyncClient
from pydantic import BaseModel, Field

from app.core import (
    AppException,
    CurrentUser,
    ErrorCode,
    build_envelope,
    create_access_token,
    decode_access_token,
    get_current_user,
    hash_password,
    require_roles,
    revoke_token_jti,
    verify_password,
)
from app.core.config import Settings
from app.main import create_app
from app.models.enums import DataScope, UserRole
from app.services.storage_service import (
    MAX_SINGLE_FILE_BYTES,
    LocalStorageAdapter,
    validate_batch_count,
)


class _SamplePayload(BaseModel):
    talent_name: str = Field(min_length=2)


def _build_test_app():
    test_app = create_app()

    @test_app.get("/api/v1/_test/me")
    async def _me_route(request: Request, user: CurrentUser = Depends(get_current_user)):
        return build_envelope(request, data={"username": user.username, "role_code": user.role_code})

    @test_app.get("/api/v1/_test/hr-only")
    async def _hr_only_route(
        request: Request,
        user: CurrentUser = Depends(require_roles(UserRole.HR, UserRole.ADMIN)),
    ):
        return build_envelope(request, data={"operator": user.username})

    @test_app.post("/api/v1/_test/validate")
    async def _validate_route(request: Request, body: _SamplePayload):
        return build_envelope(request, data={"talent_name": body.talent_name})

    return test_app


@pytest.mark.asyncio
async def test_health_endpoint_and_request_id_envelope() -> None:
    test_app = _build_test_app()
    async with AsyncClient(transport=ASGITransport(app=test_app), base_url="http://test") as client:
        resp = await client.get("/api/v1/health", headers={"X-Request-ID": "req_custom_001"})
        assert resp.status_code == 200
        assert resp.headers["X-Request-ID"] == "req_custom_001"
        body = resp.json()
        assert body["code"] == ErrorCode.OK
        assert body["message"] == "ok"
        assert body["request_id"] == "req_custom_001"
        assert body["data"]["status"] == "ok"


@pytest.mark.asyncio
async def test_live_four_db_infrastructure_probe() -> None:
    test_app = _build_test_app()
    async with AsyncClient(transport=ASGITransport(app=test_app), base_url="http://test") as client:
        resp = await client.get("/api/v1/health?probe_db=true")
        assert resp.status_code == 401
        from app.core import check_infrastructure_health
        infra = await check_infrastructure_health()
        assert infra["mysql"] == "healthy"
        assert infra["pgsql"] == "healthy"
        assert infra["redis"] == "healthy"


@pytest.mark.asyncio
async def test_jwt_auth_rbac_and_revocation() -> None:
    test_app = _build_test_app()
    async with AsyncClient(transport=ASGITransport(app=test_app), base_url="http://test") as client:
        # 1. 未携带 Token -> 401 + 40101
        r_unauth = await client.get("/api/v1/_test/me")
        assert r_unauth.status_code == 401
        assert r_unauth.json()["code"] == ErrorCode.UNAUTHORIZED

        # 2. 员工访问 HR 专属接口 -> 403 + 40301
        emp_token, ttl = create_access_token(
            user_id=10,
            username="emp_zhangwei",
            display_name="张伟",
            role_code=UserRole.EMPLOYEE,
            dept_id=1,
            data_scope=DataScope.SELF,
        )
        assert ttl == 86400
        r_forbidden = await client.get(
            "/api/v1/_test/hr-only", headers={"Authorization": f"Bearer {emp_token}"}
        )
        assert r_forbidden.status_code == 403
        assert r_forbidden.json()["code"] == ErrorCode.FORBIDDEN

        # 3. HR 访问 HR 专属接口 -> 200 + code 0
        hr_token, _ = create_access_token(
            user_id=2,
            username="hr_demo",
            display_name="王敏",
            role_code=UserRole.HR,
            dept_id=5,
            data_scope=DataScope.ALL,
        )
        r_ok = await client.get("/api/v1/_test/hr-only", headers={"Authorization": f"Bearer {hr_token}"})
        assert r_ok.status_code == 200
        assert r_ok.json()["code"] == ErrorCode.OK
        assert r_ok.json()["data"]["operator"] == "hr_demo"

        # 4. 主动登出吊销 jti 后立即失效 -> 40101
        decoded = decode_access_token(hr_token)
        await revoke_token_jti(decoded.jti, decoded.exp)
        r_revoked = await client.get("/api/v1/_test/me", headers={"Authorization": f"Bearer {hr_token}"})
        assert r_revoked.status_code == 401
        assert r_revoked.json()["code"] == ErrorCode.UNAUTHORIZED


@pytest.mark.asyncio
async def test_validation_error_envelope_and_password_hash() -> None:
    hashed = hash_password("Talent@2026")
    assert verify_password("Talent@2026", hashed) is True
    assert verify_password("WrongPwd", hashed) is False

    test_app = _build_test_app()
    async with AsyncClient(transport=ASGITransport(app=test_app), base_url="http://test") as client:
        resp = await client.post("/api/v1/_test/validate", json={"talent_name": "A"})
        assert resp.status_code == 400
        body = resp.json()
        assert body["code"] == ErrorCode.INVALID_PARAMS
        assert "talent_name" in body["message"]


def test_aliyun_maas_url_auto_normalization_and_storage_guard(tmp_path: Path) -> None:
    s = Settings(
        dashscope_api_key="sk-test",
        openai_base_url="https://ws-demo.cn-beijing.maas.aliyuncs.com/api/v1",
    )
    assert s.is_ai_mock_active is False
    assert s.resolved_openai_base_url == "https://ws-demo.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"

    storage = LocalStorageAdapter(root_dir=tmp_path)
    saved_rel = storage.save_bytes("resumes", "张伟_简历.pdf", b"%PDF-1.7 sample")
    assert saved_rel.startswith("resumes/")
    assert storage.read_bytes(saved_rel) == b"%PDF-1.7 sample"

    # 非法后缀拦截 -> 40003
    with pytest.raises(AppException) as exc_ext:
        storage.save_bytes("resumes", "virus.exe", b"MZ")
    assert exc_ext.value.code == ErrorCode.UNSUPPORTED_FILE_TYPE

    # 超大文件与批量上限拦截 -> 40002
    with pytest.raises(AppException) as exc_size:
        storage.save_bytes("resumes", "huge.pdf", b"x" * (MAX_SINGLE_FILE_BYTES + 1))
    assert exc_size.value.code == ErrorCode.FILE_LIMIT_EXCEEDED

    with pytest.raises(AppException) as exc_cnt:
        validate_batch_count(21)
    assert exc_cnt.value.code == ErrorCode.FILE_LIMIT_EXCEEDED

    # 目录穿越拦截 -> 40301
    with pytest.raises(AppException) as exc_trav:
        storage.read_bytes("../../.env")
    assert exc_trav.value.code == ErrorCode.FORBIDDEN
