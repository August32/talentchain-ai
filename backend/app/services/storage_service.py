"""Standard local and S3-compatible storage with isolated object namespaces."""

import hashlib
import os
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
    def keys(self):
        """List relative business objects only."""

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

    @staticmethod
    def _sanitize_filename(filename: str, bucket: StorageBucket) -> tuple[str, str]:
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
        unique_name = f"{date_tag}_{uuid.uuid4().hex}_{stem}{ext}"
        rel_path = f"{bucket}/{unique_name}"
        full_path = self.resolve_safe_path(rel_path)
        full_path.parent.mkdir(parents=True, exist_ok=True)
        with full_path.open("xb") as stream:
            stream.write(content)
        return rel_path

    def resolve_safe_path(self, relative_path: str) -> Path:
        cleaned = (relative_path or "").replace("\\", "/")
        if cleaned.split("/")[0] not in ALLOWED_EXTENSIONS or ":" in cleaned or ".." in cleaned.split("/"):
            raise AppException(ErrorCode.FORBIDDEN)
        candidate = (self.root_dir / cleaned).resolve()
        if candidate != self.root_dir / cleaned or not candidate.is_relative_to(self.root_dir):
            raise AppException(ErrorCode.FORBIDDEN, "检测到非法文件路径访问")
        return candidate

    def read_bytes(self, relative_path: str) -> bytes:
        target = self.resolve_safe_path(relative_path)
        if not target.exists() or not target.is_file():
            raise AppException(ErrorCode.NOT_FOUND, "目标文件不存在或已被清理")
        return target.read_bytes()

    def keys(self):
        for bucket in ALLOWED_EXTENSIONS:
            for path in (self.root_dir / bucket).rglob("*"):
                if path.is_file():
                    key = path.relative_to(self.root_dir).as_posix()
                    if self.resolve_safe_path(key) != path:
                        raise AppException(ErrorCode.FORBIDDEN)
                    yield key


class S3StorageAdapter(StorageProvider):
    """Use a dedicated Standard bucket and a provisioned, space-bound prefix."""

    def __init__(self, client, bucket, marker):
        self.client, self.bucket = client, bucket
        self.prefix = "tc/standard/m0/"
        response = client.get_object(Bucket=bucket, Key=self.prefix + ".space")
        if response["Body"].read() != marker.encode():
            raise AppException(ErrorCode.FORBIDDEN)

    def resolve_safe_path(self, relative_path):
        raise AppException(ErrorCode.FORBIDDEN, "对象存储不提供本地路径")

    def object_key(self, key):
        parts = key.split("/")
        if (
            len(parts) != 2
            or parts[0] not in ALLOWED_EXTENSIONS
            or not parts[1]
            or parts[1] in (".", "..")
            or "\\" in key
            or ":" in key
        ):
            raise AppException(ErrorCode.FORBIDDEN)
        return self.prefix + key

    def save_bytes(self, bucket, filename, content):
        if len(content) > MAX_SINGLE_FILE_BYTES:
            raise AppException(ErrorCode.FILE_LIMIT_EXCEEDED)
        stem, ext = LocalStorageAdapter._sanitize_filename(filename, bucket)
        key = f"{bucket}/{uuid.uuid4().hex}_{stem}{ext}"
        self.client.put_object(
            Bucket=self.bucket,
            Key=self.object_key(key),
            Body=content,
            Metadata={"sha256": hashlib.sha256(content).hexdigest()},
        )
        return key

    def read_bytes(self, relative_path):
        response = self.client.get_object(Bucket=self.bucket, Key=self.object_key(relative_path))
        content = response["Body"].read()
        if hashlib.sha256(content).hexdigest() != response["Metadata"].get("sha256"):
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "对象摘要不匹配")
        return content

    def keys(self):
        for page in self.client.get_paginator("list_objects_v2").paginate(
            Bucket=self.bucket, Prefix=self.prefix
        ):
            for obj in page.get("Contents", []):
                key = obj["Key"][len(self.prefix) :]
                if key != ".space":
                    self.object_key(key)
                    yield key


def get_storage_provider() -> StorageProvider:
    from app.core import standard

    mode = os.getenv("TC_STORAGE", "local")
    if mode == "local":
        return LocalStorageAdapter()
    standard.validate(get_settings())
    import boto3
    from botocore.config import Config

    endpoint = os.environ["TC_S3_ENDPOINT"]
    standard.require(
        mode == "s3"
        and (endpoint.startswith("https://") or re.fullmatch(r"http://127\.0\.0\.1:\d+", endpoint)),
        "invalid S3 endpoint",
    )
    client = boto3.client(
        "s3",
        endpoint_url=endpoint,
        region_name="us-east-1",
        aws_access_key_id=os.environ["TC_S3_ACCESS"],
        aws_secret_access_key=os.environ["TC_S3_SECRET"],
        config=Config(
            s3={"addressing_style": "path"}, proxies={}, request_checksum_calculation="when_required"
        ),
    )
    return S3StorageAdapter(client, "tc-standard-m0", standard.secrets()["STD_MARK"])
