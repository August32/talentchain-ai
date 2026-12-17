"""Initialize training and align all five corpora to the active embedding model."""

import asyncio
import hashlib
import json
import uuid

from sqlalchemy import select

from app.ai.llm_gateway import LLMGateway
from app.ai.rag.vectors import get_vectors
from app.ai.vanna_engine.engine import seed_training
from app.core.database import get_mysql_db, get_pg_db, get_redis
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import KBDocument, Position
from app.models.pgsql_models import ExamQuestion, TalentArchive
from app.services import workflow_service
from app.services.talent_service import digest


async def embed_rows(gateway, vectors, collection, rows, text_field):
    for start in range(0, len(rows), 20):
        batch = rows[start : start + 20]
        embeddings = await gateway.embed([row[text_field] for row in batch])
        if collection == "col_job_models":
            batch = [
                {**row, "jd_digest": hashlib.sha256(row[text_field].encode()).hexdigest()}
                for row in batch
            ]
        await vectors.upsert(
            collection,
            [{**row, "embedding": embedding} for row, embedding in zip(batch, embeddings, strict=True)],
        )


async def bootstrap_ai():
    gateway = LLMGateway(agent_type="bootstrap", skill_code="skill_semantic_search")
    if not gateway.mock:
        # Startup never spends money or stamps synthetic vectors as provider results.
        await workflow_service.initialize()
        from app.services.model_routes.indexes import initialize

        await initialize()  # Empty isolated collections only; no provider request.
        return
    redis, vectors = get_redis(), get_vectors()
    version = hashlib.sha256(
        json.dumps(
            [
                "v3-full-job-digest",
                gateway.mock,
                gateway.settings.embedding_model,
                gateway.settings.resolved_openai_base_url,
            ]
        ).encode()
    ).hexdigest()
    marker = "tc:skills:enabled_map"
    if (await redis.hgetall(marker)).get("__embedding_version") == version:
        return
    lock, token = "tc:task_prog:ai_bootstrap_lock", uuid.uuid4().hex
    acquired = False
    for _ in range(300):
        if await redis.set(lock, token, nx=True, ex=300):
            acquired = True
            break
        await asyncio.sleep(0.1)
        if (await redis.hgetall(marker)).get("__embedding_version") == version:
            return
    if not acquired:
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "向量索引初始化繁忙，请稍后重试")
    try:
        await workflow_service.initialize()
        async for mysql in get_mysql_db():
            async for pg in get_pg_db():
                talents = (
                    await pg.scalars(select(TalentArchive).where(TalentArchive.deleted_at.is_(None)))
                ).all()
                jobs = (await mysql.scalars(select(Position).where(Position.deleted_at.is_(None)))).all()
                questions = (await pg.scalars(select(ExamQuestion))).all()
                await embed_rows(
                    gateway,
                    vectors,
                    "col_talent_resumes",
                    [
                        {
                            "talent_id": t.id,
                            "dept_id": t.dept_id or 0,
                            "person_status": t.person_status,
                            "highest_education": t.highest_education,
                            "work_years": float(t.work_years),
                            "talent_level": t.talent_level,
                            "resume_digest": digest(t),
                        }
                        for t in talents
                    ],
                    "resume_digest",
                )
                await embed_rows(
                    gateway,
                    vectors,
                    "col_job_models",
                    [
                        {
                            "job_id": j.id,
                            "dept_id": j.dept_id,
                            "min_education": j.min_education,
                            "min_work_years": float(j.min_work_years),
                            "jd_digest": j.jd_raw_text,
                        }
                        for j in jobs
                    ],
                    "jd_digest",
                )
                for start in range(0, len(questions), 20):
                    batch = questions[start : start + 20]
                    embeddings = await gateway.embed([q.stem for q in batch])
                    await vectors.upsert(
                        "col_exam_questions",
                        [
                            {
                                "question_id": q.id,
                                "job_category": q.job_category,
                                "capability_dim": q.capability_dim,
                                "difficulty_level": q.difficulty_level,
                                "question_type": q.question_type,
                                "embedding": v,
                            }
                            for q, v in zip(batch, embeddings, strict=True)
                        ],
                    )
                ids = (
                    await mysql.scalars(
                        select(KBDocument.id).where(
                            KBDocument.deleted_at.is_(None), KBDocument.index_status == "ready"
                        )
                    )
                ).all()
                chunks = (
                    await vectors.query("col_policy_chunks", filter="kb_doc_id in " + json.dumps(list(ids)))
                    if ids
                    else []
                )
                await embed_rows(gateway, vectors, "col_policy_chunks", chunks, "chunk_text")
                await seed_training(vectors, gateway)
                training = await vectors.query("col_vanna_training")
                await embed_rows(gateway, vectors, "col_vanna_training", training, "content_text")
        await redis.hset(marker, mapping={"__embedding_version": version})
    finally:
        await redis.eval(
            "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end",
            1,
            lock,
            token,
        )
