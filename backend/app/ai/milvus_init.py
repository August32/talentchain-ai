"""Milvus 2.4+ 五大独立 1024 维 Collection 初始化器与确定性语义特征哈希向量工具 (对齐 03 §4.1 & 04 §4.1)."""

import hashlib
import logging
import math
import os
import re

from pymilvus import DataType, MilvusClient

logger = logging.getLogger(__name__)

EMBEDDING_DIM = 1024

COL_TALENT_RESUMES = "col_talent_resumes"
COL_JOB_MODELS = "col_job_models"
COL_POLICY_CHUNKS = "col_policy_chunks"
COL_EXAM_QUESTIONS = "col_exam_questions"
COL_VANNA_TRAINING = "col_vanna_training"

ALL_COLLECTIONS = (
    COL_TALENT_RESUMES,
    COL_JOB_MODELS,
    COL_POLICY_CHUNKS,
    COL_EXAM_QUESTIONS,
    COL_VANNA_TRAINING,
)


def deterministic_text_vector(text: str, dim: int = EMBEDDING_DIM) -> list[float]:
    """基于中英文词元与字符 N-gram 特征哈希生成 L2 归一化 1024 维向量.

    用于 SEED_DEMO_DATA 离线秒级灌库与 AI_MOCK_MODE 无 Key 仿真检索，
    共享业务词汇（如“大模型”、“政务数字化”、“晋升”）的文本在 Milvus COSINE 度量下具备真实高相似度。
    """
    cleaned = re.sub(r"\s+", " ", (text or "").strip().lower())
    if not cleaned:
        vec = [0.0] * dim
        vec[0] = 1.0
        return vec

    vec = [0.0] * dim
    tokens: list[str] = re.findall(r"[a-z0-9_+#.-]{2,}|[\u4e00-\u9fff]", cleaned)
    # 构造 1-gram + 2-gram + 3-gram 捕获中文短语语义
    features: list[tuple[str, float]] = []
    for tok in tokens:
        features.append((tok, 1.0))
    for i in range(len(tokens) - 1):
        features.append((tokens[i] + tokens[i + 1], 1.6))
    for i in range(len(tokens) - 2):
        features.append((tokens[i] + tokens[i + 1] + tokens[i + 2], 2.0))

    for feat, weight in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        h_val = int.from_bytes(digest, "little")
        idx = h_val % dim
        sign = 1.0 if ((h_val >> 32) & 1) == 0 else -1.0
        vec[idx] += sign * weight

    norm = math.sqrt(sum(v * v for v in vec))
    if norm < 1e-9:
        vec[0] = 1.0
        return vec
    return [round(v / norm, 6) for v in vec]


def get_milvus_client(
    host: str | None = None,
    port: int | str | None = None,
    db_name: str | None = None,
) -> MilvusClient:
    """获取隔离在专属 database 下的 MilvusClient 实例（不污染宿主机其他项目集合）."""
    resolved_host = host or os.getenv("MILVUS_HOST", "127.0.0.1")
    resolved_port = str(port or os.getenv("MILVUS_PORT", "19530"))
    resolved_db = db_name or os.getenv("MILVUS_DB_NAME", "talentchain_2026")
    uri = f"http://{resolved_host}:{resolved_port}"

    admin_client = MilvusClient(uri=uri)
    existing_dbs = admin_client.list_databases()
    if resolved_db not in existing_dbs:
        admin_client.create_database(db_name=resolved_db)
        logger.info("已创建 Milvus 专属数据库: %s", resolved_db)
    admin_client.close()

    return MilvusClient(uri=uri, db_name=resolved_db)


