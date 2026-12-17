import base64
import io
import json

import httpx
import pytest
from PIL import Image

from app.services.model_routes.provider_capabilities import OfficialCapabilityTransport


def adapter(capability, handler, **kwargs):
    model = {"embedding": "text-embedding-v3", "rerank": "gte-rerank-v2", "vision": "qwen3.5-ocr"}[
        capability
    ]
    return OfficialCapabilityTransport(
        base_url="https://dashscope.aliyuncs.com/api/v1",
        api_key="synthetic-only",
        capability=capability,
        model=model,
        transport=httpx.MockTransport(handler),
        **kwargs,
    )


async def test_embedding_dimensions_order_and_normalization():
    seen = []

    def provider(request):
        seen.append(json.loads(request.content))
        return httpx.Response(
            200,
            json={
                "usage": {"prompt_tokens": 5},
                "data": [
                    {"index": 1, "embedding": [0, 2] + [0] * 1022},
                    {"index": 0, "embedding": [2] + [0] * 1023},
                ],
            },
        )

    value = await adapter("embedding", provider)("text-embedding-v3", "embedding", {"texts": ["a", "b"]})
    assert value["data"][0][0] == 1 and value["data"][1][1] == 1
    assert seen[0]["dimensions"] == 1024 and value["input_tokens"] == 5


async def test_rerank_payload_matches_gateway_and_receipt():
    def provider(request):
        body = json.loads(request.content)
        assert body["input"]["documents"] == ["制度 第一条\n正文"]
        assert body["parameters"]["return_documents"] is False
        return httpx.Response(
            200,
            json={
                "usage": {"total_tokens": 8},
                "output": {"results": [{"index": 0, "relevance_score": 0.8}]},
            },
        )

    value = await adapter("rerank", provider)(
        "gte-rerank-v2",
        "rerank",
        {
            "question": "问",
            "chunks": [{"doc_title": "制度", "section_title": "第一条", "chunk_text": "正文"}],
        },
    )
    assert value == {"data": [(0, 0.8)], "input_tokens": 8, "output_tokens": 0}


def image(size=(4, 4)):
    buffer = io.BytesIO()
    Image.new("RGB", size).save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()


async def test_ocr_uses_embedded_image_and_plaintext_envelope():
    def provider(request):
        body = json.loads(request.content)
        assert "response_format" not in body
        assert body["input"]["messages"][0]["content"][0]["image"].startswith("data:")
        return httpx.Response(
            200,
            json={
                "usage": {"input_tokens": 100, "output_tokens": 5},
                "output": {"choices": [{"message": {"content": [{"text": "合成正文"}]}}]},
            },
        )

    value = await adapter("vision", provider, input_limit=49152)(
        "qwen3.5-ocr", "vision", {"images": [image()], "prompt": "extract", "max_tokens": 10}
    )
    assert value["data"] == {"text": "合成正文"}


async def test_invalid_usage_and_redirect_do_not_become_free_success():
    for response in [
        httpx.Response(200, json={"data": []}),
        httpx.Response(302, headers={"Location": "https://private.invalid"}),
    ]:
        calls = []

        def provider(request, response=response, calls=calls):
            calls.append(True)
            return response

        with pytest.raises(RuntimeError):
            await adapter("embedding", provider)("text-embedding-v3", "embedding", {"texts": ["a"]})
        assert calls == [True]


async def test_timeout_has_no_transport_retry():
    calls = []

    def provider(request):
        calls.append(True)
        raise httpx.ReadTimeout("synthetic")

    with pytest.raises(httpx.ReadTimeout):
        await adapter("embedding", provider)("text-embedding-v3", "embedding", {"texts": ["a"]})
    assert calls == [True]


async def test_limits_reject_before_any_request():
    def forbidden(request):
        pytest.fail("Must not send")

    with pytest.raises(ValueError, match="paired-token"):
        await adapter("rerank", forbidden, input_limit=100)(
            "gte-rerank-v2", "rerank", {"question": "x" * 40, "chunks": [{"chunk_text": "a"}] * 3}
        )
    for source in ["https://private.invalid/image.png", image((1025, 4))]:
        with pytest.raises(ValueError):
            await adapter("vision", forbidden, input_limit=49152)(
                "qwen3.5-ocr", "vision", {"images": [source], "prompt": "extract", "max_tokens": 10}
            )
    with pytest.raises(ValueError, match="49152"):
        adapter("vision", forbidden)


def test_scan_is_resized_locally_before_payload_approval():
    from app.services.model_routes.provider_capabilities import prepare_ocr_images

    picture = Image.new("RGB", (1600, 1200), "white")
    buffer = io.BytesIO()
    picture.save(buffer, format="PNG")
    original = "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()
    images, sources = prepare_ocr_images([original])
    assert len(sources) == 1 and len(sources[0]) == 64
    with Image.open(io.BytesIO(base64.b64decode(images[0].split(",", 1)[1]))) as resized:
        assert max(resized.size) == 1024
    with pytest.raises(ValueError):
        prepare_ocr_images(["https://private.invalid/image.png"])
