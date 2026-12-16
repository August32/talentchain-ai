# ruff: noqa: E501
"""开箱即用政企全链路演示种子数据包 (SEED_DEMO_DATA=true，严格对齐 04 §5.2 & 06 T-02).

可作为服务启动钩子幂等调用，也可直接命令行独立运行：
    uv run python -m app.services.seed_service
"""

import asyncio
import hashlib
import logging
import os
from dataclasses import asdict, dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from random import Random
from typing import Any

import bcrypt
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.ai.milvus_init import (
    COL_EXAM_QUESTIONS,
    COL_JOB_MODELS,
    COL_POLICY_CHUNKS,
    COL_TALENT_RESUMES,
    COL_VANNA_TRAINING,
    deterministic_text_vector,
    get_milvus_client,
    init_milvus_collections,
)
from app.models.mysql_models import (
    Department,
    HITLApproval,
    KBDocument,
    Notification,
    Position,
    SkillComponent,
    TrainingCourse,
    User,
)
from app.models.pgsql_models import (
    AssessmentTask,
    ExamQuestion,
    GrowthEvent,
    JobMatchResult,
    TalentArchive,
    TrainingPlan,
)
from app.services.access.provision import insert_accounts
from app.services.tasks.ledger import digest

logger = logging.getLogger(__name__)

DEMO_DEFAULT_PASSWORD = "Talent@2026"

SIX_DIMS = ("专业技术", "数智应用", "业务理解", "项目协同", "创新突破", "管理潜质")


