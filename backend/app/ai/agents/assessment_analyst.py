from typing import TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import ExamQuestion
from app.schemas.modules import ExamQuestionItem

SIX_DIMS = ("专业技术", "数智应用", "业务理解", "项目协同", "创新突破", "管理潜质")


class GeneratedQuestion(ExamQuestionItem):
    reference_answer: str = Field(min_length=1)
    score_weight: int = Field(default=10, ge=1, le=100)
    rubric: dict[str, str] = Field(default_factory=lambda: {"correctness": "按参考答案程序核验"})
    knowledge_point: str = "岗位能力"


class Paper(BaseModel):
    questions: list[GeneratedQuestion] = Field(min_length=1, max_length=20)


class AssessmentGeneratedQuestion(GeneratedQuestion):
    rubric: dict[str, str] = Field(min_length=1)


class AssessmentPaper(BaseModel):
    questions: list[AssessmentGeneratedQuestion] = Field(min_length=1, max_length=20)


class CriterionGrade(BaseModel):
    criterion: str
    score: float = Field(ge=0, le=100, allow_inf_nan=False)
    reason: str
    evidence_quote: str


class SemanticGrade(BaseModel):
    criteria: list[CriterionGrade] = Field(min_length=1)


class GradeState(TypedDict, total=False):
    questions: list
    answers: list
    total_score: float
    dimension_scores: dict
    report: str
    items: list


async def generate_paper(ctx, job, talent, body, preference):
    gateway = ctx.gateway("skill_adaptive_exam", "assessment_analyst")
    if not gateway.mock and gateway.execution is None:
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "需要M4受控模型执行器")
    vector = (await gateway.embed([job.jd_raw_text + " " + body.difficulty_level]))[0]
    hits = await ctx.vectors.search(
        "col_exam_questions",
        vector,
        filter=f'job_category in ["{job.job_category}"]',
        limit=20,
        fields=["question_id"],
    )
    ids = [h["question_id"] for h in hits]
    stmt = select(ExamQuestion).where(ExamQuestion.job_category == job.job_category)
    if ids:
        stmt = stmt.where(ExamQuestion.id.in_(ids))
    bank = (await ctx.pg.scalars(stmt.limit(20))).all()
    mock_questions = []
    for i in range(body.question_count):
        if i < len(bank):
            question = bank[i]
            mock_questions.append(
                {
                    **{
                        k: getattr(question, k)
                        for k in (
                            "capability_dim",
                            "question_type",
                            "stem",
                            "options_json",
                            "reference_answer",
                            "score_weight",
                        )
                    },
                    "question_idx": i,
                    "rubric": {"correctness": "按参考答案程序核验"},
                }
            )
        else:
            mock_questions.append(
                {
                    "question_idx": i,
                    "capability_dim": (list(job.standard_radar_json) or list(SIX_DIMS))[
                        i % len(job.standard_radar_json or SIX_DIMS)
                    ],
                    "question_type": "single",
                    "stem": f"{talent.full_name}的{job.job_name}岗位场景{i + 1}："
                    "发现AI建议涉及人事变更时，应首先采取哪项措施？",
                    "options_json": [
                        "A.核实证据并提交HR确认",
                        "B.不经审核执行",
                        "C.删除审计记录",
                        "D.共享个人账号",
                    ],
                    "reference_answer": "A",
                    "score_weight": 10,
                    "rubric": {"correctness": "按参考答案程序核验"},
                }
            )
    if body.question_count >= 3:
        if not any(q["question_type"] in ("single", "multi") for q in mock_questions):
            mock_questions[0].update(
                question_type="single",
                stem=f"{job.job_name}：请选择遵守审批要求的处理方式。",
                options_json=["A.核实后提交审批", "B.直接执行"],
                reference_answer="A",
                rubric={"correctness": "选择A得满分，其他选项不得分"},
            )
        if not any(q["question_type"] == "scenario" for q in mock_questions):
            mock_questions[-1].update(
                question_type="scenario",
                stem=f"{job.job_name}：AI建议涉及人事变更时，说明核实与审批步骤。",
                options_json=None,
                reference_answer="核实证据和适用范围，提交HR审批，获批后执行并保留审计。",
                rubric={"evidence": "说明核实证据及适用范围", "approval": "说明独立HR审批及获批后执行留痕"},
            )
    data = await gateway.structured(
        "assessment_m7_generate",
        {
            "scene": "按岗差异化出卷",
            "job_name": job.job_name,
            "job_model": job.standard_radar_json,
            "talent_id": talent.id,
            "radar_scores": talent.radar_scores,
            "difficulty_level": body.difficulty_level,
            "question_count": body.question_count,
            "question_bank": [
                {
                    k: getattr(q, k)
                    for k in ("stem", "capability_dim", "question_type", "options_json", "reference_answer")
                }
                for q in bank
            ],
        },
        AssessmentPaper,
        mock_data={"questions": mock_questions},
        preference=preference,
        max_tokens=min(4096, body.question_count * 500 + 128),
    )
    if len(data.questions) != body.question_count or any(not q.reference_answer for q in data.questions):
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "试卷题量或答案结构无效")
    dimensions = set(job.standard_radar_json or SIX_DIMS)
    stems = [question.stem.strip() for question in data.questions]
    if (len(stems) != len(set(stems)) or any(not stem for stem in stems)
            or any(question.capability_dim not in dimensions for question in data.questions)):
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "试卷题干重复、为空或超出岗位维度，草稿未派发")
    types = {question.question_type for question in data.questions}
    if body.question_count >= 3 and ("scenario" not in types or not types & {"single", "multi"}):
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "按岗生成试卷必须同时包含客观题和情景题")
    return [{**q.model_dump(), "question_idx": i} for i, q in enumerate(data.questions)]


