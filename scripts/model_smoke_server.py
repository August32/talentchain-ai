"""Temporary loopback-only existing business API with one server-approved live case."""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
os.environ["TC_STANDARD"] = "m0"
os.environ["ACCESS_POLICY_ENABLED"] = "true"

from app.main import app
from model_smoke_runtime import factory


@app.middleware("http")
async def approved_case(request, call_next):
    if (
        request.method == "POST"
        and request.url.path == "/api/v1/training/plans/generate"
        and request.headers.get("Idempotency-Key") == "smoke-real-training-20261217"
    ):
        try:
            body = json.loads(await request.body())
        except ValueError:
            body = None
        if body == {"talent_id": 24, "baseline_assessment_id": 3}:
            request.state.model_execution_factory = factory("training")
    if request.method == "POST" and request.url.path == "/api/v1/ask-data/stream":
        try:
            body = json.loads(await request.body())
        except ValueError:
            body = {}
        approved = {
            "smoke-real-analytics-review": (
                "analytics_review",
                "统计当前在职人才的部门分布，仅用三句话说明分母与明确限制。",
            ),
            "smoke-real-analytics-first": (
                "analytics_first",
                "统计当前在职人才的部门分布，说明分母与未知项。",
            ),
            "smoke-real-analytics-followup": (
                "analytics_followup",
                "沿用上一问口径，再解释各部门占比并说明未知项。",
            ),
        }.get(request.headers.get("X-Smoke-Case"))
        if approved and body.get("question") == approved[1]:
            request.state.model_execution_factory = factory(approved[0])
    return await call_next(request)