def _hash_password(raw: str) -> str:
    return bcrypt.hashpw(raw.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def _build_20_talents(
    dept_map: dict[str, Department],
    pos_map: dict[str, Position],
    emp_user_id: int,
) -> list[dict[str, Any]]:
    """构造 20 份覆盖 14 在职 + 6 外部储备、不同年龄/学历/职级的逼真政企数智人才数据."""
    specs = [
        # (姓名, 性别, 出生年, 学历, 院校, 专业, 年限, 等级, 潜力, 状态, 部门码, 岗位名, 技能列表, 雷达6分, 绑定user)
        (
            "张伟",
            "男",
            1994,
            "硕士",
            "浙江大学",
            "计算机科学与技术",
            6.5,
            "L3",
            "A",
            "in_service",
            "DEPT_RND",
            "大模型全栈工程师",
            ["Python", "FastAPI", "LangGraph", "Milvus", "React", "政务大模型"],
            [86, 84, 78, 85, 80, 72],
            emp_user_id,
        ),
        (
            "林清源",
            "女",
            1991,
            "博士",
            "清华大学",
            "人工智能与模式识别",
            8.0,
            "L5",
            "A",
            "in_service",
            "DEPT_AI",
            "AI智能体架构师",
            ["LangGraph", "多智能体编排", "RAG架构", "vLLM", "大模型评测", "政企私有化"],
            [95, 96, 88, 90, 94, 86],
            None,
        ),
        (
            "陈思远",
            "男",
            1993,
            "硕士",
            "上海交通大学",
            "软件工程",
            7.0,
            "L4",
            "A",
            "in_service",
            "DEPT_AI",
            "AI智能体架构师",
            ["LangChain", "LangGraph", "Milvus", "Dify", "知识图谱", "Python"],
            [90, 92, 84, 86, 89, 80],
            None,
        ),
        (
            "王海涛",
            "男",
            1987,
            "硕士",
            "武汉大学",
            "数据科学与大数据技术",
            13.0,
            "L4",
            "B",
            "in_service",
            "DEPT_DATA",
            "数据治理高级专家",
            ["PostgreSQL", "MySQL", "主数据治理", "Vanna", "NL2SQL", "政务数据资产"],
            [89, 82, 91, 88, 78, 85],
            None,
        ),
        (
            "赵梦琪",
            "女",
            1996,
            "硕士",
            "南京大学",
            "情报学与知识工程",
            4.5,
            "L3",
            "A",
            "in_service",
            "DEPT_DATA",
            "数据治理高级专家",
            ["数据血缘", "PostgreSQL", "RAG知识库", "Embedding调优", "Python"],
            [84, 88, 83, 85, 86, 75],
            None,
        ),
        (
            "周明轩",
            "男",
            1995,
            "本科",
            "电子科技大学",
            "软件工程",
            6.0,
            "L3",
            "A",
            "in_service",
            "DEPT_RND",
            "大模型全栈工程师",
            ["FastAPI", "React", "TypeScript", "SQLAlchemy", "Docker", "LangChain"],
            [85, 83, 79, 84, 81, 74],
            None,
        ),
        (
            "刘雅楠",
            "女",
            1997,
            "本科",
            "西安电子科技大学",
            "数字媒体技术",
            4.0,
            "L3",
            "A",
            "in_service",
            "DEPT_RND",
            "前端可视化开发工程师",
            ["React 19", "TypeScript", "Tailwind CSS", "ECharts", "流式交互UI"],
            [86, 80, 81, 88, 84, 73],
            None,
        ),
        (
            "孙浩然",
            "男",
            1998,
            "本科",
            "北京邮电大学",
            "计算机科学",
            3.5,
            "L2",
            "A",
            "in_service",
            "DEPT_RND",
            "大模型全栈工程师",
            ["Python", "FastAPI", "Redis", "PostgreSQL", "Prompt工程"],
            [78, 81, 74, 80, 82, 68],
            None,
        ),
        (
            "吴佳怡",
            "女",
            1999,
            "本科",
            "华中科技大学",
            "信息管理与信息系统",
            2.5,
            "L2",
            "B",
            "in_service",
            "DEPT_GOV",
            "政务数智解决方案专家",
            ["政务数字化转型", "需求分析", "Dify工作流", "解决方案撰写"],
            [74, 79, 85, 86, 77, 72],
            None,
        ),
        (
            "郑国栋",
            "男",
            1985,
            "本科",
            "山东大学",
            "公共事业管理",
            15.0,
            "L4",
            "B",
            "in_service",
            "DEPT_GOV",
            "政务数智解决方案专家",
            ["政企信息化规划", "大型项目交付", "信创适配", "数字政府标准"],
            [80, 76, 94, 92, 75, 90],
            None,
        ),
        (
            "何晓彤",
            "女",
            1996,
            "硕士",
            "中国人民大学",
            "人力资源管理",
            4.5,
            "L3",
            "A",
            "in_service",
            "DEPT_HR",
            "数字化人才发展专员",
            ["人才盘点", "胜任力模型", "AI测评设计", "梯队建设", "数据分析"],
            [82, 84, 90, 89, 83, 84],
            None,
        ),
        (
            "马俊杰",
            "男",
            2000,
            "本科",
            "重庆邮电大学",
            "软件工程",
            2.0,
            "L1",
            "B",
            "in_service",
            "DEPT_RND",
            "前端可视化开发工程师",
            ["React", "Vite", "CSS", "ECharts"],
            [72, 73, 68, 76, 74, 62],
            None,
        ),
        (
            "郭瑞雪",
            "女",
            1995,
            "本科",
            "中南大学",
            "统计学",
            5.5,
            "L2",
            "B",
            "in_service",
            "DEPT_DATA",
            "数据治理高级专家",
            ["SQL统计分析", "PostgreSQL", "BI报表", "数据清洗"],
            [79, 77, 81, 80, 74, 70],
            None,
        ),
        (
            "黄志强",
            "男",
            1989,
            "大专",
            "深圳职业技术大学",
            "计算机网络技术",
            11.0,
            "L2",
            "C",
            "in_service",
            "DEPT_GOV",
            "政务数智解决方案专家",
            ["私有化容器运维", "Docker", "Linux网络", "政企现场实施"],
            [76, 68, 82, 84, 66, 71],
            None,
        ),
        # ---- 以下 6 名为外部储备候选人 (candidate_pool) ----
        (
            "沈亦舟",
            "男",
            1992,
            "博士",
            "哈尔滨工业大学",
            "自然语言处理",
            6.5,
            "L4",
            "A",
            "candidate_pool",
            "DEPT_AI",
            "AI智能体架构师",
            ["LangGraph", "Agent状态机", "Milvus高维检索", "Qwen微调与部署", "政企知识库"],
            [93, 94, 85, 86, 92, 82],
            None,
        ),
        (
            "许知夏",
            "女",
            1994,
            "硕士",
            "北京航空航天大学",
            "人工智能",
            5.0,
            "L3",
            "A",
            "candidate_pool",
            "DEPT_AI",
            "AI智能体架构师",
            ["LangChain", "RAG重排优化", "多模态OCR解析", "FastAPI异步架构"],
            [88, 90, 82, 84, 88, 78],
            None,
        ),
        (
            "韩牧野",
            "男",
            1993,
            "硕士",
            "东南大学",
            "计算机应用技术",
            6.0,
            "L3",
            "A",
            "candidate_pool",
            "DEPT_RND",
            "大模型全栈工程师",
            ["FastAPI", "React 19", "LangGraph", "PostgreSQL", "高并发SSE"],
            [87, 86, 80, 85, 84, 77],
            None,
        ),
        (
            "唐婉清",
            "女",
            1995,
            "硕士",
            "厦门大学",
            "应用统计",
            4.5,
            "L3",
            "B",
            "candidate_pool",
            "DEPT_DATA",
            "数据治理高级专家",
            ["NL2SQL", "Vanna.ai", "PostgreSQL宽表建模", "数据质量稽核"],
            [85, 86, 84, 82, 80, 75],
            None,
        ),
        (
            "罗云帆",
            "男",
            1997,
            "本科",
            "四川大学",
            "软件工程",
            3.5,
            "L2",
            "B",
            "candidate_pool",
            "DEPT_GOV",
            "政务数智解决方案专家",
            ["智慧人社项目交付", "Dify应用编排", "客户培训与售前"],
            [77, 80, 86, 85, 78, 76],
            None,
        ),
        (
            "谢芳菲",
            "女",
            1998,
            "硕士",
            "华东师范大学",
            "心理测量与人力资源",
            3.0,
            "L2",
            "A",
            "candidate_pool",
            "DEPT_HR",
            "数字化人才发展专员",
            ["自适应题库设计", "人才画像建模", "培训效果评估"],
            [80, 82, 87, 88, 84, 79],
            None,
        ),
    ]

    records: list[dict[str, Any]] = []
    for idx, item in enumerate(specs, start=1):
        (
            name,
            gender,
            birth_year,
            edu,
            school,
            major,
            years,
            level,
            grade,
            status,
            dept_code,
            job_name,
            skills,
            radar_vals,
            uid,
        ) = item
        dept = dept_map[dept_code]
        pos = pos_map[job_name]
        radar_dict = dict(zip(SIX_DIMS, radar_vals, strict=True))
        records.append(
            {
                "user_id": uid,
                "person_status": status,
                "dept_id": dept.id,
                "dept_name": dept.dept_name,
                "job_id": pos.id,
                "job_name": pos.job_name,
                "full_name": name,
                "gender": gender,
                "birth_year": birth_year,
                "phone": f"1380026{1000 + idx:04d}",
                "email": f"talent{idx:02d}@gov-digital.cn",
                "highest_education": edu,
                "school_name": school,
                "major": major,
                "work_years": Decimal(str(years)),
                "talent_level": level,
                "potential_grade": grade,
                "work_experiences": [
                    {
                        "company": "省级数字政务科技创新集团"
                        if status == "in_service"
                        else "头部数智科技企业",
                        "title": job_name,
                        "period": f"{2026 - int(years)}-07 至今",
                        "highlights": f"主导{dept.dept_name}核心AI数字化转型与{'、'.join(skills[:3])}工程落地。",
                    }
                ],
                "project_experiences": [
                    {
                        "name": f"2025政企{job_name[:4]}智能化升级专项",
                        "role": "核心技术骨干" if level >= "L3" else "模块负责人",
                        "tech_stack": skills[:4],
                        "summary": f"应用{'、'.join(skills[:3])}实现业务效率提升60%以上，获年度数字化标杆项目奖。",
                    }
                ],
                "profile_tags": {
                    "skills": skills,
                    "domain_tags": ["政企数字化转型", dept.dept_name, "AI原生应用"],
                    "suggested_level": level,
                    "fit_positions": [job_name, "AI智能体架构师" if "LangGraph" in skills else job_name],
                    "potential_grade": grade,
                },
                "radar_scores": radar_dict,
                "ai_summary": (
                    f"{name}（{edu}/{school}，{years}年经验），当前定级 {level}（潜力 {grade}）。"
                    f"擅长{'、'.join(skills[:4])}，在{dept.dept_name}方向具备扎实的政企数字化实战积累。"
                ),
                "resume_file_path": f"resumes/seed_{idx:02d}_{name}.txt",
            }
        )
    return records


VANNA_20_SQL_SAMPLES: list[tuple[str, str]] = [
    (
        "统计各部门在职员工与外部储备人才数量分布",
        "SELECT dept_name, person_status, COUNT(*) AS talent_count FROM talent_archives WHERE deleted_at IS NULL GROUP BY dept_name, person_status ORDER BY dept_name;",
    ),
    (
        "统计本年度各部门本科及以上青年人才（35岁及以下）数量",
        "SELECT dept_name, COUNT(*) AS youth_count FROM talent_archives WHERE deleted_at IS NULL AND (EXTRACT(YEAR FROM CURRENT_DATE) - birth_year) <= 35 AND highest_education IN ('本科', '硕士', '博士') GROUP BY dept_name ORDER BY youth_count DESC;",
    ),
    (
        "查询全单位不同学历层次的人才数量与占比",
        "SELECT highest_education, COUNT(*) AS cnt, ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER (), 2) AS ratio_pct FROM talent_archives WHERE deleted_at IS NULL GROUP BY highest_education ORDER BY cnt DESC;",
    ),
    (
        "统计各能力等级（L1到L5）的人才梯队分布",
        "SELECT talent_level, COUNT(*) AS cnt FROM talent_archives WHERE deleted_at IS NULL GROUP BY talent_level ORDER BY talent_level;",
    ),
    (
        "统计各部门L3及以上核心骨干人才数量",
        "SELECT dept_name, COUNT(*) AS backbone_count FROM talent_archives WHERE deleted_at IS NULL AND talent_level IN ('L3', 'L4', 'L5') GROUP BY dept_name ORDER BY backbone_count DESC;",
    ),
    (
        "查询潜力评级为A的高潜人才在各部门的分布",
        "SELECT dept_name, COUNT(*) AS high_potential_cnt FROM talent_archives WHERE deleted_at IS NULL AND potential_grade = 'A' GROUP BY dept_name ORDER BY high_potential_cnt DESC;",
    ),
    (
        "统计各岗位的平均工作年限与人才数量",
        "SELECT job_name, COUNT(*) AS cnt, ROUND(AVG(work_years), 1) AS avg_years FROM talent_archives WHERE deleted_at IS NULL GROUP BY job_name ORDER BY cnt DESC;",
    ),
    (
        "查询所有博士和硕士高学历骨干人才名单及所属部门",
        "SELECT full_name, dept_name, job_name, highest_education, talent_level, work_years FROM talent_archives WHERE deleted_at IS NULL AND highest_education IN ('博士', '硕士') ORDER BY talent_level DESC, work_years DESC;",
    ),
    (
        "统计在职员工与外部储备候选人的总体比例",
        "SELECT person_status, COUNT(*) AS cnt FROM talent_archives WHERE deleted_at IS NULL GROUP BY person_status;",
    ),
    (
        "统计各部门人才的平均年龄分布",
        "SELECT dept_name, ROUND(AVG(EXTRACT(YEAR FROM CURRENT_DATE) - birth_year), 1) AS avg_age FROM talent_archives WHERE deleted_at IS NULL AND birth_year IS NOT NULL GROUP BY dept_name ORDER BY avg_age;",
    ),
    (
        "查询已完成能力测评的平均总分及最高分",
        "SELECT COUNT(*) AS completed_exams, ROUND(AVG(total_score), 1) AS avg_score, MAX(total_score) AS max_score FROM assessment_tasks WHERE status = 'completed';",
    ),
    (
        "查询测评成绩排名前10的人才姓名、部门与得分",
        "SELECT t.full_name, t.dept_name, a.paper_title, a.total_score FROM assessment_tasks a JOIN talent_archives t ON a.talent_id = t.id WHERE a.status = 'completed' AND t.deleted_at IS NULL ORDER BY a.total_score DESC LIMIT 10;",
    ),
    (
        "统计培训计划不同执行状态的数量与平均完成进度",
        "SELECT status, COUNT(*) AS plan_cnt, ROUND(AVG(progress_pct), 1) AS avg_progress FROM training_plans GROUP BY status;",
    ),
    (
        "查询各岗位匹配记录的平均综合匹配得分",
        "SELECT job_name, COUNT(*) AS candidate_cnt, ROUND(AVG(total_score), 1) AS avg_match_score, MAX(total_score) AS top_match_score FROM job_match_results GROUP BY job_name ORDER BY avg_match_score DESC;",
    ),
    (
        "统计30岁及以下年轻人才的职级结构",
        "SELECT talent_level, COUNT(*) AS cnt FROM talent_archives WHERE deleted_at IS NULL AND (EXTRACT(YEAR FROM CURRENT_DATE) - birth_year) <= 30 GROUP BY talent_level ORDER BY talent_level;",
    ),
    (
        "查询工作年限5年以上且潜力评级为A的骨干人才",
        "SELECT full_name, dept_name, job_name, work_years, talent_level FROM talent_archives WHERE deleted_at IS NULL AND work_years >= 5.0 AND potential_grade = 'A' ORDER BY work_years DESC;",
    ),
    (
        "对比各部门硕士及以上高学历人才数量",
        "SELECT dept_name, COUNT(*) AS master_plus_cnt FROM talent_archives WHERE deleted_at IS NULL AND highest_education IN ('硕士', '博士') GROUP BY dept_name ORDER BY master_plus_cnt DESC;",
    ),
    (
        "统计男女员工性别结构分布",
        "SELECT gender, COUNT(*) AS cnt FROM talent_archives WHERE deleted_at IS NULL GROUP BY gender;",
    ),
    (
        "统计个人成长轨迹中各类成长事件的发生次数",
        "SELECT event_type, COUNT(*) AS event_cnt FROM growth_events GROUP BY event_type ORDER BY event_cnt DESC;",
    ),
    (
        "查询AI创新中心和数字化研发部的所有人才职级与学历明细",
        "SELECT dept_name, full_name, job_name, highest_education, talent_level, potential_grade FROM talent_archives WHERE deleted_at IS NULL AND dept_name IN ('AI创新中心', '数字化研发部') ORDER BY dept_name, talent_level DESC;",
    ),
]


async def run_seed_if_needed(
    mysql_dsn: str | None = None,
    pg_dsn: str | None = None,
    storage_root: str | Path | None = None,
    *,
    interview: bool = False,
) -> dict[str, Any]:
    """幂等执行全链路四库（MySQL + PgSQL + Milvus）政企演示种子数据初始化."""
    from app.core.config import get_settings
    from app.core.standard import check, require

    settings = get_settings()
    await check(settings)
    require(not any((mysql_dsn, pg_dsn, storage_root)), "seed overrides disabled")
    if interview:
        from app.core.readiness import migration_status

        require(all(v["ready"] for v in (await migration_status(settings)).values()), "migrations required")
    elif not settings.seed_demo_data or os.getenv("SEED_DEMO_DATA", "false").lower() not in ("true", "1", "yes"):
        return {"seeded": False, "reason": "SEED_DEMO_DATA disabled"}

    m_dsn = settings.mysql_dsn
    p_dsn = settings.pg_dsn
    backend_dir = Path(__file__).resolve().parents[2]
    raw_storage = Path(settings.storage_root)
    s_root = raw_storage.resolve() if raw_storage.is_absolute() else (backend_dir / raw_storage).resolve()
    (s_root / "policies").mkdir(parents=True, exist_ok=True)
    (s_root / "resumes").mkdir(parents=True, exist_ok=True)

    mysql_engine = create_async_engine(m_dsn, pool_pre_ping=True)
    pg_engine = create_async_engine(p_dsn, pool_pre_ping=True)
    mysql_session_factory = async_sessionmaker(mysql_engine, expire_on_commit=False)
    pg_session_factory = async_sessionmaker(pg_engine, expire_on_commit=False)

    try:
        async with mysql_session_factory() as m_db:
            existing_users = await m_db.scalar(select(func.count()).select_from(User))
            if existing_users and existing_users > 0:
                logger.info("检测到 MySQL 已有 %s 个账号，跳过重复种子灌库", existing_users)
                return {"seeded": False, "reason": "already_seeded", "users": existing_users}

        # 1. 初始化 Milvus 五大 1024 维向量集合
        mc = get_milvus_client()
        init_milvus_collections(mc)

        # 2. 写入 MySQL 基础组织、岗位、4 角色演示账号、课程、Skills 与制度文档
        async with mysql_session_factory() as m_db:
            dept_defs = [
                ("DEPT_RND", "数字化研发部", 1),
                ("DEPT_AI", "AI创新中心", 2),
                ("DEPT_DATA", "数据治理部", 3),
                ("DEPT_GOV", "政务交付部", 4),
                ("DEPT_HR", "人力资源部", 5),
            ]
            dept_map: dict[str, Department] = {}
            for code, name, order in dept_defs:
                d = Department(dept_code=code, dept_name=name, sort_order=order)
                m_db.add(d)
                dept_map[code] = d
            await m_db.flush()

            # 6 个核心岗位（预埋 AI智能体架构师 编制 4 人、实际在职达标仅 2 人 → 开箱触发缺口预警 FR-304）
            pos_defs = [
                (
                    "DEPT_AI",
                    "AI智能体架构师",
                    "tech",
                    4,
                    "硕士",
                    Decimal("4.0"),
                    "负责政企多智能体工作流（LangGraph）、Milvus企业级RAG架构设计与大模型私有化落地。要求硕士及以上、4年以上AI/后端架构经验。",
                    {
                        "专业技术": 88,
                        "数智应用": 90,
                        "业务理解": 80,
                        "项目协同": 82,
                        "创新突破": 88,
                        "管理潜质": 78,
                    },
                    ["LangGraph", "LangChain", "Milvus", "RAG", "Python", "大模型架构"],
                ),
                (
                    "DEPT_RND",
                    "大模型全栈工程师",
                    "tech",
                    5,
                    "本科",
                    Decimal("3.0"),
                    "负责FastAPI异步服务与React 19智能工作台全栈研发，打通SSE流式对话与四库ORM数据链路。",
                    {
                        "专业技术": 82,
                        "数智应用": 82,
                        "业务理解": 75,
                        "项目协同": 82,
                        "创新突破": 80,
                        "管理潜质": 70,
                    },
                    ["FastAPI", "React", "TypeScript", "SQLAlchemy", "PostgreSQL", "SSE"],
                ),
                (
                    "DEPT_DATA",
                    "数据治理高级专家",
                    "tech",
                    3,
                    "本科",
                    Decimal("4.0"),
                    "负责政企海量人才宽表建模、数据清洗标准化以及Vanna.ai自然语言问数语义层治理。",
                    {
                        "专业技术": 85,
                        "数智应用": 82,
                        "业务理解": 85,
                        "项目协同": 80,
                        "创新突破": 78,
                        "管理潜质": 75,
                    },
                    ["PostgreSQL", "MySQL", "数据治理", "Vanna.ai", "NL2SQL"],
                ),
                (
                    "DEPT_GOV",
                    "政务数智解决方案专家",
                    "product",
                    3,
                    "本科",
                    Decimal("3.0"),
                    "面向政企客户提供数字化人才平台顶层咨询、Dify低代码流程定制与标杆交付。",
                    {
                        "专业技术": 75,
                        "数智应用": 80,
                        "业务理解": 88,
                        "项目协同": 86,
                        "创新突破": 78,
                        "管理潜质": 80,
                    },
                    ["政务数字化", "解决方案", "Dify", "项目交付"],
                ),
                (
                    "DEPT_RND",
                    "前端可视化开发工程师",
                    "tech",
                    2,
                    "本科",
                    Decimal("2.0"),
                    "负责人才数字画像、能力雷达图与ECharts智能统计驾驶舱高质感前端工程实现。",
                    {
                        "专业技术": 80,
                        "数智应用": 76,
                        "业务理解": 75,
                        "项目协同": 82,
                        "创新突破": 80,
                        "管理潜质": 68,
                    },
                    ["React 19", "TypeScript", "Tailwind CSS", "ECharts"],
                ),
                (
                    "DEPT_HR",
                    "数字化人才发展专员",
                    "management",
                    2,
                    "本科",
                    Decimal("2.0"),
                    "负责AI人才测评体系运营、千人千面培训方案审核及关键岗位人才梯队盘点。",
                    {
                        "专业技术": 78,
                        "数智应用": 80,
                        "业务理解": 88,
                        "项目协同": 88,
                        "创新突破": 80,
                        "管理潜质": 82,
                    },
                    ["人才盘点", "胜任力模型", "AI测评", "梯队建设"],
                ),
            ]
            pos_map: dict[str, Position] = {}
            for d_code, j_name, cat, hc, edu, yrs, jd, radar, req_skills in pos_defs:
                p = Position(
                    dept_id=dept_map[d_code].id,
                    job_name=j_name,
                    job_category=cat,
                    target_headcount=hc,
                    min_education=edu,
                    min_work_years=yrs,
                    jd_raw_text=jd,
                    standard_radar_json=radar,
                    required_skills_json=req_skills,
                )
                m_db.add(p)
                pos_map[j_name] = p
            await m_db.flush()

            # 4 个角色快捷演示账号 (默认密码 Talent@2026)
            pwd_hash = _hash_password(DEMO_DEFAULT_PASSWORD)
            u_admin = User(
                username="admin_demo",
                password_hash=pwd_hash,
                display_name="系统管理员·陈工",
                role_code="admin",
                dept_id=dept_map["DEPT_RND"].id,
                data_scope="all",
            )
            u_exec = User(
                username="exec_demo",
                password_hash=pwd_hash,
                display_name="分管领导·李总",
                role_code="executive",
                dept_id=None,
                data_scope="all",
            )
            u_hr = User(
                username="hr_demo",
                password_hash=pwd_hash,
                display_name="人力资源专员·王敏",
                role_code="hr",
                dept_id=dept_map["DEPT_HR"].id,
                data_scope="all",
            )
            u_emp = User(
                username="emp_zhangwei",
                password_hash=pwd_hash,
                display_name="研发骨干·张伟",
                role_code="employee",
                dept_id=dept_map["DEPT_RND"].id,
                data_scope="self",
            )
            await insert_accounts(m_db, [u_admin, u_exec, u_hr, u_emp])

            # 8 门培训课程
            courses_defs = [
                (
                    "LangGraph 有状态多智能体架构实战",
                    "数智应用",
                    "L4",
                    "doc",
                    "policies/course_langgraph.md",
                    4.0,
                    "深入掌握StateGraph、Checkpointer持久化与HITL人工审批节点编排。",
                ),
                (
                    "企业级 Milvus 混合检索与防幻觉重排精讲",
                    "专业技术",
                    "L3",
                    "doc",
                    "policies/course_milvus_rag.md",
                    3.5,
                    "掌握1024维HNSW索引、标量权限过滤与gte-rerank-v2零幻觉门禁。",
                ),
                (
                    "政企数字化转型业务架构与需求洞察",
                    "业务理解",
                    "L3",
                    "doc",
                    "policies/course_gov_biz.md",
                    3.0,
                    "解析政企客户数字化人才治理核心痛点、合规要求与业务建模方法。",
                ),
                (
                    "跨部门敏捷研发与复杂项目协同治理",
                    "项目协同",
                    "L3",
                    "doc",
                    "policies/course_collab.md",
                    2.5,
                    "提升多团队接口契约对齐、风险预警与高质量交付协同能力。",
                ),
                (
                    "AI 原生产品创新设计与 Prompt 工程进阶",
                    "创新突破",
                    "L3",
                    "doc",
                    "policies/course_prompt.md",
                    3.0,
                    "结构化JSON输出约束、防注入安全护栏与AI原生交互体验创新。",
                ),
                (
                    "技术骨干向团队管理者转型领导力工作坊",
                    "管理潜质",
                    "L4",
                    "doc",
                    "policies/course_leadership.md",
                    4.0,
                    "涵盖目标拆解、人才梯队辅导、绩效反馈与跨团队资源协调。",
                ),
                (
                    "PostgreSQL 高性能分析宽表与数据安全治理",
                    "专业技术",
                    "L3",
                    "doc",
                    "policies/course_pgsql.md",
                    3.0,
                    "掌握JSONB GIN索引、只读权限隔离与大数据多维统计优化。",
                ),
                (
                    "Dify 低代码 AI 工作流快速编排指南",
                    "数智应用",
                    "L2",
                    "doc",
                    "policies/course_dify.md",
                    2.0,
                    "使用可视化画布组合平台Skills快速构建定制人才盘点流程。",
                ),
            ]
            course_objs: list[TrainingCourse] = []
            for c_title, dim, lvl, c_type, url, hrs, summary in courses_defs:
                c = TrainingCourse(
                    course_title=c_title,
                    target_dimension=dim,
                    target_level=lvl,
                    content_type=c_type,
                    resource_url=url,
                    duration_hours=Decimal(str(hrs)),
                    course_summary=summary,
                )
                m_db.add(c)
                course_objs.append(c)

            # 8 个内置 SkillComponent (对齐 03 §2.3)
            skills_defs = [
                (
                    "skill_resume_parse",
                    "多格式简历智能解析与查重",
                    "builtin",
                    "严格按简历原文抽取结构化履历，严禁编造经历。",
                ),
                (
                    "skill_semantic_search",
                    "向量级自然语言语义搜人",
                    "builtin",
                    "优先召回兼具大模型实战与政企项目经验的复合型人才。",
                ),
                (
                    "skill_adaptive_exam",
                    "AI 按岗自适应千人千卷组卷",
                    "builtin",
                    "结合岗位六维标准分动态调配客观题与实战情景问答题比例。",
                ),
                (
                    "skill_job_match",
                    "双向高维向量人岗匹配与解释",
                    "builtin",
                    "硬性学历年限门槛一票否决，软性能力输出透明可追溯优劣势依据。",
                ),
                (
                    "skill_training_plan",
                    "能力短板诊断与千人千面配课",
                    "builtin",
                    "针对低于岗位达标线的能力项精准匹配2~3门高相关实战课程。",
                ),
                (
                    "skill_vanna_ask",
                    "Vanna 自然语言安全只读问数",
                    "builtin",
                    "青年人才定义为35岁及以下，核心骨干定义为L3及以上职级。",
                ),
                (
                    "skill_policy_rag",
                    "分级权限制度零幻觉溯源问答",
                    "builtin",
                    "严格依据授权制度切片作答并附条款出处，无依据时100%礼貌拒答。",
                ),
                ("dify_workflow_runner", "Dify 低代码扩展工作流桥接器", "dify", None),
            ]
            for s_code, s_name, p_type, pref in skills_defs:
                if await m_db.scalar(select(SkillComponent.id).where(SkillComponent.skill_code == s_code)):
                    continue  # Standard migrations already provision built-ins; preserve their configuration.
                m_db.add(
                    SkillComponent(
                        skill_code=s_code,
                        skill_name=s_name,
                        provider_type=p_type,
                        is_enabled=1,
                        custom_preference_rule=pref,
                        config_json={"timeout_seconds": 30},
                        call_count=12 if p_type == "builtin" else 0,
                    )
                )

            # 3 份分级权限企业人才制度文档 (public / hr / executive)
            policy_docs_defs = [
                (
                    "2026全员数字化培训与能力认证通用办法.txt",
                    "public",
                    [
                        (
                            "第一章 总则与学时要求",
                            "全体在职员工每年须完成不少于 24 学时的数字化与 AI 技能赋能培训，培训完成率纳入年度绩效基础考核项。",
                        ),
                        (
                            "第二章 在线测评与补考规则",
                            "岗位能力测评采取限时在线闭卷作答，作答期间系统自动记录窗口切屏次数；单次测评低于 60 分者须在 14 日内完成短板课程打卡后申请补考。",
                        ),
                        (
                            "第三章 技术职级晋升基础条件",
                            "数字化技术序列设 L1 至 L5 五级：晋升 L3（高级/骨干）须满足本科及以上学历、累计工作满 3 年且最近一次岗位能力测评总分达到 80 分及以上；晋升 L4（专家）须满 5 年且测评总分达到 88 分及以上。",
                        ),
                    ],
                ),
                (
                    "人力资源部人才引进、查重合并与定级操作细则.txt",
                    "hr",
                    [
                        (
                            "第一条 简历查重与人工审批红线",
                            "当新导入简历与库内档案向量相似度达到 0.92 及以上或姓名手机号重合时，系统自动挂起生成合并草稿，必须由 HR 专员核对新旧差异并点击批准后方可合并，严禁未经确认自动覆盖历史测评记录。",
                        ),
                        (
                            "第二条 外部储备人才转正绑定流程",
                            "外部储备候选人通过人岗匹配与终面录用后，由 HR 在档案详情页将其状态切换为在职员工（in_service）并绑定系统账号 ID，其历史匹配评价自动归入个人成长台账。",
                        ),
                    ],
                ),
                (
                    "核心数智骨干专项激励与关键岗位梯队决策方案.txt",
                    "executive",
                    [
                        (
                            "第一条 高潜核心骨干专项津贴标准（机密）",
                            "经测评定级为 L4 及以上且潜力评级为 A 级的核心数智骨干，享受年度 60,000 至 120,000 元专项数字化攻坚津贴，名单由管理层季度审定。",
                        ),
                        (
                            "第二条 关键岗位缺口红色预警处置机制",
                            "当关键技术岗位（如 AI 智能体架构师）在岗达标人数低于目标编制 60% 时触发高风险缺口预警，优先从内部匹配分 82 分以上的 L3 骨干中定向培养补位。",
                        ),
                    ],
                ),
            ]
            kb_doc_records: list[tuple[KBDocument, list[tuple[str, str]]]] = []
            for title, vis, sections in policy_docs_defs:
                rel_path = f"policies/{title}"
                full_text = "\n\n".join(f"【{sec}】\n{body}" for sec, body in sections)
                (s_root / rel_path).write_text(full_text, encoding="utf-8")
                doc_obj = KBDocument(
                    doc_title=title,
                    file_path=rel_path,
                    file_ext="txt",
                    visibility_level=vis,
                    chunk_count=len(sections),
                    index_status="ready",
                    uploaded_by=u_admin.id,
                )
                m_db.add(doc_obj)
                kb_doc_records.append((doc_obj, sections))

            await m_db.commit()

        # 3. 写入 PostgreSQL 20 份人才档案、测评题库、试卷记录、匹配报告、培训计划与成长轨迹
        async with pg_session_factory() as p_db:
            talent_dicts = _build_20_talents(dept_map, pos_map, u_emp.id)
            talent_objs: list[TalentArchive] = []
            for td in talent_dicts:
                t_obj = TalentArchive(**td)
                p_db.add(t_obj)
                talent_objs.append(t_obj)
            await p_db.flush()

            zhangwei = talent_objs[0]

            # 预置代表性测评题库 (12 道精选题覆盖 6 维度单选/多选/情景问答)
            q_defs = [
                (
                    "tech",
                    "数智应用",
                    "L3",
                    "single",
                    "在 LangGraph 有状态智能体中，用于实现 HR 人工介入审批挂起与隔夜恢复的核心机制是？",
                    [
                        "A. Checkpointer + interrupt 挂起恢复",
                        "B. 全局 sleep 阻塞线程",
                        "C. 前端轮询重写 Prompt",
                        "D. 定时清空 Redis",
                    ],
                    "A",
                    15,
                ),
                (
                    "tech",
                    "专业技术",
                    "L3",
                    "single",
                    "在 FastAPI + SQLAlchemy 2.0 异步架构中，为彻底杜绝 SQL 注入并保证可维护性，业务增删改查应遵守什么规范？",
                    [
                        "A. 字符串格式化拼接 SQL",
                        "B. 100% 使用异步 ORM 会话与类型化查询",
                        "C. 前端直接传 SQL 语句",
                        "D. 所有表合并成单列文本",
                    ],
                    "B",
                    15,
                ),
                (
                    "tech",
                    "专业技术",
                    "L3",
                    "single",
                    "Milvus 向量数据库存储 1024 维归一化语义向量时，最适合衡量文本语义方向一致性的距离度量是？",
                    ["A. 汉明距离", "B. COSINE 余弦相似度", "C. 曼哈顿距离", "D. 随机采样"],
                    "B",
                    15,
                ),
                (
                    "tech",
                    "业务理解",
                    "L3",
                    "single",
                    "当企业制度 RAG 知识库重排最高相关性得分低于 0.35 安全阈值时，系统应当如何响应？",
                    [
                        "A. 用互联网通用常识自由发挥替公司承诺",
                        "B. 明确礼貌拒答并提示未检索到相关制度条款",
                        "C. 随机返回另一份无关文档",
                        "D. 抛出 500 系统崩溃",
                    ],
                    "B",
                    15,
                ),
                (
                    "tech",
                    "项目协同",
                    "L3",
                    "multi",
                    "前后端多 Agent 并行开发时，哪些措施能有效避免接口契约漂移？（多选）",
                    [
                        "A. 锁定全链路 snake_case 共享类型",
                        "B. 对 04/05 契约文件实施只读锁",
                        "C. 随意私自更改数据库列名",
                        "D. 交付前执行自动化 Lint 与单测门禁",
                    ],
                    "A,B,D",
                    20,
                ),
                (
                    "tech",
                    "创新突破",
                    "L4",
                    "scenario",
                    "【情景分析】管理层希望用大白话直接查询跨部门人才分布，但系统要求严格保护 MySQL 中的账号密码表不被 AI 触碰。请简述你的安全架构设计。",
                    None,
                    "评分要点：1.在PgSQL人才分析库冗余同步部门与岗位名称快照；2.为Vanna配置PgSQL数据库级只读账号；3.执行前经SQLGlot语法树校验仅放行SELECT并自动注入部门权限过滤。",
                    20,
                ),
            ]
            exam_q_objs: list[ExamQuestion] = []
            for cat, dim, lvl, qtype, stem, opts, ans, weight in q_defs:
                eq = ExamQuestion(
                    job_category=cat,
                    capability_dim=dim,
                    difficulty_level=lvl,
                    question_type=qtype,
                    stem=stem,
                    options_json=opts,
                    reference_answer=ans,
                    score_weight=weight,
                )
                p_db.add(eq)
                exam_q_objs.append(eq)
            await p_db.flush()

            snapshot_qs = [
                {
                    "question_idx": i,
                    "capability_dim": eq.capability_dim,
                    "question_type": eq.question_type,
                    "stem": eq.stem,
                    "options_json": eq.options_json,
                    "score_weight": eq.score_weight,
                    "reference_answer": eq.reference_answer,
                }
                for i, eq in enumerate(exam_q_objs)
            ]

            # 为张伟创建 1 份已完成历史测评 + 1 份待作答新测评
            now_utc = datetime.now(UTC)
            completed_exam = AssessmentTask(
                talent_id=zhangwei.id,
                job_id=pos_map["AI智能体架构师"].id,
                paper_title="2026上半年高潜技术骨干晋升能力测评（L3→L4对标卷）",
                questions_snapshot=snapshot_qs,
                answers_json=[
                    {"question_idx": 0, "answer": "A"},
                    {"question_idx": 1, "answer": "B"},
                    {"question_idx": 2, "answer": "B"},
                    {"question_idx": 3, "answer": "B"},
                    {"question_idx": 4, "answer": "A,B,D"},
                    {
                        "question_idx": 5,
                        "answer": "采用PgSQL冗余部门快照配合vanna_readonly只读账号与SQLGlot SELECT校验实现物理隔离。",
                    },
                ],
                time_limit_minutes=30,
                tab_switch_count=0,
                total_score=Decimal("83.50"),
                dimension_scores=zhangwei.radar_scores,
                ai_evaluation_report=(
                    "张伟在【专业技术(86)】与【数智应用(84)】维度表现突出，已具备扎实的 LangGraph 与异步全栈工程能力；"
                    "但对标《AI智能体架构师》岗位标准，其在【业务理解(78 vs 标准80)】与【管理潜质(72 vs 标准78)】存在一定短板，"
                    "建议定向安排政企数字化业务洞察与技术管理转型课程赋能后晋升 L4。"
                ),
                suggested_level="L3",
                status="completed",
                assigned_at=now_utc - timedelta(days=15),
                started_at=now_utc - timedelta(days=14, hours=1),
                submitted_at=now_utc - timedelta(days=14),
            )
            assigned_exam = AssessmentTask(
                talent_id=zhangwei.id,
                job_id=pos_map["AI智能体架构师"].id,
                paper_title="2026第四季度AI智能体架构师储备摸底测评",
                questions_snapshot=snapshot_qs,
                time_limit_minutes=30,
                tab_switch_count=0,
                status="assigned",
                assigned_at=now_utc - timedelta(hours=2),
            )
            p_db.add_all([completed_exam, assigned_exam])
            await p_db.flush()

            # 预置 AI智能体架构师 人岗匹配结果
            arch_pos = pos_map["AI智能体架构师"]
            for cand_idx, v_score, t_score, rec in [
                (1, 95.0, 94.5, "强烈推荐"),
                (14, 92.5, 91.8, "强烈推荐"),
                (2, 89.0, 88.5, "强烈推荐"),
                (15, 86.5, 85.2, "建议培养后调配"),
                (0, 82.0, 81.4, "建议培养后调配"),
            ]:
                cand = talent_objs[cand_idx]
                p_db.add(
                    JobMatchResult(
                        job_id=arch_pos.id,
                        job_name=arch_pos.job_name,
                        talent_id=cand.id,
                        vector_score=Decimal(str(v_score)),
                        total_score=Decimal(str(t_score)),
                        dimension_scores={
                            "skill_fit": v_score,
                            "experience_fit": t_score - 1.5,
                            "assessment_fit": t_score,
                        },
                        explanation_json={
                            "advantages": [
                                f"核心掌握 {'、'.join(cand.profile_tags['skills'][:3])}，与岗位向量高度契合",
                                f"{cand.highest_education}学历且具备 {cand.work_years} 年政企数智实战经验",
                            ],
                            "shortcomings": ["需进一步补充跨部门大型敏捷团队统筹经验"]
                            if t_score < 90
                            else ["各项指标均超岗位基准线"],
                            "recommendation": rec,
                            "explanation": f"{cand.full_name}综合适配度 {t_score} 分，{rec}作为《{arch_pos.job_name}》核心梯队人选。",
                        },
                    )
                )

            # 为张伟创建 1 条进行中的培训计划 + 成长轨迹台账
            p_db.add(
                TrainingPlan(
                    talent_id=zhangwei.id,
                    source_assessment_id=completed_exam.id,
                    plan_title="张伟·冲击 L4 智能体架构师短板提升计划",
                    weakness_diagnosis=[
                        {"dimension": "管理潜质", "standard_score": 78, "actual_score": 72, "gap": 6},
                        {"dimension": "业务理解", "standard_score": 80, "actual_score": 78, "gap": 2},
                    ],
                    course_items_json=[
                        {
                            "course_id": course_objs[2].id,
                            "course_title": course_objs[2].course_title,
                            "checked_in": True,
                            "checked_in_at": (now_utc - timedelta(days=5)).isoformat(),
                        },
                        {
                            "course_id": course_objs[5].id,
                            "course_title": course_objs[5].course_title,
                            "checked_in": False,
                            "checked_in_at": None,
                        },
                    ],
                    progress_pct=50,
                    due_date=now_utc + timedelta(days=14),
                    status="active",
                )
            )
            p_db.add_all(
                [
                    GrowthEvent(
                        talent_id=zhangwei.id,
                        event_type="archive_created",
                        event_title="人才档案数字化入库并生成百级画像（初始定级 L2）",
                        summary="浙江大学硕士毕业加入数字化研发部，建立初始六维能力基准。",
                        snapshot_json={"talent_level": "L2", "avg_radar": 74.5},
                        occurred_at=now_utc - timedelta(days=180),
                    ),
                    GrowthEvent(
                        talent_id=zhangwei.id,
                        event_type="level_upgraded",
                        event_title="年度人才盘点晋升为 L3 技术骨干",
                        summary="主导政务大模型应用模块按期高质量上线，经 HR 审批晋升 L3。",
                        snapshot_json={"talent_level": "L3", "avg_radar": 78.5},
                        occurred_at=now_utc - timedelta(days=60),
                    ),
                    GrowthEvent(
                        talent_id=zhangwei.id,
                        event_type="assessment_completed",
                        event_title="完成《高潜技术骨干晋升能力测评》，总分 83.5 分",
                        summary="专业技术与数智应用达优秀线，自动触发短板赋能培训计划。",
                        snapshot_json={
                            "talent_level": "L3",
                            "total_score": 83.5,
                            "radar_scores": zhangwei.radar_scores,
                        },
                        occurred_at=now_utc - timedelta(days=14),
                    ),
                ]
            )
            await p_db.commit()

        # 4. 补写 MySQL 2 条开箱待办 HITL 审批草稿与站内小铃铛通知
        async with mysql_session_factory() as m_db:
            ap1 = HITLApproval(
                approval_type="archive_merge",
                thread_id="seed_thread_merge_shen_01",
                target_talent_id=talent_objs[14].id,
                title="疑似重复人才档案合并确认：沈亦舟（相似度 96.4%）",
                ai_reason="新上传简历《沈亦舟_最新履历.pdf》与储备库档案 #15【沈亦舟】姓名、博士院校一致，Milvus 语义相似度 0.964，新增了 2026 年省级政务智能体咨询经历。",
                draft_payload={
                    "primary_talent_id": talent_objs[14].id,
                    "duplicate_talent_id": None,
                    "before": {"work_years": 6.5, "skills": talent_objs[14].profile_tags["skills"]},
                    "after": {
                        "work_years": 7.0,
                        "skills": [*talent_objs[14].profile_tags["skills"], "信创私有化架构"],
                        "ai_summary": "沈亦舟（博士/哈工大，7.0年经验），新增2026省级政务智能体私有化咨询实战成果。",
                    },
                },
                status="pending",
            )
            ap2 = HITLApproval(
                approval_type="task_dispatch",
                thread_id="seed_thread_train_sun_02",
                target_talent_id=talent_objs[7].id,
                title="千人千面培训方案派发确认：孙浩然（数字化研发部 L2）",
                ai_reason="测评研判显示孙浩然在【业务理解(74)】与【管理潜质(68)】低于 L3 骨干储备标准，training_coach 自动配课 2 门。",
                draft_payload={
                    "dispatch_kind": "training_plan",
                    "talent_id": talent_objs[7].id,
                    "plan_title": "孙浩然·L2晋升L3业务理解与RAG进阶赋能计划",
                    "recommended_course_ids": [course_objs[1].id, course_objs[2].id],
                    "recommended_courses": [course_objs[1].course_title, course_objs[2].course_title],
                    "due_days": 21,
                },
                status="pending",
            )
            m_db.add_all([ap1, ap2])
            m_db.add_all(
                [
                    Notification(
                        receiver_user_id=u_hr.id,
                        notify_type="hitl_pending",
                        title="【AI 待办把关】发现疑似重复简历《沈亦舟》待您确认合并",
                        content="档案解析 Agent 检测到相似度 96.4% 的疑似重复档案，请前往审批中心核对。",
                        link_path="/approvals",
                        is_read=0,
                    ),
                    Notification(
                        receiver_user_id=u_hr.id,
                        notify_type="hitl_pending",
                        title="【测训自动接力】孙浩然专属培训赋能方案已生成草稿",
                        content="培训赋能 Agent 已针对能力短板定制 2 门课程，确认后即正式下发员工。",
                        link_path="/approvals",
                        is_read=0,
                    ),
                    Notification(
                        receiver_user_id=u_emp.id,
                        notify_type="exam_assigned",
                        title="您有一场新的能力测评待参加：《第四季度AI智能体架构师储备摸底测评》",
                        content="限时 30 分钟，请前往【我的测评】按时完成在线作答。",
                        link_path="/assessments",
                        is_read=0,
                    ),
                ]
            )
            await m_db.commit()

        # 5. 批量灌入 Milvus 五大向量集合
        try:
            # 5.1 人才简历向量
            resume_rows = [
                {
                    "talent_id": t.id,
                    "dept_id": int(t.dept_id or 0),
                    "person_status": t.person_status,
                    "highest_education": t.highest_education,
                    "work_years": float(t.work_years),
                    "talent_level": t.talent_level,
                    "resume_digest": f"{t.full_name} {t.dept_name} {t.job_name} {' '.join(t.profile_tags.get('skills', []))} {t.ai_summary}",
                    "embedding": deterministic_text_vector(
                        f"{t.job_name} {' '.join(t.profile_tags.get('skills', []))} {t.ai_summary}"
                    ),
                }
                for t in talent_objs
            ]
            mc.upsert(collection_name=COL_TALENT_RESUMES, data=resume_rows)

            # 5.2 岗位模型向量
            job_rows = [
                {
                    "job_id": p.id,
                    "dept_id": p.dept_id,
                    "min_education": p.min_education,
                    "min_work_years": float(p.min_work_years),
                    "jd_digest": hashlib.sha256(p.jd_raw_text.encode()).hexdigest(),
                    "embedding": deterministic_text_vector(
                        f"{p.job_name} {' '.join(p.required_skills_json)} {p.jd_raw_text}"
                    ),
                }
                for p in pos_map.values()
            ]
            mc.upsert(collection_name=COL_JOB_MODELS, data=job_rows)

            # 5.3 企业制度切片向量
            policy_rows = []
            for doc_obj, sections in kb_doc_records:
                for sec_title, body in sections:
                    policy_rows.append(
                        {
                            "kb_doc_id": doc_obj.id,
                            "visibility_level": doc_obj.visibility_level,
                            "doc_title": doc_obj.doc_title,
                            "section_title": sec_title,
                            "chunk_text": body,
                            "embedding": deterministic_text_vector(
                                f"{doc_obj.doc_title} {sec_title} {body}"
                            ),
                        }
                    )
            mc.insert(collection_name=COL_POLICY_CHUNKS, data=policy_rows)

            # 5.4 测评题库向量
            q_rows = [
                {
                    "question_id": eq.id,
                    "job_category": eq.job_category,
                    "capability_dim": eq.capability_dim,
                    "difficulty_level": eq.difficulty_level,
                    "question_type": eq.question_type,
                    "embedding": deterministic_text_vector(f"{eq.capability_dim} {eq.stem}"),
                }
                for eq in exam_q_objs
            ]
            mc.upsert(collection_name=COL_EXAM_QUESTIONS, data=q_rows)

            # 5.5 Vanna 预置 DDL、政企术语口径与 20 条标准问数 SQL 范例
            vanna_rows: list[dict[str, Any]] = [
                {
                    "sample_type": "ddl",
                    "content_text": (
                        "PostgreSQL 核心分析表: talent_archives(id, person_status['in_service'|'candidate_pool'], "
                        "dept_id, dept_name, job_id, job_name, full_name, gender, birth_year, highest_education['博士'|'硕士'|'本科'|'大专'|'其他'], "
                        "work_years, talent_level['L1'..'L5'], potential_grade['A'|'B'|'C'], deleted_at); "
                        "assessment_tasks(id, talent_id, job_id, paper_title, total_score, status); "
                        "job_match_results(id, job_id, job_name, talent_id, total_score); "
                        "training_plans(id, talent_id, progress_pct, status); growth_events(id, talent_id, event_type)."
                    ),
                    "embedding": deterministic_text_vector(
                        "PostgreSQL DDL talent_archives dept_name highest_education talent_level"
                    ),
                },
                {
                    "sample_type": "doc",
                    "content_text": (
                        "政企统计口径词典：1.青年人才指年龄<=35岁，即 (EXTRACT(YEAR FROM CURRENT_DATE) - birth_year) <= 35；"
                        "2.高学历指 highest_education IN ('本科','硕士','博士')，硕博指 IN ('硕士','博士')；"
                        "3.核心骨干指 talent_level IN ('L3','L4','L5')；4.查询 talent_archives 必须带上 WHERE deleted_at IS NULL。"
                    ),
                    "embedding": deterministic_text_vector("青年人才 高学历 核心骨干 35岁 L3 口径词典"),
                },
            ]
            for q_text, sql_text in VANNA_20_SQL_SAMPLES:
                vanna_rows.append(
                    {
                        "sample_type": "sql_pair",
                        "content_text": f"Q: {q_text}\nSQL: {sql_text}",
                        "embedding": deterministic_text_vector(q_text),
                    }
                )
            mc.insert(collection_name=COL_VANNA_TRAINING, data=vanna_rows)
        finally:
            mc.close()

        summary = {
            "seeded": True,
            "departments": len(dept_map),
            "positions": len(pos_map),
            "users": 4,
            "talents": len(talent_objs),
            "policy_docs": len(kb_doc_records),
            "pending_hitl_approvals": 2,
            "vanna_samples": len(VANNA_20_SQL_SAMPLES),
        }
        logger.info("全链路政企演示数据包初始化完成: %s", summary)
        return summary
    finally:
        await mysql_engine.dispose()
        await pg_engine.dispose()


# Standard uses a pure, versioned plan. The disabled legacy entry point above is never invoked.
GENERATOR = "enterprise-1"
DICTIONARY = "digital-1"
COMPANY = "澄川国有数字科技有限公司"
DOMAINS = (
    "数据治理",
    "软件研发",
    "云平台",
    "信息安全",
    "智能应用",
    "数字政务",
    "产品设计",
    "系统集成",
    "项目交付",
    "质量管理",
    "客户服务",
    "人力资源",
    "财务管理",
    "战略规划",
    "综合管理",
)
TOPICS = (
    "人才引进",
    "试用期考核",
    "职级评审",
    "导师培养",
    "年度绩效",
    "跨部门借调",
    "项目表彰",
    "专业认证",
    "岗位竞聘",
    "人才储备",
    "继续教育",
    "轮岗交流",
    "骨干选拔",
    "成果认定",
)


class Scale(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)
    employees: int = Field(500, ge=1, le=2000)
    candidates: int = Field(1000, ge=0, le=4000)
    departments: int = Field(15, ge=1, le=30)
    positions: int = Field(50, ge=1, le=150)
    policies: int = Field(70, ge=1, le=140)

    @model_validator(mode="after")
    def cover_departments(self):
        if self.positions < self.departments:
            raise ValueError("每个部门至少需要一个岗位")
        return self


@dataclass(frozen=True)
class Person:
    key: str
    name: str
    job: int | None
    previous: int
    project: int
    years: int
    level: int
    education: str
    scores: dict[str, int]


@dataclass(frozen=True)
class Enterprise:
    seed: int
    base: str
    departments: list[str]
    jobs: list[tuple[int, str]]
    people: list[Person]
    policies: list[tuple[str, str, int]]

    def fingerprint(self):
        return digest([GENERATOR, DICTIONARY, asdict(self)])


def enterprise(seed: int, base: date, scale: Scale) -> Enterprise:
    """Keys are local ordinals, never database IDs. No global PRNG or wall clock."""
    rng = Random(seed)
    departments = [
        DOMAINS[i % len(DOMAINS)] + ("部" if i < len(DOMAINS) else "中心") for i in range(scale.departments)
    ]
    jobs = []
    for i in range(scale.positions):
        group, dept = divmod(i, len(departments))
        suffix = ("专员", "顾问", "主管", "负责人", "分析师")
        role = suffix[group] if group < len(suffix) else f"专项经理{group - 4}"
        jobs.append((dept, departments[dept].removesuffix("部") + role))
    surnames = "林周陈李王赵孙郑吴冯许沈杨徐何高唐黄杜叶江陆董谢朱严曹秦苏梁"
    given = "晨岚清予宁佳言知文雨柏思远若昕辰轩安泽月嘉明卓秋涵熙哲航星竹"
    names = rng.sample(range(len(surnames) * len(given) ** 2), scale.employees + scale.candidates)
    assignments = [i % len(jobs) for i in range(scale.employees)]
    rng.shuffle(assignments)
    people = []
    for i, code in enumerate(names):
        a, b = divmod(code, len(given))
        c, d = divmod(a, len(given))
        job = assignments[i] if i < scale.employees else None
        prior = (job + 1) % len(jobs) if job is not None else rng.randrange(len(jobs))
        people.append(
            Person(
                ("E" if job is not None else "C") + f"{i + 1:05}",
                surnames[c] + given[d] + given[b],
                job,
                prior,
                jobs[prior][0],
                rng.randint(3, 21),
                rng.randint(2, 4),
                rng.choice(("本科", "本科", "硕士", "博士")),
                {dim: rng.randint(60, 98) for dim in SIX_DIMS},
            )
        )
    policies = []
    for i in range(scale.policies):
        group, topic = divmod(i, len(TOPICS))
        audience = (
            "技术序列",
            "管理序列",
            "业务序列",
            "项目团队",
            "分支机构",
            "总部",
            "研发中心",
            "业务中心",
            "区域团队",
            "职能部门",
        )[group]
        policies.append(
            (
                audience + TOPICS[topic] + "实施细则",
                ("public", "hr", "executive")[i % 3],
                rng.randint(3, 15),
            )
        )
    return Enterprise(seed, base.isoformat(), departments, jobs, people, policies)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    result = asyncio.run(run_seed_if_needed())
    print("SEED_RESULT:", result)