def validate_answers(questions, answers):
    indices = [a["question_idx"] for a in answers]
    if len(indices) != len(set(indices)) or any(
        i not in {q["question_idx"] for q in questions} for i in indices
    ):
        raise AppException(ErrorCode.INVALID_PARAMS, "题号重复或不属于本试卷")


async def grade(ctx, questions, answers, *, model_fields=None):
    from app.services.assessments.scoring import aggregate, choice_score

    validate_answers(questions, answers)
    gateway = ctx.gateway("skill_adaptive_exam", "assessment_analyst")

    async def evaluate(state):
        response = {a["question_idx"]: a["answer"] for a in state["answers"]}
        items = []
        for question in state["questions"]:
            answer = response.get(question["question_idx"], "")
            if question["question_type"] == "scenario" and answer.strip() and model_fields is not None:
                if any(
                    model_fields.get(field) != "reveal" for field in ("answers_json", "questions_snapshot")
                ):
                    raise AppException(ErrorCode.FORBIDDEN, "模型没有阅卷字段许可")
            rubric = question.get("rubric")
            if not rubric:
                raise AppException(ErrorCode.INVALID_PARAMS, "冻结试卷缺少原评分量规")
            criteria = []
            if question["question_type"] == "scenario" and answer.strip():
                if not gateway.mock and gateway.execution is None:
                    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "需要M4受控模型执行器")
                await ctx.recheck_access()
                result = await gateway.structured(
                    "assessment_m7_grade",
                    {
                        "stem": question["stem"],
                        "reference_answer": question["reference_answer"],
                        "rubric": rubric,
                        "answer": answer,
                    },
                    SemanticGrade,
                    mock_data={
                        "criteria": [
                            {
                                "criterion": key,
                                "score": 0,
                                "reason": "受控模拟，待人工复核",
                                "evidence_quote": answer,
                            }
                            for key in rubric
                        ]
                    },
                )
                if len(result.criteria) != len(rubric) or {c.criterion for c in result.criteria} != set(
                    rubric
                ):
                    raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "阅卷量规项目不一致")
                for criterion in result.criteria:
                    if not criterion.evidence_quote or criterion.evidence_quote not in answer:
                        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "评分证据不在原作答中")
                criteria = [c.model_dump() for c in result.criteria]
                score = sum(c.score for c in result.criteria) / len(result.criteria)
            else:
                score = choice_score(question["question_type"], answer, question["reference_answer"])
                criteria = [
                    {
                        "criterion": key,
                        "score": score,
                        "reason": "程序核验或未作答",
                        "evidence_quote": answer,
                    }
                    for key in rubric
                ]
            items.append(
                {
                    **question,
                    "answer": answer,
                    "score": score,
                    "criteria": criteria,
                    "evidence_quote": answer,
                    "grading_method": "rubric_model"
                    if question["question_type"] == "scenario" and answer.strip()
                    else "program",
                    "review_required": question["question_type"] == "scenario",
                }
            )
        result = aggregate(items)
        return {
            **result,
            "items": items,
            "report": f"程序汇总得分{result['total_score']}；主观题需独立人工复核，未覆盖维度不推断。",
        }

    graph = StateGraph(GradeState)
    graph.add_node("evaluate", evaluate)
    graph.add_edge(START, "evaluate")
    graph.add_edge("evaluate", END)
    return await graph.compile().ainvoke({"questions": questions, "answers": answers})
