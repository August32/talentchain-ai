import json
import re
from pathlib import Path

from pydantic import BaseModel
from sqlalchemy import text
from vanna.legacy.base import VannaBase

from app.ai.vanna_engine.guard import guard_sql
from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import AssessmentTask, GrowthEvent, JobMatchResult, TalentArchive, TrainingPlan


class SQLResult(BaseModel):
    sql: str


class VannaContext(VannaBase):
    """Vanna owns few-shot construction; async gateway owns generation and auditing."""

    def __init__(self, examples, ddl):
        super().__init__({"dialect": "PostgreSQL", "max_tokens": 12000})
        self.examples, self.ddl = examples, ddl

    def system_message(self, message):
        return {"role": "system", "content": message}

    def user_message(self, message):
        return {"role": "user", "content": message}

    def assistant_message(self, message):
        return {"role": "assistant", "content": message}

    def generate_embedding(self, data, **kwargs):
        raise RuntimeError("Use async gateway.embed")

    def submit_prompt(self, prompt, **kwargs):
        raise RuntimeError("Use async gateway.structured")

    def get_similar_question_sql(self, question, **kwargs):
        return self.examples

    def get_related_ddl(self, question, **kwargs):
        return self.ddl

    def get_related_documentation(self, question, **kwargs):
        return ["青年人才年龄<=35，高学历为本科/硕士/博士，骨干人才为L3/L4/L5。"]

    def add_question_sql(self, question, sql, **kwargs):
        self.examples.append({"question": question, "sql": sql})
        return str(len(self.examples))

    def add_ddl(self, ddl, **kwargs):
        self.ddl.append(ddl)
        return str(len(self.ddl))

    def add_documentation(self, documentation, **kwargs):
        raise RuntimeError("Training is seeded in Milvus")

    def get_training_data(self, **kwargs):
        return self.examples

    def remove_training_data(self, id, **kwargs):
        raise RuntimeError("Training is managed in Milvus")


def seed_samples():
    return json.loads(Path(__file__).with_name("seed_samples.json").read_text(encoding="utf-8"))


def offline_sql(question):
    samples = seed_samples()
    for sample in samples:
        if question.strip() == sample["question"]:
            return sample["sql"]
    if any(word in question.lower() for word in ("删除", "修改", "插入", "drop ", "delete ", "update ")):
        raise AppException(ErrorCode.SQL_GUARD_BLOCKED)
    if "测评" in question:
        return samples[11 if any(w in question for w in ("排名", "前10")) else 10]["sql"]
    if "培训" in question:
        return samples[12]["sql"]
    if "匹配" in question:
        return samples[13]["sql"]
    if "成长" in question:
        return samples[18]["sql"]
    if not any(
        w in question for w in ("人才", "人员", "员工", "人数", "数量", "部门", "学历", "骨干", "青年")
    ):
        raise AppException(ErrorCode.INVALID_PARAMS, "离线模式请使用示例统计口径，或配置模型后查询")
    group = "dept_name"
    if "学历" in question and not any(w in question for w in ("本科", "硕士", "博士", "部门")):
        group = "highest_education"
    elif "职级" in question or "梯队" in question:
        group = "talent_level"
    elif "性别" in question or "男女" in question:
        group = "gender"
    conditions = ["deleted_at IS NULL"]
    age = re.search(r"(\d+)\s*岁", question)
    if age or "青年" in question:
        conditions.append(f"EXTRACT(YEAR FROM CURRENT_DATE)-birth_year<={int(age[1]) if age else 35}")
    if "本科" in question:
        conditions.append("highest_education IN ('本科','硕士','博士')")
    elif "硕士" in question:
        conditions.append("highest_education IN ('硕士','博士')")
    if "骨干" in question or "L3" in question:
        conditions.append("talent_level IN ('L3','L4','L5')")
    return (
        f"SELECT {group}, COUNT(*) AS cnt FROM talent_archives "
        f"WHERE {' AND '.join(conditions)} GROUP BY {group}"
    )


async def seed_training(vectors, gateway):
    existing = await vectors.query("col_vanna_training", fields=["content_text"])
    contents = {row["content_text"] for row in existing}
    entries = [
        {"sample_type": "sql_pair", "content_text": json.dumps(sample, ensure_ascii=False)}
        for sample in seed_samples()
    ]
    for model in (TalentArchive, AssessmentTask, JobMatchResult, TrainingPlan, GrowthEvent):
        ddl = (
            model.__tablename__
            + "("
            + ", ".join(f"{c.name} {c.type}" for c in model.__table__.columns)
            + ")"
        )
        entries.append({"sample_type": "ddl", "content_text": ddl})
    entries.append(
        {"sample_type": "doc", "content_text": "青年人才年龄<=35；高学历本科/硕士/博士；骨干L3及以上。"}
    )
    missing = [e for e in entries if e["content_text"] not in contents]
    if missing:
        embeddings = await gateway.embed([e["content_text"] for e in missing])
        await vectors.upsert(
            "col_vanna_training",
            [{**e, "embedding": v} for e, v in zip(missing, embeddings, strict=True)],
            auto_id=True,
        )


async def generate_sql(
    gateway, vectors, question, *, failed_sql=None, error=None, history=None, preference=None
):
    vector = (await gateway.embed([question]))[0]
    hits = await vectors.search(
        "col_vanna_training", vector, limit=6, fields=["sample_type", "content_text"]
    )
    examples = []
    for h in hits:
        if h["sample_type"] == "sql_pair":
            try:
                sample = json.loads(h["content_text"])
                if "question" in sample and "sql" in sample:
                    examples.append(sample)
            except ValueError:
                pass
    ddl = [
        m.__tablename__ + "(" + ",".join(c.name for c in m.__table__.columns) + ")"
        for m in (TalentArchive, AssessmentTask, JobMatchResult, TrainingPlan, GrowthEvent)
    ]
    context = VannaContext(examples or seed_samples()[:5], ddl)
    messages = context.get_sql_prompt(
        None, question, context.examples, ddl, context.get_related_documentation(question)
    )
    # Offline mode follows the same sandbox and real read-only DB execution.
    mock_sql = offline_sql(question) if gateway.mock else ""
    result = await gateway.structured(
        "vanna_sql",
        {
            "question": question,
            "vanna_context": messages,
            "failed_sql": failed_sql,
            "error": error,
            "history": history or [],
        },
        SQLResult,
        mock_data={"sql": mock_sql},
        preference=preference,
    )
    return result.sql


async def execute_with_repair(
    db,
    sql,
    repair,
    dept_ids=None,
    *,
    user_id=None,
    talent_ids=None,
    forbidden_columns=None,
    detail_ids=None,
):
    for attempt in range(2):
        guarded = guard_sql(
            sql,
            dept_ids,
            user_id=user_id,
            talent_ids=talent_ids,
            forbidden_columns=forbidden_columns,
            detail_ids=detail_ids,
        )
        try:
            result = await db.execute(text(guarded))  # Sole permitted business SQL sandbox.
            return guarded, [dict(row) for row in result.mappings().all()]
        except Exception as exc:
            await db.rollback()
            if attempt:
                raise AppException(
                    ErrorCode.AI_UPSTREAM_ERROR,
                    "当前统计口径较复杂，建议换一种更具体的问法（例如：统计各部门本科及以上人数）",
                ) from None
            # Pass the database diagnostic, never connection strings/parameters, to the repair prompt.
            diagnostic = getattr(getattr(exc, "orig", None), "sqlstate", None) or type(exc).__name__
            sql = await repair(sql, str(diagnostic))
