"""Transaction replay checks on SQLite; MySQL concurrency requires a separate drill."""

from decimal import Decimal
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.core.exceptions import AppException
from app.models.governance import BudgetBatch, ModelRoute
from app.schemas.model_routes import ModelRouteWrite
from app.services.model_routes.api import write_route
from app.services.model_routes.budget import reserve, settle
from app.services.model_routes.routing import Registry


async def test_http_routes_use_current_operations_permissions(world):
    from app.core.security import create_access_token, decode_access_token
    from app.models.governance import UserRoleBinding
    from app.schemas.access import AccessRuleInput
    from app.services.access.engine import AccessService
    from app.services.access.management import initialize_role

    async with world.mysql() as db, world.pg() as pg:
        token = create_access_token(user_id=1, username="admin1", display_name="admin", role_code="admin")[
            0
        ]
        boot = AccessService(db, pg, decode_access_token(token), "synthetic-m4")
        role = await initialize_role(
            boot,
            "model_operator",
            [
                AccessRuleInput(
                    resource="operations", action=action, scope_type="all", effect="allow", targets=[]
                )
                for action in ("read", "manage")
            ],
            [],
            is_preset=False,
        )
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        await db.commit()
    world.app.state.access_space_key = "synthetic-m4"
    world.app.state.access_policy_ready = True
    world.app.state.model_endpoint_registry = Registry(
        [
            dict(
                endpoint_ref="local",
                label="Synthetic local",
                domain="local",
                capabilities=["chat"],
                models=["m"],
                available=True,
            )
        ]
    )
    body = dict(
        route=dict(
            scenario="test",
            data_class="sensitive",
            capability="chat",
            endpoint_ref="local",
            model_name="m",
            priority=0,
            status="active",
        )
    )
    capabilities = await world.request("GET", "/capabilities")
    assert "models:v1" in capabilities.json()["data"]["features"]
    response = await world.client.put(
        "/api/v1/admin/model-routes",
        json=body,
        headers={
            "Authorization": "Bearer "
            + create_access_token(
                user_id=2, username="hr2", display_name="hr", role_code="hr", auth_epoch=1
            )[0],
            "Idempotency-Key": "http-intent",
        },
    )
    assert response.status_code == 200, response.text
    row = response.json()["data"]
    assert response.headers["etag"] == '"1"'
    response = await world.request("GET", "/admin/model-routes")
    assert response.status_code == 200 and response.json()["data"]["total"] == 1
    response = await world.client.post(
        f"/api/v1/admin/model-routes/{row['id']}/probe",
        json={"mode": "simulated"},
        headers={
            "Authorization": "Bearer "
            + create_access_token(
                user_id=2, username="hr2", display_name="hr", role_code="hr", auth_epoch=1
            )[0],
            "Idempotency-Key": "probe",
        },
    )
    assert response.status_code == 200 and response.json()["data"]["mode"] == "simulated"
    # A primary admin identity without the operations role receives no access.
    response = await world.request("GET", "/admin/model-routes", role="admin")
    assert response.status_code == 403


async def test_budget_replay_and_settlement_survive_sessions(world):
    async with world.mysql() as db:
        batch = BudgetBatch(
            approver_id=1, unit_price=1, currency="CNY", budget=10, reserved=0, spent=0, status="approved"
        )
        db.add(batch)
        await db.commit()
        batch_id = batch.id
    args = dict(
        batch_id=batch_id, call_key="synthetic-call", scope_digest="a" * 64, currency="CNY", amount="6"
    )
    async with world.mysql() as db:
        await reserve(db, **args)
        await db.commit()
    async with world.mysql() as db:
        await reserve(db, **args)
        assert (await db.get(BudgetBatch, batch_id)).reserved == 6
        with pytest.raises(AppException):
            await reserve(db, **{**args, "call_key": "second-call", "amount": "5"})
        await db.rollback()
    async with world.mysql() as db:
        await settle(db, batch_id=batch_id, call_key=args["call_key"], actual="4")
        await db.commit()
    async with world.mysql() as db:
        await settle(db, batch_id=batch_id, call_key=args["call_key"], actual="4")
        batch = await db.get(BudgetBatch, batch_id)
        assert (batch.reserved, batch.spent) == (Decimal(0), Decimal(4))
        with pytest.raises(AppException):
            await settle(db, batch_id=batch_id, call_key=args["call_key"], actual="3")


async def test_route_receipt_replay_conflict_and_rollback(world):
    class Access:
        space = "synthetic-space"
        user = SimpleNamespace(id=1)
        denied = False

        async def refresh(self, **kwargs):
            pass

        async def authorize(self, *args):
            if self.denied:
                raise AppException(40301)

    access = Access()
    registry = Registry(
        [
            dict(
                endpoint_ref="local",
                label="Synthetic",
                domain="local",
                capabilities=["chat"],
                models=["m"],
                available=True,
            )
        ]
    )
    body = ModelRouteWrite.model_validate(
        dict(
            route=dict(
                scenario="test",
                data_class="sensitive",
                capability="chat",
                endpoint_ref="local",
                model_name="m",
                priority=0,
                status="active",
            )
        )
    )

    async def write(db, data=body, key="intent", version=None):
        ctx = SimpleNamespace(mysql=db, access=access, model_endpoint_registry=registry)
        return await write_route(ctx, data, version, key, "/api/v1/admin/model-routes")

    async with world.mysql() as db:
        row = await write(db)
        row_id = row.id
        await db.commit()
    async with world.mysql() as db:
        assert (await write(db)).id == row_id
        assert len((await db.scalars(select(ModelRoute))).all()) == 1
        changed = body.model_copy(deep=True)
        changed.route.priority = 1
        with pytest.raises(AppException):
            await write(db, changed)
        await db.rollback()
        access.denied = True
        with pytest.raises(AppException):
            await write(db)
        access.denied = False
    async with world.mysql() as db:
        changed.id = row_id
        with pytest.raises(AppException):
            await write(db, changed, "update", '"99"')
        await db.rollback()
        await write(db, changed, "update", '"1"')
        await db.rollback()
    async with world.mysql() as db:
        assert (await db.get(ModelRoute, row_id)).priority == 0
