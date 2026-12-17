"""Five bounded synthetic model components, distinct from actual business API checks."""

import asyncio
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
os.environ["TC_STANDARD"] = "m0"
os.environ["ACCESS_POLICY_ENABLED"] = "true"


from app.ai.agents.archive_parser import ResumeExtraction
from app.ai.agents.assessment_analyst import AssessmentPaper
from app.ai.agents.job_matcher import MatchExplanation
from app.core.database import close_db_and_redis
from app.core.exceptions import AppException
from model_smoke_runtime import STATE, context, factory


async def main():
    results = []
    async with context() as ctx:
        for case in [
            "resume",
            "match",
            "policy_supported",
            "policy_refusal",
            "assessment_repair",
        ]:
            output = STATE / (case + ".json")
            if (
                output.exists()
                and json.loads(output.read_text(encoding="utf-8"))["status"] == "passed"
            ):
                results.append(json.loads(output.read_text(encoding="utf-8")))
                continue
            ctx.model_execution_factory = factory(case)
            gateway = ctx.gateway("synthetic_smoke_component", case)
            try:
                if case == "resume":
                    value = await gateway.structured(
                        "resume_parse",
                        {
                            "raw_resume_text": "纯合成人物：姓名：合成测试员甲；本科；5年Python与SQL开发经验；参与RAG检索项目。未提供电话、邮箱或出生年份。"
                        },
                        ResumeExtraction,
                        mock_data={},
                        max_tokens=1024,
                    )
                    assert value.basic_info.full_name == "合成测试员甲"
                    assert (
                        value.basic_info.phone is None
                        and value.basic_info.email is None
                    )
                    assert value.basic_info.work_years == 5
                    detail = value.model_dump(mode="json")
                elif case == "match":
                    value = await gateway.structured(
                        "job_match",
                        {
                            "job_model_json": {
                                "job_name": "合成Python岗位",
                                "required_skills_json": ["Python", "SQL"],
                                "standard_radar_json": {"专业技术": 80},
                            },
                            "candidate_archive_json": {
                                "digest": "纯合成候选，Python与SQL五年经验；无管理履历",
                                "radar_scores": {"专业技术": 80},
                            },
                            "vector_similarity_score": 80,
                        },
                        MatchExplanation,
                        mock_data={},
                        max_tokens=1024,
                    )
                    assert 0 <= value.total_score <= 100 and value.explanation
                    detail = value.model_dump(mode="json")
                elif case.startswith("policy"):
                    evidence = (
                        [
                            {
                                "id": "来源1",
                                "snippet": "合成制度示例：岗位调级必须核实证据并经独立HR复核审批，未经批准不得生效。",
                            }
                        ]
                        if case == "policy_supported"
                        else []
                    )
                    text = "".join(
                        [
                            part
                            async for part in gateway.stream(
                                "policy_rag",
                                {
                                    "question": "岗位调级可以未经HR审批直接生效吗？"
                                    if evidence
                                    else "企业是否报销购买月球房产的费用？",
                                    "retrieved_chunks_with_id": evidence,
                                },
                                mock_text="",
                            )
                        ]
                    )
                    if evidence:
                        assert "[来源1]" in text and ("不" in text or "必须" in text)
                    else:
                        assert "未检索" in text and "[来源" not in text
                    detail = {
                        "text": text,
                        "retrieval": "fixed_authorized_synthetic_fixture_not_live_RAG",
                    }
                else:
                    value = await gateway.structured(
                        "assessment_m7_generate",
                        {
                            "job_name": "合成数智岗位",
                            "job_model": {
                                "专业技术": 70,
                                "数智应用": 70,
                                "业务理解": 70,
                            },
                            "radar_scores": {
                                "专业技术": 60,
                                "数智应用": 60,
                                "业务理解": 60,
                            },
                            "difficulty_level": "L3",
                            "question_count": 3,
                            "question_bank": [],
                        },
                        AssessmentPaper,
                        mock_data={},
                        max_tokens=2048,
                    )
                    assert (
                        len(value.questions) == 3
                        and any(
                            q.question_type in ("single", "multi")
                            for q in value.questions
                        )
                        and any(q.question_type == "scenario" for q in value.questions)
                    )
                    assert all(q.reference_answer and q.rubric for q in value.questions)
                    detail = value.model_dump(mode="json")
                result = {
                    "case": case,
                    "status": "passed",
                    "boundary": "model_component_not_full_business_chain",
                    "detail": detail,
                }
            except (AppException, ValueError, TypeError, AttributeError) as exc:
                result = {
                    "case": case,
                    "status": "failed",
                    "error_type": type(exc).__name__,
                }
            output.write_text(
                json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            results.append(result)
            print(
                json.dumps({k: v for k, v in result.items() if k != "detail"}),
                flush=True,
            )
            await ctx.mysql.rollback()
            await ctx.pg.rollback()
    await close_db_and_redis()
    (STATE / "components.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    asyncio.run(main())