def init_milvus_collections(client: MilvusClient | None = None) -> dict[str, bool]:
    """幂等创建并加载 04 §4.1 定义的五大 1024 维 HNSW + COSINE 向量集合."""
    own_client = client is None
    mc = client or get_milvus_client()
    created_status: dict[str, bool] = {}

    try:
        # 1. col_talent_resumes
        if not mc.has_collection(COL_TALENT_RESUMES):
            schema = mc.create_schema(auto_id=False, enable_dynamic_field=False)
            schema.add_field("talent_id", DataType.INT64, is_primary=True)
            schema.add_field("dept_id", DataType.INT64)
            schema.add_field("person_status", DataType.VARCHAR, max_length=32)
            schema.add_field("highest_education", DataType.VARCHAR, max_length=32)
            schema.add_field("work_years", DataType.FLOAT)
            schema.add_field("talent_level", DataType.VARCHAR, max_length=16)
            schema.add_field("resume_digest", DataType.VARCHAR, max_length=4096)
            schema.add_field("embedding", DataType.FLOAT_VECTOR, dim=EMBEDDING_DIM)

            idx = mc.prepare_index_params()
            idx.add_index(
                field_name="embedding",
                index_type="HNSW",
                metric_type="COSINE",
                params={"M": 16, "efConstruction": 200},
            )
            idx.add_index(field_name="dept_id", index_type="STL_SORT")
            mc.create_collection(collection_name=COL_TALENT_RESUMES, schema=schema, index_params=idx)
            created_status[COL_TALENT_RESUMES] = True
        else:
            mc.load_collection(COL_TALENT_RESUMES)
            created_status[COL_TALENT_RESUMES] = False

        # 2. col_job_models
        if not mc.has_collection(COL_JOB_MODELS):
            schema = mc.create_schema(auto_id=False, enable_dynamic_field=False)
            schema.add_field("job_id", DataType.INT64, is_primary=True)
            schema.add_field("dept_id", DataType.INT64)
            schema.add_field("min_education", DataType.VARCHAR, max_length=32)
            schema.add_field("min_work_years", DataType.FLOAT)
            schema.add_field("jd_digest", DataType.VARCHAR, max_length=4096)
            schema.add_field("embedding", DataType.FLOAT_VECTOR, dim=EMBEDDING_DIM)

            idx = mc.prepare_index_params()
            idx.add_index(
                field_name="embedding",
                index_type="HNSW",
                metric_type="COSINE",
                params={"M": 16, "efConstruction": 200},
            )
            idx.add_index(field_name="dept_id", index_type="STL_SORT")
            mc.create_collection(collection_name=COL_JOB_MODELS, schema=schema, index_params=idx)
            created_status[COL_JOB_MODELS] = True
        else:
            mc.load_collection(COL_JOB_MODELS)
            created_status[COL_JOB_MODELS] = False

        # 3. col_policy_chunks
        if not mc.has_collection(COL_POLICY_CHUNKS):
            schema = mc.create_schema(auto_id=True, enable_dynamic_field=False)
            schema.add_field("chunk_id", DataType.INT64, is_primary=True, auto_id=True)
            schema.add_field("kb_doc_id", DataType.INT64)
            schema.add_field("visibility_level", DataType.VARCHAR, max_length=32)
            schema.add_field("doc_title", DataType.VARCHAR, max_length=255)
            schema.add_field("section_title", DataType.VARCHAR, max_length=255)
            schema.add_field("chunk_text", DataType.VARCHAR, max_length=2048)
            schema.add_field("embedding", DataType.FLOAT_VECTOR, dim=EMBEDDING_DIM)

            idx = mc.prepare_index_params()
            idx.add_index(
                field_name="embedding",
                index_type="HNSW",
                metric_type="COSINE",
                params={"M": 16, "efConstruction": 200},
            )
            idx.add_index(field_name="kb_doc_id", index_type="STL_SORT")
            idx.add_index(field_name="visibility_level", index_type="INVERTED")
            mc.create_collection(collection_name=COL_POLICY_CHUNKS, schema=schema, index_params=idx)
            created_status[COL_POLICY_CHUNKS] = True
        else:
            mc.load_collection(COL_POLICY_CHUNKS)
            created_status[COL_POLICY_CHUNKS] = False

        # 4. col_exam_questions
        if not mc.has_collection(COL_EXAM_QUESTIONS):
            schema = mc.create_schema(auto_id=False, enable_dynamic_field=False)
            schema.add_field("question_id", DataType.INT64, is_primary=True)
            schema.add_field("job_category", DataType.VARCHAR, max_length=64)
            schema.add_field("capability_dim", DataType.VARCHAR, max_length=64)
            schema.add_field("difficulty_level", DataType.VARCHAR, max_length=16)
            schema.add_field("question_type", DataType.VARCHAR, max_length=16)
            schema.add_field("embedding", DataType.FLOAT_VECTOR, dim=EMBEDDING_DIM)

            idx = mc.prepare_index_params()
            idx.add_index(
                field_name="embedding",
                index_type="HNSW",
                metric_type="COSINE",
                params={"M": 16, "efConstruction": 200},
            )
            idx.add_index(field_name="job_category", index_type="INVERTED")
            mc.create_collection(collection_name=COL_EXAM_QUESTIONS, schema=schema, index_params=idx)
            created_status[COL_EXAM_QUESTIONS] = True
        else:
            mc.load_collection(COL_EXAM_QUESTIONS)
            created_status[COL_EXAM_QUESTIONS] = False

        # 5. col_vanna_training
        if not mc.has_collection(COL_VANNA_TRAINING):
            schema = mc.create_schema(auto_id=True, enable_dynamic_field=False)
            schema.add_field("sample_id", DataType.INT64, is_primary=True, auto_id=True)
            schema.add_field("sample_type", DataType.VARCHAR, max_length=16)
            schema.add_field("content_text", DataType.VARCHAR, max_length=4096)
            schema.add_field("embedding", DataType.FLOAT_VECTOR, dim=EMBEDDING_DIM)

            idx = mc.prepare_index_params()
            idx.add_index(
                field_name="embedding",
                index_type="HNSW",
                metric_type="COSINE",
                params={"M": 16, "efConstruction": 200},
            )
            idx.add_index(field_name="sample_type", index_type="INVERTED")
            mc.create_collection(collection_name=COL_VANNA_TRAINING, schema=schema, index_params=idx)
            created_status[COL_VANNA_TRAINING] = True
        else:
            mc.load_collection(COL_VANNA_TRAINING)
            created_status[COL_VANNA_TRAINING] = False

        return created_status
    finally:
        if own_client:
            mc.close()
