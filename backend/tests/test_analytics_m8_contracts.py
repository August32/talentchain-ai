import runpy
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas.analytics_m8 import AnalyticsResult, AnalyticsScope


def test_scope_is_intent_not_authorization():
    with pytest.raises(ValidationError):
        AnalyticsScope(metric="structure", authorized=True)
    with pytest.raises(ValidationError):
        AnalyticsScope(metric="structure", start_date="2026-12-16", end_date="2026-01-01")


def test_missing_statistics_cannot_be_reported_as_zero():
    data = dict(query_id="q1", scope={"metric": "structure"},
                data_as_of="2026-12-16T00:00:00Z", status="unavailable")
    assert AnalyticsResult(**data).total is None
    with pytest.raises(ValidationError):
        AnalyticsResult(**data, total=0)
    with pytest.raises(ValidationError):
        AnalyticsResult(**{**data, "status": "clarification_required"})


def test_generated_analytics_types_match():
    root = Path(__file__).resolve().parents[2]
    generator = runpy.run_path(str(root / "scripts/analytics_contracts.py"))
    assert (root / "frontend/src/types/analyticsM8.ts").read_text(encoding="utf-8") == generator["output"]()


def test_openapi_declares_first_gate_contracts():
    from app.main import app

    schema = app.openapi()
    paths = schema["paths"]
    request = paths["/api/v1/ask-data/stream"]["post"]["requestBody"]
    assert request["content"]["application/json"]["schema"]["$ref"].endswith("AnalyticsAskRequest")
    assert "/api/v1/dashboard/metrics" in paths
    operation = paths["/api/v1/ask-data/exports"]["post"]
    assert any(p["name"] == "Idempotency-Key" and p["required"] for p in operation["parameters"])
    assert "/api/v1/ask-data/exports/{task_id}/download" in paths
