"""Single authorized synthetic batch; no environment discovery or unbudgeted requests."""

import json
import os
import sys
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

from model_smoke_preflight import inspect
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
os.environ["TC_STANDARD"] = "m0"
os.environ["ACCESS_POLICY_ENABLED"] = "true"

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import BudgetBatch, ModelRoute
from app.models.model_execution import (
    ModelBudgetReservation,
    ModelDispatch,
    ModelExecutionApproval,
)
from app.models.mysql_models import User
from app.services.model_routes.execution import RoutedExecution, digest
from app.services.model_routes.live_transport import OfficialChatTransport
from app.services.model_routes.routing import AuthorizedInputs, Registry

CONFIG = Path("D:/TalentChain-Standard/private/model-smoke.json")
STATE = ROOT / ".standard-local/model-smoke"
STATE.mkdir(parents=True, exist_ok=True)
LEDGER = STATE / "batch.json"
SCENES = {
    "training": "training_m7_plan",
    "resume": "resume_parse",
    "match": "job_match",
    "policy_supported": "policy_rag",
    "policy_refusal": "policy_rag",
    "analytics_first": "analysis",
    "analytics_followup": "analysis",
    "assessment": "assessment_m7_generate",
    "assessment_repair": "assessment_m7_generate",
    "analytics_review": "analysis",
}


async def initialize(ctx):
    if not inspect(CONFIG)["ready"]:
        raise RuntimeError("Official configuration preflight failed")
    users = set(
        (
            await ctx.mysql.scalars(
                select(User.username).where(User.deleted_at.is_(None))
            )
        ).all()
    )
    expected = {
        "admin_demo",
        "exec_demo",
        "hr_demo",
        "emp_zhangwei",
        "synthetic.demo.hr_reviewer",
    }
    if users != expected or ctx.user.username != "hr_demo" or ctx.access is None:
        raise RuntimeError("Explicit synthetic installation and HR required")
    sessions = async_sessionmaker(ctx.mysql.bind, expire_on_commit=False)
    async with sessions() as db:
        batches = (await db.scalars(select(BudgetBatch).with_for_update())).all()
        if LEDGER.exists():
            batch_id = json.loads(LEDGER.read_text())["batch_id"]
            batch = await db.get(BudgetBatch, batch_id)
        elif batches:
            if len(batches) != 1 or batches[0].budget != Decimal(5):
                raise RuntimeError(
                    "Existing budget requires reconciliation, no additional batch"
                )
            batch = batches[0]
        else:
            batch = BudgetBatch(
                approver_id=ctx.user.user_id,
                unit_price=0,
                currency="CNY",
                budget=Decimal(5),
                reserved=0,
                spent=0,
                status="approved",
            )
            db.add(batch)
            await db.flush()
        if batch is None or batch.status != "approved":
            raise RuntimeError(
                "Batch is closed or missing; no additional authorization inferred"
            )
        for scene in set(SCENES.values()):
            route = await db.scalar(
                select(ModelRoute).where(
                    ModelRoute.endpoint_ref == "approved_smoke_beijing",
                    ModelRoute.scenario == scene,
                )
            )
            if route is None:
                db.add(
                    ModelRoute(
                        scenario=scene,
                        data_class="internal",
                        capability="chat",
                        endpoint_ref="approved_smoke_beijing",
                        model_name="qwen-plus",
                        priority=0,
                        status="active",
                    )
                )
        await db.commit()
        state = {
            "batch_id": batch.id,
            "budget": "5.00",
            "call_limit": 30,
            "actor_id": ctx.user.user_id,
        }
        if LEDGER.exists():
            state.update(json.loads(LEDGER.read_text()))
        else:
            state["expires_at"] = (datetime.now(UTC) + timedelta(hours=2)).isoformat()
        LEDGER.write_text(json.dumps(state))
        return state


