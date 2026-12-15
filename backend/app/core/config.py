"""全局环境变量配置管理（基于 Pydantic Settings，自动兼容阿里云 MaaS / 百炼地址归一化）."""

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=None,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # 1. 应用与安全鉴权
    app_name: str = "TalentChain_AI_2026"
    app_env: str = "development"
    app_port: int = 8000
    jwt_secret_key: str = "replace_with_strong_secret_key_in_production_2026"
    jwt_algorithm: str = "HS256"
    jwt_expire_seconds: int = 86400
    enable_demo_quick_login: bool = True
    seed_demo_data: bool = False
    access_policy_enabled: bool = False

    # 2. AI 网关配置（支持 AI_MOCK_MODE=auto|true|false 与阿里云 MaaS 专有域名自动适配）
    ai_mock_mode: Literal["auto", "true", "false"] = "auto"
    dashscope_api_key: str = ""
    dashscope_api_base: str = "https://dashscope.aliyuncs.com/api/v1"
    openai_base_url: str = "https://dashscope.aliyuncs.com/compatible-mode/v1"
    llm_main_model: str = "qwen-plus"
    llm_fast_model: str = "qwen-turbo"
    llm_vision_model: str = "qwen-vl-max"
    embedding_model: str = "text-embedding-v3"
    embedding_dim: int = 1024
    rerank_model: str = "gte-rerank-v2"
    ai_rate_limit_per_minute: int = 20

    # 3. Dify 可选低代码扩展桥接
    dify_default_base_url: str = "http://127.0.0.1:8088/v1"
    dify_default_api_key: str = ""

    # 4. 四库连接配置
    mysql_dsn: str = (
        "mysql+asyncmy://talent_app:talent_mysql_2026@127.0.0.1:3306/talent_core?charset=utf8mb4"
    )
    pg_dsn: str = "postgresql+asyncpg://talent_pg_admin:talent_pg_2026@127.0.0.1:5432/talent_analytics"
    pg_readonly_dsn: str = (
        "postgresql+asyncpg://vanna_readonly:vanna_ro_2026@127.0.0.1:5432/talent_analytics"
    )
    milvus_host: str = "127.0.0.1"
    milvus_port: int = 19530
    milvus_db_name: str = "talentchain_2026"
    redis_url: str = "redis://127.0.0.1:6379/0"

    # 5. 本地持久化文件目录
    storage_root: str = "../storage"

    @property
    def is_ai_mock_active(self) -> bool:
        if self.ai_mock_mode == "true":
            return True
        if self.ai_mock_mode == "false":
            return False
        return not bool(self.dashscope_api_key.strip())

    @property
    def resolved_openai_base_url(self) -> str:
        """若用户将阿里云百炼/MaaS 的 /api/v1 填入 OPENAI_BASE_URL，自动归一化至 /compatible-mode/v1."""
        url = self.openai_base_url.rstrip("/")
        if "aliyuncs.com" in url and url.endswith("/api/v1"):
            return url[: -len("/api/v1")] + "/compatible-mode/v1"
        return url

    @property
    def resolved_dashscope_api_base(self) -> str:
        """提取原生 DashScope /api/v1 地址供 gte-rerank-v2 等原生服务使用."""
        if self.dashscope_api_base and "dashscope.aliyuncs.com" not in self.dashscope_api_base:
            return self.dashscope_api_base.rstrip("/")
        url = self.openai_base_url.rstrip("/")
        if "aliyuncs.com" in url and url.endswith("/compatible-mode/v1"):
            return url[: -len("/compatible-mode/v1")] + "/api/v1"
        return self.dashscope_api_base.rstrip("/")

    @property
    def resolved_storage_root(self) -> Path:
        raw = Path(self.storage_root)
        target = raw.resolve() if raw.is_absolute() else (_BACKEND_DIR / raw).resolve()
        target.mkdir(parents=True, exist_ok=True)
        return target


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    if os.environ.get("TC_STANDARD") == "m0":
        from app.core.standard import targets

        return Settings(_env_file=None, **targets())
    return Settings(_env_file=None, seed_demo_data=False, ai_mock_mode="true",
                    storage_root=str(_BACKEND_DIR.parent / ".standard-local" / "storage"))
