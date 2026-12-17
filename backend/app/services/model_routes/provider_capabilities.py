"""Official Beijing capabilities, injected only after durable budget reservation.

Pricing checked 2026-12-17: https://help.aliyun.com/zh/model-studio/model-pricing
CNY/million input/output: embedding-v3/v4 .5/0, gte-rerank-v2 .8/0,
qwen3.5-ocr .5/2. OCR max model input 49152; reserve it regardless of image bytes.
No credential discovery, remote image URLs, redirects, retries or mock fallback.
"""

import base64
import hashlib
import io
import json
import math
import re
import time
from urllib.parse import urlsplit

import httpx
from PIL import Image


def prepare_ocr_images(images):
    """Bound scan resolution locally before its exact derived payload is approved."""
    if len(images) != 1 or not isinstance(images[0], str) or len(images[0]) > 12_000_000:
        raise ValueError("One bounded inline scan required")
    value = images[0]
    if not re.match(r"^data:image/(png|jpeg);base64,", value):
        raise ValueError("Remote image fetching is prohibited")
    raw = base64.b64decode(value.split(",", 1)[1], validate=True)
    source = hashlib.sha256(raw).hexdigest()
    with Image.open(io.BytesIO(raw)) as picture:
        if picture.width * picture.height > 20_000_000:
            raise ValueError("Scan exceeds local pixel bound")
        if max(picture.size) <= 1024:
            return images, [source]
        picture.thumbnail((1024, 1024))
        output = io.BytesIO()
        picture.convert("RGB").save(output, format="JPEG", quality=85)
    return ["data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode()], [source]


class OfficialCapabilityTransport:
    def __init__(
        self,
        *,
        base_url,
        api_key,
        capability,
        model,
        input_limit=32000,
        output_limit=4096,
        input_byte_limit=2_000_000,
        transport=None,
    ):
        url = urlsplit(base_url)
        official = url.hostname == "dashscope.aliyuncs.com" or bool(
            re.fullmatch(r"[a-zA-Z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com", url.hostname or "")
        )
        if (
            not official
            or url.scheme != "https"
            or url.path.rstrip("/") not in ("/api/v1", "/compatible-mode/v1")
            or url.query
            or url.fragment
            or url.username
            or url.password
            or url.port
        ):
            raise ValueError("Explicit official Beijing base required")
        allowed = {
            "embedding": {"text-embedding-v3", "text-embedding-v4"},
            "rerank": {"gte-rerank-v2"},
            "vision": {"qwen3.5-ocr"},
        }
        if model not in allowed.get(capability, set()) or not api_key:
            raise ValueError("Explicit supported model and credentials required")
        if not 1 <= input_limit <= 131072 or not 1 <= output_limit <= 4096:
            raise ValueError("Invalid token bounds")
        if capability == "vision" and input_limit < 49152:
            raise ValueError("OCR requires full 49152 input-token reservation")
        if not 1 <= input_byte_limit <= 2_000_000:
            raise ValueError("Invalid byte bound")
        self.origin = "https://" + url.hostname
        self.key, self.capability, self.model = api_key, capability, model
        self.input_limit, self.output_limit = input_limit, output_limit
        self.input_byte_limit, self.transport = input_byte_limit, transport
        self.receipts = []

    def request(self, payload):
        if len(json.dumps(payload, ensure_ascii=False).encode()) > self.input_byte_limit:
            raise ValueError("Full payload exceeds byte limit")
        if self.capability == "embedding":
            texts = payload.get("texts")
            if (
                not isinstance(texts, list)
                or not 1 <= len(texts) <= 10
                or any(not isinstance(t, str) or not t for t in texts)
            ):
                raise ValueError("One to ten nonempty texts required")
            if sum(len(t.encode()) + 64 for t in texts) > self.input_limit:
                raise ValueError("Embedding input exceeds conservative token limit")
            return "/compatible-mode/v1/embeddings", dict(
                model=self.model, input=texts, dimensions=1024, encoding_format="float"
            )
        if self.capability == "rerank":
            query, chunks = payload.get("question"), payload.get("chunks")
            if (
                not isinstance(query, str)
                or not query
                or not isinstance(chunks, list)
                or not 1 <= len(chunks) <= 20
            ):
                raise ValueError("Bounded query and chunks required")
            documents = []
            for chunk in chunks:
                if not isinstance(chunk, dict) or not isinstance(chunk.get("chunk_text"), str):
                    raise ValueError("Invalid authorized chunk")
                documents.append(
                    (
                        f"{chunk.get('doc_title', '')} {chunk.get('section_title', '')}\n"
                        + chunk["chunk_text"]
                    ).strip()
                )
            # Native billing repeats the query per document; reserve that work too.
            if sum(len(query.encode()) + len(d.encode()) + 64 for d in documents) > self.input_limit:
                raise ValueError("Rerank input exceeds conservative paired-token limit")
            return "/api/v1/services/rerank/text-rerank/text-rerank", dict(
                model=self.model,
                input=dict(query=query, documents=documents),
                parameters=dict(top_n=min(5, len(documents)), return_documents=False),
            )
        images, prompt, maximum = payload.get("images"), payload.get("prompt"), payload.get("max_tokens")
        if not isinstance(images, list) or len(images) != 1 or not isinstance(prompt, str):
            raise ValueError("One embedded image and server prompt required")
        if type(maximum) is not int or not 1 <= maximum <= self.output_limit:
            raise ValueError("Output exceeds token bound")
        image = images[0]
        if not isinstance(image, str) or not re.match(r"^data:image/(png|jpeg);base64,", image):
            raise ValueError("Only embedded PNG/JPEG allowed")
        try:
            raw = base64.b64decode(image.split(",", 1)[1], validate=True)
            with Image.open(io.BytesIO(raw)) as decoded:
                if decoded.format not in ("PNG", "JPEG") or max(decoded.size) > 1024:
                    raise ValueError("Image exceeds local dimension limit")
                decoded.verify()
        except (OSError, ValueError) as exc:
            raise ValueError("Invalid bounded image") from exc
        if len(prompt.encode()) + 1024 > self.input_limit:
            raise ValueError("Prompt exceeds conservative bound")
        return "/api/v1/services/aigc/multimodal-generation/generation", dict(
            model=self.model,
            input=dict(
                messages=[
                    dict(role="user", content=[dict(image=image, max_pixels=1048576), dict(text=prompt)])
                ]
            ),
            parameters=dict(max_tokens=maximum, temperature=0, result_format="message"),
        )

    async def __call__(self, model, capability, payload, repair=False):
        if (model, capability) != (self.model, self.capability):
            raise ValueError("Capability/model differs from registered price")
        path, body = self.request(payload)
        began = time.monotonic()
        async with httpx.AsyncClient(
            transport=self.transport, timeout=30, trust_env=False, follow_redirects=False
        ) as client:
            response = await client.post(
                self.origin + path, json=body, headers={"Authorization": "Bearer " + self.key}
            )
        if response.status_code != 200:
            raise RuntimeError("Provider rejected request; retain reservation")
        raw = response.json()
        usage = raw.get("usage") or {}
        if capability == "vision":
            incoming, outgoing = usage.get("input_tokens"), usage.get("output_tokens")
        else:
            incoming = usage.get("prompt_tokens", usage.get("total_tokens"))
            outgoing = 0  # These two capabilities are input-only by provider tariff.
        if (
            type(incoming) is not int
            or type(outgoing) is not int
            or not 0 <= incoming <= self.input_limit
            or not 0 <= outgoing <= self.output_limit
        ):
            raise RuntimeError("Missing or invalid usage; retain reservation")
        if capability == "embedding":
            records = raw["data"]
            if sorted(r["index"] for r in records) != list(range(len(payload["texts"]))):
                raise RuntimeError("Embedding count/index mismatch; retain reservation")
            data = []
            for row in sorted(records, key=lambda r: r["index"]):
                vector = row["embedding"]
                if len(vector) != 1024 or any(
                    type(x) not in (int, float) or not math.isfinite(x) for x in vector
                ):
                    raise RuntimeError("Embedding shape/value mismatch; retain reservation")
                norm = math.sqrt(sum(x * x for x in vector))
                if not math.isfinite(norm) or norm == 0:
                    raise RuntimeError("Zero vector; retain reservation")
                data.append([x / norm for x in vector])
        elif capability == "rerank":
            data = [(r["index"], r["relevance_score"]) for r in raw["output"]["results"]]
            if (
                len(data) > min(5, len(payload["chunks"]))
                or len({i for i, _ in data}) != len(data)
                or any(
                    type(i) is not int
                    or not 0 <= i < len(payload["chunks"])
                    or type(s) not in (int, float)
                    or not math.isfinite(s)
                    or not 0 <= s <= 1
                    for i, s in data
                )
            ):
                raise RuntimeError("Invalid rerank result; retain reservation")
        else:
            content = raw["output"]["choices"][0]["message"]["content"]
            text = "".join(
                c["text"] for c in content if isinstance(c, dict) and isinstance(c.get("text"), str)
            )
            if not text:
                raise RuntimeError("OCR returned no text; retain reservation")
            # OCR does not promise JSON/structured output. Preserve text, never invent fields.
            try:
                parsed = json.loads(text)
            except ValueError:
                parsed = None
            data = (
                parsed
                if (
                    isinstance(parsed, dict) and set(parsed) == {"text"} and isinstance(parsed["text"], str)
                )
                else {"text": text}
            )
        self.receipts.append(
            dict(
                model=model,
                input_tokens=incoming,
                output_tokens=outgoing,
                latency_ms=int((time.monotonic() - began) * 1000),
            )
        )
        return dict(data=data, input_tokens=incoming, output_tokens=outgoing)
