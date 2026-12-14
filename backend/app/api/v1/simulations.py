"""FR-721. The client can name a run, never a database or an environment."""

from datetime import UTC, date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Path, Request, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.exc import IntegrityError

from app.api.v1.tasks import ops, request_key
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import SimulationRun, Task
from app.schemas.common import ApiResponse, StrictSnakeModel
from app.schemas.standard import MAX_ID, TaskReceipt
from app.services.context import ok
from app.services.seed_service import COMPANY, Scale
from app.workers.simulation import label, submit, summary

router = APIRouter()
RunID = Annotated[int, Path(gt=0, le=MAX_ID)]
Seed = Annotated[int, Field(strict=True, ge=0, le=MAX_ID)]
BaseDay = Annotated[date, Field(ge=date(2000, 1, 1), le=date(2099, 12, 31))]


class CreateSimulation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    seed: Seed
    base_date: BaseDay
    scale: Scale = Field(default_factory=Scale)


class SimulationAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["pause", "advance", "reset"]
    seed: Seed | None = None
    base_date: BaseDay | None = None
    scale: Scale | None = None

    @model_validator(mode="after")
    def reset_options(self):
        for name in self.model_fields_set - {"action"}:
            if self.action != "reset" or getattr(self, name) is None:
                raise ValueError("仅重置可以指定非空的生成参数")
        return self

    def config(self, run):
        return CreateSimulation(
            seed=run.seed if self.seed is None else self.seed,
            base_date=self.base_date or run.base_date,
            scale=self.scale or run.scale,
        )


class SimulationDetails(StrictSnakeModel):
    id: int
    space: str
    source: Literal["synthetic"] = "synthetic"
    company: str = COMPANY
    seed: int
    scale: Scale
    base_date: date
    generator_version: str
    dictionary_version: str
    status: Literal["queued", "running", "advancing", "paused", "archived", "failed"]
    virtual_at: datetime
    cursor_no: int
    row_version: int
    relationship_digest: str | None
    approval_count: int
    task: TaskReceipt


async def details(request, response, db, run, task=None):
    meta = (await summary(db, run, lock=task is not None)).result
    if task is None:
        task = await db.get(Task, meta["task_id"])
    response.headers["ETag"] = f'"{run.row_version}"'
    return ok(
        request,
        SimulationDetails.model_validate(
            {
                **vars(run),
                "space": label(run),
                "virtual_at": run.virtual_at.replace(tzinfo=UTC),
                "relationship_digest": meta.get("digest"),
                "approval_count": meta["approvals"],
                "task": TaskReceipt(task_id=task.id, status=task.status, progress=task.progress),
            }
        ),
    )


async def accept(ctx, request, response, body, key, run_id=None, version=None):
    try:
        run, task = await submit(ctx, body, key, run_id, version)
        await ctx.mysql.flush()
        result = await details(request, response, ctx.mysql, run, task)
        await ctx.mysql.commit()
        return result
    except IntegrityError as exc:
        await ctx.mysql.rollback()
        raise AppException(ErrorCode.VERSION_CONFLICT) from exc


@router.post("/simulations", response_model=ApiResponse[SimulationDetails])
async def create(
    body: CreateSimulation, request: Request, response: Response, key=Depends(request_key), ctx=Depends(ops)
):
    return await accept(ctx, request, response, body, key)


@router.get("/simulations/{id}", response_model=ApiResponse[SimulationDetails])
async def detail(id: RunID, request: Request, response: Response, ctx=Depends(ops)):
    run = await ctx.mysql.get(SimulationRun, id)
    if not run:
        raise AppException(ErrorCode.NOT_FOUND)
    return await details(request, response, ctx.mysql, run)


@router.post("/simulations/{id}/actions", response_model=ApiResponse[SimulationDetails])
async def action(
    id: RunID,
    body: SimulationAction,
    request: Request,
    response: Response,
    if_match: str = Header(),
    key=Depends(request_key),
    ctx=Depends(ops),
):
    return await accept(ctx, request, response, body, key, id, if_match)
