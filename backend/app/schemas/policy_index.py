"""Shared persistent projection publication fingerprint; never a permission grant."""

import hashlib
import json
from typing import Literal

from pydantic import Field, model_validator

from app.ai.milvus_init import COL_POLICY_CHUNKS, physical_collection
from app.schemas.model_routes import Id, Version, Wire


class IndexedPolicyChunk(Wire):
    id: Id
    content_hash: str = Field(pattern=r"^[a-f0-9]{64}$")


class PolicyIndexManifest(Wire):
    space: str
    generation: Literal[1] = 1
    policy_version_id: Id
    rule_version: Version
    model_identity: str = Field(min_length=1, max_length=128)
    source_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    chunks: list[IndexedPolicyChunk] = Field(min_length=1)

    @model_validator(mode="after")
    def unique_chunks(self):
        physical_collection(COL_POLICY_CHUNKS, self.generation, self.space)
        if len({c.id for c in self.chunks}) != len(self.chunks):
            raise ValueError("Duplicate chunk identity")
        return self

    def watermark(self):
        data = self.model_dump(mode="json")
        data["chunks"] = sorted(data["chunks"], key=lambda c: c["id"])
        data["collection"] = physical_collection(COL_POLICY_CHUNKS, self.generation, self.space)
        data["count"] = len(self.chunks)
        return hashlib.sha256(json.dumps(
            data, sort_keys=True, separators=(",", ":"), allow_nan=False
        ).encode()).hexdigest()
