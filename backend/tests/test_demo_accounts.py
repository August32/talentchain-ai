"""Local 5-account demo login endpoint tests (including synthetic.demo.hr_reviewer)."""

import json
from types import SimpleNamespace

import pytest
from httpx import ASGITransport, AsyncClient

from app.api.v1 import auth as auth_api
from app.core.database import get_mysql_db
from app.main import create_app
from app.models.enums import UserRole


class _FakeScalars:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return list(self._rows)


class _FakeSession:
    def __init__(self, rows):
        self._rows = rows

    async def scalars(self, _stmt):
        return _FakeScalars(self._rows)


def _sample_users():
    return [
        SimpleNamespace(
            username="admin_demo",
            display_name="系统管理员",
            role_code=UserRole.ADMIN,
            is_active=1,
            deleted_at=None,
        ),
        SimpleNamespace(
            username="synthetic.demo.hr_reviewer",
            display_name="合成演示·独立HR复核",
            role_code=UserRole.HR,
            is_active=1,
            deleted_at=None,
        ),
        SimpleNamespace(
            username="emp_zhangwei",
            display_name="张伟",
            role_code=UserRole.EMPLOYEE,
            is_active=1,
            deleted_at=None,
        ),
        SimpleNamespace(
            username="exec_demo",
            display_name="管理层",
            role_code=UserRole.EXECUTIVE,
            is_active=1,
            deleted_at=None,
        ),
        SimpleNamespace(
            username="hr_demo",
            display_name="林岚",
            role_code=UserRole.HR,
            is_active=1,
            deleted_at=None,
        ),
    ]


@pytest.mark.asyncio
async def test_demo_accounts_returns_five_ordered_accounts_with_local_manifest(
    monkeypatch, tmp_path
) -> None:
    manifest = tmp_path / "interview-demo.json"
    manifest.write_text(
        json.dumps(
            {
                "namespace": "synthetic.demo",
                "accounts": {
                    "hr": {"username": "hr_demo", "password": "Talent@2026"},
                    "hr_reviewer": {
                        "username": "synthetic.demo.hr_reviewer",
                        "password": "ReviewerSecret@2026",
                    },
                },
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(auth_api, "_STANDARD_DEMO_MANIFEST", manifest)
    monkeypatch.setattr(
        auth_api,
        "get_settings",
        lambda: SimpleNamespace(enable_demo_quick_login=True, app_env="standard"),
    )

    test_app = create_app()
    fake_db = _FakeSession(_sample_users())
    test_app.dependency_overrides[get_mysql_db] = lambda: fake_db

    async with AsyncClient(
        transport=ASGITransport(app=test_app, client=("127.0.0.1", 51234)),
        base_url="http://127.0.0.1",
    ) as client:
        resp = await client.get("/api/v1/auth/demo-accounts")
        assert resp.status_code == 200
        data = resp.json()["data"]
        assert data["enabled"] is True
        accounts = data["accounts"]
        assert [a["username"] for a in accounts] == [
            "hr_demo",
            "exec_demo",
            "emp_zhangwei",
            "admin_demo",
            "synthetic.demo.hr_reviewer",
        ]
        reviewer = accounts[-1]
        assert reviewer["role_label"] == "独立复核HR"
        assert reviewer["password_hint"] == "ReviewerSecret@2026"


@pytest.mark.asyncio
async def test_demo_accounts_withholds_manifest_passwords_for_non_loopback_client(
    monkeypatch, tmp_path
) -> None:
    manifest = tmp_path / "interview-demo.json"
    manifest.write_text(
        json.dumps(
            {
                "namespace": "synthetic.demo",
                "accounts": {
                    "hr_reviewer": {
                        "username": "synthetic.demo.hr_reviewer",
                        "password": "ReviewerSecret@2026",
                    },
                },
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(auth_api, "_STANDARD_DEMO_MANIFEST", manifest)
    monkeypatch.setattr(
        auth_api,
        "get_settings",
        lambda: SimpleNamespace(enable_demo_quick_login=True, app_env="standard"),
    )

    test_app = create_app()
    fake_db = _FakeSession(_sample_users())
    test_app.dependency_overrides[get_mysql_db] = lambda: fake_db

    async with AsyncClient(
        transport=ASGITransport(app=test_app, client=("10.0.0.25", 51234)),
        base_url="http://10.0.0.25",
    ) as client:
        resp = await client.get("/api/v1/auth/demo-accounts")
        assert resp.status_code == 200
        reviewer = resp.json()["data"]["accounts"][-1]
        assert reviewer["password_hint"] is None


@pytest.mark.asyncio
async def test_demo_accounts_disabled_returns_empty_list(monkeypatch) -> None:
    monkeypatch.setattr(
        auth_api,
        "get_settings",
        lambda: SimpleNamespace(enable_demo_quick_login=False, app_env="standard"),
    )
    test_app = create_app()
    fake_db = _FakeSession(_sample_users())
    test_app.dependency_overrides[get_mysql_db] = lambda: fake_db

    async with AsyncClient(
        transport=ASGITransport(app=test_app, client=("127.0.0.1", 51234)),
        base_url="http://127.0.0.1",
    ) as client:
        resp = await client.get("/api/v1/auth/demo-accounts")
        assert resp.status_code == 200
        assert resp.json()["data"] == {
            "enabled": False,
            "default_password_hint": "",
            "accounts": [],
        }
