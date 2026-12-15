import pytest
from pydantic import ValidationError

from app.schemas.model_routes import ModelProbeInput, ModelRouteWrite, RunChecksView


def body():
    return {
        "id": 1,
        "route": {
            "scenario": "job_matcher",
            "data_class": "sensitive",
            "capability": "chat",
            "endpoint_ref": "local_primary",
            "model_name": "synthetic-local",
            "priority": 0,
            "status": "active",
        },
    }


@pytest.mark.parametrize(
    "field,value",
    [("api_key", "secret"), ("base_url", "https://untrusted.invalid"), ("actor_id", 2), ("auth_epoch", 1)],
)
def test_route_does_not_accept_secrets_or_identity(field, value):
    data = body()
    data["route"][field] = value
    with pytest.raises(ValidationError):
        ModelRouteWrite.model_validate(data)


@pytest.mark.parametrize("value", [True, 1.0, "1", 0, 2**53])
def test_route_identifiers_are_strict_and_safe(value):
    data = body()
    data["id"] = value
    with pytest.raises(ValidationError):
        ModelRouteWrite.model_validate(data)


def test_probe_cannot_send_business_content_or_select_transport():
    assert ModelProbeInput().mode == "simulated"
    with pytest.raises(ValidationError):
        ModelProbeInput.model_validate({"mode": "live", "prompt": "private", "base_url": "untrusted"})


@pytest.mark.parametrize(
    "items", [[], [{"kind": "independent_review", "status": "not_available", "summary": "无独立复核模型"}]]
)
def test_missing_review_is_not_success(items):
    with pytest.raises(ValidationError):
        RunChecksView.model_validate({"run_id": 1, "status": "passed", "items": items})


def test_generated_model_contract_has_no_drift():
    import importlib.util
    import sys
    from pathlib import Path

    root = Path(__file__).resolve().parents[4]
    sys.path.insert(0, str(root / "scripts"))
    try:
        spec = importlib.util.spec_from_file_location(
            "model_contract_generator", root / "scripts/model_route_contracts.py"
        )
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        for path, expected in module.artifacts().items():
            assert path.read_text(encoding="utf8") == expected
    finally:
        sys.path.remove(str(root / "scripts"))
