"""OpenAI-compatible gateway; real keys never silently fall back to simulation."""

import asyncio
import json
import math
import os
import time
from collections.abc import AsyncIterator
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlparse

import httpx
from dotenv import dotenv_values
from json_repair import repair_json
from openai import APIConnectionError, APIStatusError, APITimeoutError, AsyncOpenAI
from pydantic import BaseModel, ValidationError

from app.ai.milvus_init import deterministic_text_vector
from app.ai.prompts import render_prompt
from app.core.config import Settings, get_settings
from app.core.database import get_mysql_db
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import AICallLog


class LLMGateway:
    def __init__(
        self,
        settings: Settings | None = None,
        *,
        user_id=None,
        request_id=None,
        agent_type="gateway",
        skill_code="",
        audit=True,
        audit_db=None,
        audit_queue=None,
        execution=None,
    ):
        self.settings = settings or get_settings()
        self.env = ({} if os.getenv("TC_STANDARD") == "m0"
                    else dotenv_values(Path(__file__).resolve().parents[3] / ".env"))
        self.key = self.config("OPENAI_API_KEY") or self.settings.dashscope_api_key.strip()
        self.rerank_base = self.config("RERANK_BASE_URL") or self.settings.resolved_dashscope_api_base
        self.rerank_key = self.config("RERANK_API_KEY") or self.settings.dashscope_api_key.strip()
        host = urlparse(self.settings.resolved_openai_base_url).hostname or ""
        self.rerank_allowed = host.endswith(".aliyuncs.com") or bool(self.config("RERANK_BASE_URL"))
        self.mock = self.settings.ai_mock_mode == "true" or (
            self.settings.ai_mock_mode == "auto" and not self.key
        )
        self.user_id, self.request_id = user_id, request_id
        self.agent_type, self.skill_code, self.audit = agent_type, skill_code, audit
        self.token_usage = {"prompt_tokens": 0, "completion_tokens": 0}
        self.latency_ms = 0
        self.audit_db = audit_db
        self.audit_queue = audit_queue
        self.error_msg = None
        self.execution = execution

    def config(self, name):
        return (os.environ.get(name, self.env.get(name, "")) or "").strip()

    def _require_live_context(self):
        # S4-01: legacy callers have no complete server-owned classification,
        # approved scope or durable reservation. Never infer public from content
        # or silently send these inputs to the legacy cloud configuration.
        raise AppException(
            ErrorCode.DEPENDENCY_UNAVAILABLE,
            "真实模型调用需接入服务端授权分级、批准范围与持久预算预留",
        )

    def client(self):
        self._require_live_context()
        return AsyncOpenAI(
            api_key=self.key or "missing",
            base_url=self.settings.resolved_openai_base_url,
            timeout=90,
            http_client=httpx.AsyncClient(timeout=httpx.Timeout(90, connect=15, read=90)),
            max_retries=0,
        )

    async def _retry(self, operation, timeout_sec=90):
        for attempt in range(3):
            try:
                async with asyncio.timeout(timeout_sec):
                    return await operation()
            except (
                APIStatusError,
                APIConnectionError,
                APITimeoutError,
                httpx.HTTPError,
                TimeoutError,
            ) as exc:
                status = getattr(exc, "status_code", None)
                if status is None and isinstance(exc, httpx.HTTPStatusError):
                    status = exc.response.status_code
                if attempt == 2 or (status and status not in (429, 502, 503, 504)):
                    body = getattr(exc, "body", None)
                    err_code = None
                    if isinstance(body, dict):
                        err_code = body.get("code") or (
                            body.get("error", {}).get("code")
                            if isinstance(body.get("error"), dict)
                            else None
                        )
                    detail = type(exc).__name__
                    if status:
                        suffix = f"/{err_code}" if err_code else ""
                        detail += f"(HTTP {status}{suffix})"
                    self.error_msg = detail[:500]
                    msg = None
                    if status == 404 or err_code == "model_not_found":
                        msg = "AI 模型未找到或不可用，请检查模型配置"
                    elif isinstance(exc, (APITimeoutError, httpx.TimeoutException, TimeoutError)):
                        msg = "AI 模型响应超时，请稍后重试"
                    raise AppException(ErrorCode.AI_UPSTREAM_ERROR, msg) from None
                await asyncio.sleep(2**attempt)

    async def _with_fallback(self, operation, model, fallback=None, timeout_sec=90):
        try:
            return await self._retry(lambda: operation(model), timeout_sec=timeout_sec), model
        except AppException:
            fallback = self.config("LLM_FALLBACK_MODEL") or fallback
            if not fallback or fallback == model:
                raise
            self.error_msg = None
            return await self._retry(lambda: operation(fallback), timeout_sec=timeout_sec), fallback

    async def _record(self, model, started, usage=None, status="success"):
        self.latency_ms = int((time.monotonic() - started) * 1000)
        if usage is None and self.execution is not None:
            usage = SimpleNamespace(**self.execution.token_usage)
        if usage:
            self.token_usage = {
                "prompt_tokens": getattr(usage, "prompt_tokens", 0) or 0,
                "completion_tokens": getattr(usage, "completion_tokens", 0) or 0,
            }
        else:
            self.token_usage = {"prompt_tokens": 0, "completion_tokens": 0}
        if not self.audit:
            return
        if self.audit_queue is not None:
            self.audit_queue.append(
                AICallLog(
                    user_id=self.user_id,
                    request_id=self.request_id,
                    agent_type=self.agent_type,
                    skill_code=self.skill_code,
                    model_name=model,
                    **self.token_usage,
                    latency_ms=self.latency_ms,
                    status=status,
                    error_msg=self.error_msg if status == "error" else None,
                )
            )
            return
        if self.audit_db is not None:
            self.audit_db.add(
                AICallLog(
                    user_id=self.user_id,
                    request_id=self.request_id,
                    agent_type=self.agent_type,
                    skill_code=self.skill_code,
                    model_name=model,
                    **self.token_usage,
                    latency_ms=self.latency_ms,
                    status=status,
                    error_msg=self.error_msg if status == "error" else None,
                )
            )
            return
        async for db in get_mysql_db():
            db.add(
                AICallLog(
                    user_id=self.user_id,
                    request_id=self.request_id,
                    agent_type=self.agent_type,
                    skill_code=self.skill_code,
                    model_name=model,
                    **self.token_usage,
                    latency_ms=self.latency_ms,
                    status=status,
                    error_msg=self.error_msg if status == "error" else None,
                )
            )
            await db.commit()

    async def structured(
        self,
        scene: str,
        data: dict,
        schema: type[BaseModel],
        *,
        mock_data: dict,
        preference=None,
        images=None,
        model=None,
        max_tokens=4096,
        temperature=0.1,
    ):
        if getattr(self, "before_call", None):
            await self.before_call()
        if getattr(self, "assistant_memory", None):
            data = {**data, "authorized_assistant_history": self.assistant_memory}
        if getattr(self, "assistant_preferences", None):
            preference = json.dumps(self.assistant_preferences)
        started = time.monotonic()
        model = model or self.settings.llm_main_model
        usage = None
        status = "success"
        try:
            if self.mock:
                return schema.model_validate(mock_data)
            if self.execution is not None:
                image_sources = []
                if images:
                    from app.services.model_routes.provider_capabilities import prepare_ocr_images

                    images, image_sources = prepare_ocr_images(images)
                return await self.execution.execute(
                    scene,
                    "vision" if images else "chat",
                    {
                        "data": data,
                        "images": images,
                        **({"image_source_digests": image_sources} if image_sources else {}),
                        "response_format": {"type": "json_object"},
                        "preference": preference,
                        "prompt": render_prompt(
                            scene, {**data, "output_schema": schema.model_json_schema()}, preference
                        ),
                        "max_tokens": max_tokens,
                        "temperature": temperature,
                    },
                    schema.model_validate,
                )
            prompt = render_prompt(scene, {**data, "output_schema": schema.model_json_schema()}, preference)
            async with self.client() as client:
                for attempt in range(2):
                    messages = [{"role": "system", "content": prompt}]
                    if images:
                        messages.append(
                            {
                                "role": "user",
                                "content": [
                                    {"type": "image_url", "image_url": {"url": url}} for url in images
                                ],
                            }
                        )
                    response, used_model = await self._with_fallback(
                        lambda selected, messages=messages: client.chat.completions.create(
                            model=selected,
                            messages=messages,
                            temperature=temperature,
                            max_tokens=max_tokens,
                            response_format={"type": "json_object"},
                        ),
                        model,
                    )
                    if used_model != model:
                        status = "fallback"
                        model = used_model
                    usage = response.usage
                    try:
                        return schema.model_validate(
                            json.loads(repair_json(response.choices[0].message.content))
                        )
                    except (ValidationError, ValueError, TypeError) as exc:
                        hint = (
                            "; ".join(
                                ".".join(map(str, error["loc"])) + ": " + error["type"]
                                for error in exc.errors(include_input=False, include_url=False)
                            )
                            if isinstance(exc, ValidationError)
                            else type(exc).__name__
                        )
                        self.error_msg = hint[:500]
                        if attempt:
                            raise AppException(
                                ErrorCode.AI_UPSTREAM_ERROR, "AI结构化结果校验失败"
                            ) from None
                        prompt = render_prompt(
                            scene,
                            {
                                "validation_error": hint,
                                **data,
                                "output_schema": schema.model_json_schema(),
                            },
                            preference,
                        )
        except BaseException as exc:
            status = "error"
            self.error_msg = self.error_msg or type(exc).__name__
            raise
        finally:
            await self._record(model, started, usage, status)

    async def stream(self, scene, data, *, mock_text="", preference=None) -> AsyncIterator[str]:
        if getattr(self, "before_call", None):
            await self.before_call()
        if getattr(self, "assistant_memory", None):
            data = {**data, "authorized_assistant_history": self.assistant_memory}
        if getattr(self, "assistant_preferences", None):
            preference = json.dumps(self.assistant_preferences)
        started, usage, status = time.monotonic(), None, "success"
        model = self.settings.llm_fast_model if scene == "policy_rag" else self.settings.llm_main_model
        try:
            if self.mock:
                for i in range(0, len(mock_text), 12):
                    await asyncio.sleep(0)
                    yield mock_text[i : i + 12]
            else:
                if self.execution is not None:
                    result = await self.execution.execute(
                        scene,
                        "chat",
                        {
                            "data": data,
                            "preference": preference,
                            "prompt": render_prompt(scene, data, preference),
                            "max_tokens": 2048,
                        },
                        lambda value: str(value),
                    )
                    # A single validated generation: never append a fallback after emitted text.
                    yield result
                    return
                async with self.client() as client:

                    async def open_stream(selected):
                        stream = None
                        try:
                            async with asyncio.timeout(15):
                                stream = await client.chat.completions.create(
                                    model=selected,
                                    messages=[
                                        {
                                            "role": "system",
                                            "content": render_prompt(scene, data, preference),
                                        }
                                    ],
                                    temperature=0.1,
                                    max_tokens=2048,
                                    stream=True,
                                    stream_options={"include_usage": True},
                                )
                                first = await anext(stream)
                            return stream, first
                        except BaseException:
                            if stream is not None:
                                await stream.close()
                            raise

                    (stream, first), used_model = await self._with_fallback(
                        open_stream, model, self.settings.llm_main_model if scene == "policy_rag" else None
                    )
                    if used_model != model:
                        model, status = used_model, "fallback"
                    async with stream:
                        if first.usage:
                            usage = first.usage
                        if first.choices and first.choices[0].delta.content:
                            yield first.choices[0].delta.content
                        async for chunk in stream:
                            if chunk.usage:
                                usage = chunk.usage
                            if chunk.choices and chunk.choices[0].delta.content:
                                yield chunk.choices[0].delta.content
        except asyncio.CancelledError:
            status = "fallback"
            raise
        except (APIStatusError, APIConnectionError, APITimeoutError, httpx.HTTPError, TimeoutError):
            status = "error"
            raise AppException(ErrorCode.AI_UPSTREAM_ERROR) from None
        except BaseException:
            status = "error"
            raise
        finally:
            await self._record(model, started, usage, status)

    async def embed(self, texts: list[str]) -> list[list[float]]:
        if getattr(self, "before_call", None):
            await self.before_call()
        if not texts:
            return []
        if len(texts) > 10:
            result = []
            for start in range(0, len(texts), 10):
                result.extend(await self.embed(texts[start : start + 10]))
            return result
        started, usage, status = time.monotonic(), None, "success"
        try:
            if self.mock:
                return [deterministic_text_vector(t) for t in texts]
            if self.execution is not None:

                def validate_vectors(value):
                    if len(value) != len(texts) or any(len(v) != 1024 for v in value):
                        raise ValueError("invalid vector dimensions")
                    return value

                return await self.execution.execute(
                    "embedding", "embedding", {"texts": texts}, validate_vectors
                )
            async with self.client() as client:
                response = await self._retry(
                    lambda: client.embeddings.create(
                        model=self.settings.embedding_model,
                        input=texts,
                        dimensions=1024,
                    )
                )
                usage = response.usage
                vectors = [d.embedding for d in sorted(response.data, key=lambda d: d.index)]
                if len(vectors) != len(texts) or any(len(v) != 1024 for v in vectors):
                    raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "向量维度不符合1024维契约")
                return [[n / (math.sqrt(sum(x * x for x in v)) or 1) for n in v] for v in vectors]
        except BaseException:
            status = "error"
            raise
        finally:
            await self._record(self.settings.embedding_model, started, usage, status)

    async def rerank(self, question: str, chunks: list[dict]) -> list[tuple[int, float]]:
        if getattr(self, "before_call", None):
            await self.before_call()
        if not chunks:
            return []
        if self.mock:
            query = deterministic_text_vector(question)
            return sorted(
                [
                    (
                        i,
                        max(
                            0,
                            sum(
                                a * b
                                for a, b in zip(
                                    query, deterministic_text_vector(c["chunk_text"]), strict=True
                                )
                            ),
                        ),
                    )
                    for i, c in enumerate(chunks)
                ],
                key=lambda x: -x[1],
            )[:5]
        if self.execution is not None:
            return await self.execution.execute(
                "rerank",
                "rerank",
                {"question": question, "chunks": chunks},
                lambda value: [(int(index), float(score)) for index, score in value],
            )
        if not self.rerank_allowed or not self.rerank_key:
            raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "私有模型需显式配置RERANK_BASE_URL与重排密钥")
        started, status, usage = time.monotonic(), "success", None
        try:
            result, raw_usage = await self._rerank_real(question, chunks, started)
            usage = SimpleNamespace(prompt_tokens=raw_usage.get("total_tokens", 0), completion_tokens=0)
            return result
        except BaseException:
            status = "error"
            raise
        finally:
            await self._record(self.settings.rerank_model, started, usage, status)

    async def _rerank_real(self, question, chunks, started):
        self._require_live_context()
        async with httpx.AsyncClient(timeout=30) as client:

            async def call():
                response = await client.post(
                    self.rerank_base.rstrip("/") + "/services/rerank/text-rerank/text-rerank",
                    headers={"Authorization": f"Bearer {self.rerank_key}"},
                    json={
                        "model": self.settings.rerank_model,
                        "input": {
                            "query": question,
                            "documents": [
                                (
                                    f"{c.get('doc_title', '')} "
                                    f"{c.get('section_title', '')}\n{c['chunk_text']}"
                                ).strip()
                                for c in chunks
                            ],
                        },
                        "parameters": {"top_n": 5, "return_documents": False},
                    },
                )
                response.raise_for_status()
                return response.json()

            payload = await self._retry(call)
            return [(r["index"], r["relevance_score"]) for r in payload["output"]["results"]], payload.get(
                "usage", {}
            )
