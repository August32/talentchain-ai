import re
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


class Paper(BaseModel):
    questions: list[GeneratedQuestion] = Field(min_length=1, max_length=20)


class SemanticGrade(BaseModel):
    score: float = Field(ge=0, le=100)
    reason: str


class GradeState(TypedDict, total=False):
    questions: list
    answers: list
    total_score: float
    dimension_scores: dict
    report: str


async def generate_paper(ctx, job, talent, body, preference):
    gateway = ctx.gateway("skill_adaptive_exam", "assessment_analyst")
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
        if bank:
            question = bank[(i + talent.id) % len(bank)]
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
                }
            )
        else:
            mock_questions.append(
                {
                    "question_idx": i,
                    "capability_dim": SIX_DIMS[i % 6],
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
                }
            )
    data = await gateway.structured(
        "structured",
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
        Paper,
        mock_data={"questions": mock_questions},
        preference=preference,
    )
    if len(data.questions) != body.question_count or any(not q.reference_answer for q in data.questions):
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "试卷题量或答案结构无效")
    return [{**q.model_dump(), "question_idx": i} for i, q in enumerate(data.questions)]


def validate_answers(questions, answers):
    indices = [a["question_idx"] for a in answers]
    if len(indices) != len(set(indices)) or any(
        i not in {q["question_idx"] for q in questions} for i in indices
    ):
        raise AppException(ErrorCode.INVALID_PARAMS, "题号重复或不属于本试卷")


async def grade(ctx, questions, answers, *, model_fields=None):
    validate_answers(questions, answers)
    gateway = ctx.gateway("skill_adaptive_exam", "assessment_analyst")

    async def evaluate(state):
        response = {a["question_idx"]: a["answer"] for a in state["answers"]}
        scores, weights, dimensions = [], [], {}
        for question in state["questions"]:
            answer = response.get(question["question_idx"], "")
            reference = question["reference_answer"] or ""
            if question["question_type"] == "scenario" and answer.strip():
                if model_fields is not None and model_fields.get("answers_json") != "reveal":
                    raise AppException(
                        ErrorCode.FORBIDDEN, "答卷已保存，模型尚无阅卷字段许可，请联系测评负责人"
                    )
                await ctx.recheck_access()
                result = await gateway.structured(
                    "structured",
                    {
                        "scene": "主观题语义阅卷",
                        "stem": question["stem"],
                        "reference_answer": reference,
                        "answer": answer,
                    },
                    SemanticGrade,
                    mock_data={"score": min(100, 40 + len(answer) * 2), "reason": "按作答覆盖度评价"},
                )
                score = result.score
            else:

                def normalize(text):
                    return set(re.findall(r"[A-Z]", text.upper()))

                score = 100 if answer.strip() and normalize(answer) == normalize(reference) else 0
            weight = question.get("score_weight", 10)
            scores.append(score * weight)
            weights.append(weight)
            dimensions.setdefault(question["capability_dim"], []).append((score, weight))
        total = round(sum(scores) / max(1, sum(weights)), 2)
        radar = {
            dim: round(sum(s * w for s, w in values) / max(1, sum(w for _, w in values)), 2)
            if values
            else 0
            for dim, values in dimensions.items()
        }
        return {"total_score": total, "dimension_scores": radar}

    async def report(state):
        await ctx.recheck_access()
        if model_fields is not None and model_fields.get("dimension_scores") != "reveal":
            return {"report": "已完成程序评分，当前模型字段许可不足，未生成 AI 研判。"}
        text = "".join(
            [
                chunk
                async for chunk in gateway.stream(
                    "analysis",
                    {
                        "scene": "能力测评研判",
                        "total_score": state["total_score"],
                        "dimension_scores": state["dimension_scores"],
                    },
                    mock_text=f"本次测评得分{state['total_score']}，未覆盖维度不推断掌握程度；低于岗位标准的维度建议针对性培训。",
                )
            ]
        )
        return {"report": text}

    graph = StateGraph(GradeState)
    graph.add_node("evaluate", evaluate)
    graph.add_node("report", report)
    graph.add_edge(START, "evaluate")
    graph.add_edge("evaluate", "report")
    graph.add_edge("report", END)
    return await graph.compile().ainvoke({"questions": questions, "answers": answers})
