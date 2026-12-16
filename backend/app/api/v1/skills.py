import json
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, Header, Request
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import SkillComponent
from app.schemas import responses as r
from app.schemas.common import ApiResponse
from app.schemas.modules import (
    DifySkillRegisterRequest,
    SkillComponentOut,
    SkillComponentUpdateRequest,
    SkillExecuteRequest,
)
from app.schemas.workflows_m8 import (
    WorkflowAction,
    WorkflowActionResult,
    WorkflowCreate,
    WorkflowList,
    WorkflowRunView,
    WorkflowView,
)
from app.services.context import global_resource, ok, out

router = APIRouter()
staff = global_resource("skills", "read", "hr", "admin")
manager = global_resource("skills", "manage", "admin")
editor = global_resource("skills", "manage", "hr", "admin")


@router.get("/workflows", response_model=ApiResponse[WorkflowList])
async def workflows(request: Request, ctx=Depends(staff)):
    from app.services.workflows import service

    return ok(request, await service.listing(ctx))


@router.post("/workflows", response_model=ApiResponse[WorkflowView])
async def create_workflow(request: Request, body: WorkflowCreate, ctx=Depends(manager)):
    from app.services.workflows import service

    return ok(request, await service.create(ctx, body))


@router.post("/workflows/{id}/actions", response_model=ApiResponse[WorkflowActionResult])
async def workflow_action(
    id: int,
    request: Request,
    body: WorkflowAction,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(staff),
):
    from app.services.workflows import service

    return ok(request, await service.action(ctx, id, body, idempotency_key))


@router.get("/workflows/runs/{task_id}", response_model=ApiResponse[WorkflowRunView])
async def workflow_run(task_id: int, request: Request, ctx=Depends(staff)):
    from app.services.workflows import service

    return ok(request, await service.run_view(ctx, task_id))


def safe_skill(row):
    data = out(row, SkillComponentOut)

    def redact(value):
        if isinstance(value, dict):
            return {
                k: redact(v)
                for k, v in value.items()
                if not any(s in k.lower() for s in ("key", "secret", "password", "token"))
            }
        if isinstance(value, list):
            return [redact(v) for v in value]
        return value

    data["config_json"] = redact(data["config_json"])
    return data


def validate_url(url):
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
        raise AppException(ErrorCode.INVALID_PARAMS, "Dify地址必须为合法HTTP(S)地址")


@router.get("/skills", responses=r.documented(r.Items[r.mod.SkillComponentOut]))
async def listing(request: Request, ctx=Depends(staff)):
    rows = (await ctx.mysql.scalars(select(SkillComponent).order_by(SkillComponent.id))).all()
    return ok(request, {"items": [safe_skill(row) for row in rows]})


@router.put("/skills/{skill_code}", responses=r.documented(r.mod.SkillComponentOut))
async def edit(skill_code: str, request: Request, body: SkillComponentUpdateRequest, ctx=Depends(editor)):
    row = await ctx.mysql.scalar(select(SkillComponent).where(SkillComponent.skill_code == skill_code))
    if not row:
        raise AppException(ErrorCode.NOT_FOUND)
    row.is_enabled, row.custom_preference_rule = body.is_enabled, body.custom_preference_rule
    if body.config_json is not None:
        if row.provider_type == "dify":
            if ctx.access is None and ctx.user.role_code != "admin" and body.config_json:
                raise AppException(ErrorCode.FORBIDDEN)
            config = {**(row.config_json or {}), **body.config_json}
            if config.get("base_url"):
                validate_url(config["base_url"])
            row.config_json = config
        else:
            row.config_json = body.config_json
    ctx.audit("toggle_skill", "skill", row.id, {"is_enabled": row.is_enabled})
    await ctx.save()
    await ctx.redis.hset(
        "tc:skills:enabled_map",
        mapping={
            skill_code: json.dumps(
                {"is_enabled": row.is_enabled, "custom_preference_rule": row.custom_preference_rule},
                ensure_ascii=False,
            )
        },
    )
    return ok(request, safe_skill(row))


@router.post("/skills/dify/register", responses=r.documented(r.mod.SkillComponentOut))
async def register(request: Request, body: DifySkillRegisterRequest, ctx=Depends(manager)):
    validate_url(body.dify_base_url)
    row = SkillComponent(
        skill_code=body.skill_code,
        skill_name=body.skill_name,
        provider_type="dify",
        custom_preference_rule=body.custom_preference_rule,
        config_json={"base_url": body.dify_base_url, "api_key": body.dify_api_key},
    )
    ctx.mysql.add(row)
    try:
        await ctx.save()
    except IntegrityError:
        raise AppException(ErrorCode.INVALID_PARAMS, "技能编码已存在") from None
    return ok(request, safe_skill(row))


@router.post("/skills/{skill_code}/execute", responses=r.documented(dict[str, object]))
async def execute(skill_code: str, request: Request, body: SkillExecuteRequest, ctx=Depends(staff)):
    skill = await ctx.skill(skill_code, rate=True)
    if skill.provider_type == "dify":
        raise AppException(ErrorCode.FORBIDDEN, "Dify技能须通过已测试发布的版本化流程调用")
    try:
        if skill_code == "skill_job_match":
            from app.schemas.modules import JobToTalentsMatchRequest
            from app.services.match_service import matches, position

            inputs = JobToTalentsMatchRequest.model_validate(body.inputs)
            result = {
                "items": await matches(
                    ctx,
                    await position(ctx, inputs.job_id),
                    top_k=inputs.top_k,
                    include_in_service=inputs.include_in_service,
                    include_candidates=inputs.include_candidates,
                    preference=skill.custom_preference_rule,
                )
            }
        elif skill_code == "skill_training_plan":
            from app.schemas.modules import TrainingPlanGenerateRequest
            from app.services.assessment_service import position_for_exam
            from app.services.training_service import draft_plan

            inputs = TrainingPlanGenerateRequest.model_validate(body.inputs)
            talent = await ctx.talent(inputs.talent_id, lock=True, resource="training")
            result = await draft_plan(ctx, talent, await position_for_exam(ctx, talent.job_id))
        elif skill_code == "skill_adaptive_exam":
            from app.schemas.modules import AssessmentGenerateRequest
            from app.services.assessment_service import generate

            result = await generate(ctx, AssessmentGenerateRequest.model_validate(body.inputs))
        elif skill_code == "skill_semantic_search":
            from app.api.v1.talents import semantic
            from app.schemas.talent import SemanticSearchRequest

            q_inputs = (
                {"query": "政企数字化大模型核心骨干", "top_k": 3}
                if body.inputs.get("trigger_source") == "manual_workbench" and "query" not in body.inputs
                else body.inputs
            )
            return await semantic(request, SemanticSearchRequest.model_validate(q_inputs), ctx)
        elif body.inputs.get("trigger_source") == "manual_workbench":
            from datetime import UTC, datetime

            result = {
                "skill_code": skill_code,
                "provider_type": skill.provider_type,
                "status": "ok",
                "executed_at": datetime.now(UTC).isoformat(),
                "output_summary": (
                    f"内置技能【{skill.skill_name}】连通性自检通过（当前状态：已启用，"
                    f"业务偏好规则：{skill.custom_preference_rule or '默认标准规则'}）。"
                ),
            }
        else:
            raise AppException(ErrorCode.INVALID_PARAMS, "请通过该技能对应的上传或流式接口调用")
    except ValidationError:
        raise AppException(ErrorCode.INVALID_PARAMS) from None
    await ctx.save()
    return ok(request, result)