class SmokeExecution:
    live = True

    def __init__(self, ctx, case):
        self.ctx, self.case = ctx, case
        self.token_usage = {"prompt_tokens": 0, "completion_tokens": 0}
        self.retry_claim = self.before_attempt = None

    async def execute(self, scene, capability, payload, validate):
        state = json.loads(LEDGER.read_text())
        if (
            self.case not in SCENES
            or scene != SCENES[self.case]
            or capability != "chat"
            or self.ctx.user.user_id != state["actor_id"]
        ):
            raise AppException(ErrorCode.FORBIDDEN, "场景不在本批批准范围")
        config = json.loads(CONFIG.read_text(encoding="utf-8-sig"))
        if not inspect(CONFIG)["ready"]:
            raise RuntimeError("Configuration changed")
        # Bound the exact FULL gateway payload before approving or transmitting it.
        payload = {
            **payload,
            "max_tokens": min(
                payload.get("max_tokens", 1024), 768 if scene == "analysis" else 4096
            ),
        }
        fingerprint = digest(payload)
        call_key = "smoke-" + digest([state["batch_id"], self.case, scene, fingerprint])
        sessions = async_sessionmaker(self.ctx.mysql.bind, expire_on_commit=False)

        async def authority(value):
            await self.ctx.recheck_access()
            if digest(value) != fingerprint or config["api_key"] in json.dumps(value):
                raise AppException(ErrorCode.FORBIDDEN)
            if self.case == "training":
                # The normal training service independently reconstructs approved
                # baseline3/courses, masks model fields and binds its draft manifest.
                await self.ctx.talent(24, resource="training")
            if self.case.startswith("analytics"):
                page_ids, _page_hidden = await self.ctx.access.analytics_projection(
                    "page"
                )
                model_ids, _model_hidden = await self.ctx.access.analytics_projection(
                    "model"
                )
                if set(page_ids) != set(model_ids):
                    raise AppException(ErrorCode.FORBIDDEN)
            return AuthorizedInputs(("internal",), True)

        await authority(payload)
        async with sessions() as db:
            old = await db.scalar(
                select(ModelDispatch).where(ModelDispatch.call_key == call_key)
            )
            if old:
                approval_id = old.approval_id
            else:
                prior = await db.scalar(
                    select(ModelDispatch.id)
                    .join(
                        ModelExecutionApproval,
                        ModelExecutionApproval.id == ModelDispatch.approval_id,
                    )
                    .where(
                        ModelExecutionApproval.batch_id == state["batch_id"],
                        ModelExecutionApproval.scope["smoke_case"].as_string()
                        == self.case,
                    )
                )
                if prior is not None:
                    raise RuntimeError(
                        "Scenario already dispatched; reconcile existing receipt, no blind resend"
                    )
                approval = ModelExecutionApproval(
                    batch_id=state["batch_id"],
                    actor_id=state["actor_id"],
                    payload_digest=fingerprint,
                    expires_at=datetime.fromisoformat(state["expires_at"]),
                    scope={
                        "scene": scene,
                        "capability": "chat",
                        "data_class": "internal",
                        "attempts": 1,
                        "batch_call_limit": 30,
                        "input_limit": 32000,
                        "output_limit": 4096,
                        "cost_limit": "0.034",
                        "endpoints": ["approved_smoke_beijing"],
                        "models": ["qwen-plus"],
                        "smoke_case": self.case,
                        "purpose": "user_approved_synthetic_eight_scenarios",
                    },
                )
                db.add(approval)
                await db.commit()
                approval_id = approval.id
        transport = OfficialChatTransport(
            base_url=config["base_url"],
            api_key=config["api_key"],
            models=["qwen-plus"],
            input_limit=32000,
            output_limit=4096,
        )
        registry = Registry(
            [
                {
                    "endpoint_ref": "approved_smoke_beijing",
                    "label": "Approved Beijing smoke",
                    "domain": "cloud",
                    "capabilities": ["chat"],
                    "models": ["qwen-plus"],
                    "available": True,
                    "price": {
                        "currency": "CNY",
                        "input_per_million": "0.8",
                        "output_per_million": "2",
                    },
                }
            ]
        )
        execution = RoutedExecution(
            sessions,
            registry,
            {"approved_smoke_beijing": transport},
            authority,
            state["actor_id"],
            approval_id,
            call_key,
        )

        def checked(value):
            (STATE / (self.case + "-raw.json")).write_text(
                json.dumps(value, ensure_ascii=False, default=str), encoding="utf-8"
            )
            return validate(value)

        try:
            return await execution.execute(scene, capability, payload, checked)
        finally:
            self.token_usage = execution.token_usage
            async with sessions() as db:
                reservation = await db.scalar(
                    select(ModelBudgetReservation).where(
                        ModelBudgetReservation.call_key == call_key
                    )
                )
                dispatch = await db.scalar(
                    select(ModelDispatch).where(ModelDispatch.call_key == call_key)
                )
                receipt = {
                    "case": self.case,
                    "batch_id": state["batch_id"],
                    "call_key": call_key,
                    "status": dispatch.status
                    if dispatch
                    else "blocked_before_dispatch",
                    "reserved": str(reservation.amount) if reservation else None,
                    "actual": str(reservation.actual)
                    if reservation and reservation.status == "settled"
                    else None,
                    "usage": transport.receipts,
                    "payload_digest": fingerprint,
                }
                with (STATE / "receipts.jsonl").open("a", encoding="utf-8") as file:
                    file.write(json.dumps(receipt) + "\n")


def factory(case):
    return lambda ctx, code, agent: SmokeExecution(ctx, case)


@asynccontextmanager
async def context():
    import httpx
    from app.core.database import get_mysql_db, get_pg_db
    from app.core.security import decode_access_token
    from app.services.access.engine import AccessService
    from app.services.context import Context
    from interview_api import ACCOUNTS

    async with httpx.AsyncClient(trust_env=False) as client:
        response = await client.post(
            "http://127.0.0.1:8000/api/v1/auth/login", json=ACCOUNTS["hr"]
        )
        if response.status_code != 200:
            raise RuntimeError("Local HR login failed")
        actor = decode_access_token(response.json()["data"]["access_token"])
    async with (
        asynccontextmanager(get_mysql_db)() as mysql,
        asynccontextmanager(get_pg_db)() as pg,
    ):
        ctx = Context(mysql, pg, actor)
        ctx.access = AccessService(mysql, pg, actor, "m0")
        await ctx.access.refresh()
        try:
            yield ctx
        finally:
            await mysql.rollback()
            await pg.rollback()
            await ctx.flush_ai_audit()


if __name__ == "__main__":
    import asyncio

    async def prepare():
        async with context() as ctx:
            result = await initialize(ctx)
            print(json.dumps(result))
        from app.core.database import close_db_and_redis

        await close_db_and_redis()

    asyncio.run(prepare())
