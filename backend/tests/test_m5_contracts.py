"""M5 boundary and generated wire drift checks; no external services."""
import runpy
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas.knowledge import GraphPathsRequest, PolicyQuestion, PolicySource
from app.services.policy_files import policy_key


def test_generated_knowledge_contract():
    root = Path(__file__).resolve().parents[2]
    generator = runpy.run_path(str(root / "scripts/knowledge_contracts.py"))
    assert (root / "frontend/src/types/knowledge.ts").read_text(encoding="utf-8") == generator["output"]()


def test_m5_bounds():
    assert PolicyQuestion(question="制度规定").retrieval_mode == "single"
    for hops in (0, 4):
        with pytest.raises(ValidationError):
            GraphPathsRequest(entity_key="example", hops=hops)
    source = dict(evidence_id="e1", kb_doc_id=1, policy_version_id=1, chunk_id=1,
                  doc_title="合成制度", version_no=1, clause="第一条", locator={},
                  snippet="合成原文", retrieval_round=1, score=0.35)
    assert PolicySource.model_validate(source).score == 0.35
    with pytest.raises(ValidationError):
        PolicySource.model_validate({**source, "score": 0.349})


@pytest.mark.parametrize("key", [
    "resumes/x.pdf", "policies/../x", "policies/C:x", "policies/a/b", "policies/a\\b",
])
def test_policy_key_rejects_untrusted_paths(key):
    from app.core.exceptions import AppException

    with pytest.raises(AppException):
        policy_key(key)
