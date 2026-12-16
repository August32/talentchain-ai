import runpy
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas.workflows_m8 import WorkflowAction, WorkflowCreate


def test_workflow_rejects_unknown_flow_and_authority_fields():
    with pytest.raises(ValidationError):
        WorkflowCreate(code="write_hr", skill_code="skill_test", workflow_ref="1", reason="test")
    with pytest.raises(ValidationError):
        WorkflowAction(action="publish", expected_version=1, role="admin")
    assert not WorkflowAction(action="publish", expected_version=1).confirmed


def test_workflow_generated_types_match():
    root = Path(__file__).resolve().parents[2]
    generator = runpy.run_path(str(root / "scripts/workflow_contracts.py"))
    assert (root / "frontend/src/types/workflowsM8.ts").read_text(encoding="utf-8") == generator["output"]()
