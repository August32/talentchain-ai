"""统一文件存储抽象接口与本地持久化目录适配器（对齐 02 §1.2 & 05 §1 上传防呆红线）.

后续升集群版仅需新增 MinIOStorageAdapter / OSSStorageAdapter 实现 StorageProvider 即可零业务改动切换。
"""

import re
import uuid
from abc import ABC, abstractmethod
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from app.core.config import get_settings
from app.core.exceptions import AppException, ErrorCode

StorageBucket = Literal["resumes", "policies", "reports"]

MAX_BATCH_FILES = 20
MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024  # 20 MB

ALLOWED_EXTENSIONS: dict[StorageBucket, set[str]] = {
    "resumes": {".pdf", ".docx", ".txt", ".png", ".jpg", ".jpeg"},
    "policies": {".pdf", ".docx", ".txt", ".xlsx", ".md"},
    "reports": {".docx", ".pdf"},
}


def validate_batch_count(count: int) -> None:
    if count <= 0 or count > MAX_BATCH_FILES:
        raise AppException(
            ErrorCode.FILE_LIMIT_EXCEEDED,
            f"单次上传文件数量须在 1~{MAX_BATCH_FILES} 个之间（当前 {count} 个）",
        )


class StorageProvider(ABC):
    @abstractmethod
    def save_bytes(self, bucket: StorageBucket, filename: str, content: bytes) -> str:
        """保存文件并返回相对存储路径（如 resumes/20261208_a1b2_resume.pdf）."""

    @abstractmethod
    def read_bytes(self, relative_path: str) -> bytes:
        """按相对路径读取文件二进制内容（带防目录穿越保护）."""

    @abstractmethod
    def resolve_safe_path(self, relative_path: str) -> Path:
        """返回经防穿越校验后的真实本地路径."""


class LocalStorageAdapter(StorageProvider):
    def __init__(self, root_dir: Path | None = None) -> None:
        self.root_dir = (root_dir or get_settings().resolved_storage_root).resolve()
        for b in ("resumes", "policies", "reports"):
            (self.root_dir / b).mkdir(parents=True, exist_ok=True)

    def _sanitize_filename(self, filename: str, bucket: StorageBucket) -> tuple[str, str]:
        raw_name = Path(filename or "unnamed").name
        ext = Path(raw_name).suffix.lower()
        if ext not in ALLOWED_EXTENSIONS[bucket]:
            allowed_str = ", ".join(sorted(ALLOWED_EXTENSIONS[bucket]))
            raise AppException(
                ErrorCode.UNSUPPORTED_FILE_TYPE,
                f"不支持的文件后缀 '{ext or '无'}'，当前模块仅允许: {allowed_str}",
            )
        stem = re.sub(r"[^\w\u4e00-\u9fff.-]+", "_", Path(raw_name).stem).strip("_") or "file"
        return stem[:64], ext

    def save_bytes(self, bucket: StorageBucket, filename: str, content: bytes) -> str:
        if len(content) > MAX_SINGLE_FILE_BYTES:
            raise AppException(
                ErrorCode.FILE_LIMIT_EXCEEDED,
                f"文件 '{filename}' 体积超过 20MB 上限",
            )
        stem, ext = self._sanitize_filename(filename, bucket)
        date_tag = datetime.now(UTC).strftime("%Y%m%d")
        unique_name = f"{date_tag}_{uuid.uuid4().hex[:8]}_{stem}{ext}"
        rel_path = f"{bucket}/{unique_name}"
        full_path = self.resolve_safe_path(rel_path)
        full_path.parent.mkdir(parents=True, exist_ok=True)
        full_path.write_bytes(content)
        return rel_path

    def resolve_safe_path(self, relative_path: str) -> Path:
        cleaned = (relative_path or "").replace("\\", "/").lstrip("/")
        candidate = (self.root_dir / cleaned).resolve()
        if not candidate.is_relative_to(self.root_dir):
            raise AppException(ErrorCode.FORBIDDEN, "检测到非法文件路径访问")
        return candidate

    def read_bytes(self, relative_path: str) -> bytes:
        target = self.resolve_safe_path(relative_path)
        if not target.exists() or not target.is_file():
            raise AppException(ErrorCode.NOT_FOUND, "目标文件不存在或已被清理")
        return target.read_bytes()


def get_storage_provider() -> LocalStorageAdapter:
    return LocalStorageAdapter()
