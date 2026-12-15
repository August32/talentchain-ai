"""Server-owned routing primitives. No environment discovery or live transport fallback."""

import asyncio
from dataclasses import dataclass
from decimal import Decimal

import httpx

from app.core.exceptions import AppException, ErrorCode
from app.schemas.model_routes import ModelEndpointChoice, ModelRouteOut


def blocked(message="模型安全上下文或持久预算尚未接入"):
    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, message)


@dataclass(frozen=True)
class AuthorizedInputs:
    """Construct only after reauthorizing every input, history and derived value.

    Labels must come from the owning server sources, never HTTP request fields.
    An empty or unknown label set is intentionally unusable.
    """

    labels: tuple[str, ...]
    authorized: bool

    def classification(self):
        order = {"public": 0, "internal": 1, "sensitive": 2}
        if not self.authorized or not self.labels or any(x not in order for x in self.labels):
            blocked("输入授权或数据等级不完整")
        return max(self.labels, key=order.__getitem__)


class Registry:
    def __init__(self, choices=()):
        self._choices = {}
        for choice in choices:
            item = ModelEndpointChoice.model_validate(choice).model_copy(deep=True)
            if item.endpoint_ref in self._choices:
                raise ValueError("duplicate endpoint reference")
            self._choices[item.endpoint_ref] = item

    def choices(self):
        return [x.model_copy(deep=True) for x in self._choices.values()]

    def validate(self, route):
        endpoint = self._choices.get(route.endpoint_ref)
        if (
            endpoint is None
            or route.capability not in endpoint.capabilities
            or route.model_name not in endpoint.models
            or (route.data_class == "sensitive" and endpoint.domain != "local")
        ):
            raise AppException(ErrorCode.INVALID_PARAMS, "端点或模型不符合路由约束")
        return endpoint.model_copy(deep=True)

    def select(self, routes, scene, capability, inputs):
        level = inputs.classification()
        selected = []
        for route in sorted(routes, key=lambda r: (r.priority, r.id)):
            if (route.scenario, route.capability, route.data_class, route.status) != (
                scene,
                capability,
                level,
                "active",
            ):
                continue
            endpoint = self.validate(route)
            if endpoint.available:
                selected.append((route, endpoint))
        if not selected:
            blocked("没有符合数据等级及能力要求的可用端点")
        # All fallback attempts stay within the first selected endpoint's domain.
        domain = selected[0][1].domain
        return [(r, e) for r, e in selected if e.domain == domain]


class SimulatedExecutor:
    """Offline contract harness, deliberately accepts MockTransport only.

    Shared attempt limit includes JSON repair and endpoint fallback. No paid/live
    adapter exists until durable reservations and approval scope are integrated.
    """

    def __init__(self, registry: Registry, transport: httpx.MockTransport, attempts=3, timeout=1):
        if not isinstance(transport, httpx.MockTransport) or not 1 <= attempts <= 3:
            raise ValueError("offline transport and 1..3 attempts required")
        self.registry, self.transport = registry, transport
        self.attempts, self.timeout = attempts, timeout

    async def structured(self, routes: list[ModelRouteOut], scene, capability, inputs, data, schema):
        candidates = self.registry.select(routes, scene, capability, inputs)
        async with httpx.AsyncClient(transport=self.transport) as client:
            repairs = 0
            for attempt in range(self.attempts):
                route, _ = candidates[min(attempt, len(candidates) - 1)]
                try:
                    async with asyncio.timeout(self.timeout):
                        response = await client.post(
                            "https://simulation.invalid/generate",
                            json={"model": route.model_name, "data": data, "repair": bool(repairs)},
                        )
                    if response.status_code in (429, 502, 503, 504):
                        continue
                    if response.is_error:
                        break
                    try:
                        return schema.model_validate_json(response.text)
                    except ValueError:
                        repairs += 1
                        if repairs > 1:
                            break
                except (httpx.TransportError, TimeoutError):
                    continue
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "模拟调用失败或结构校验未通过")


def estimate(price, input_tokens, output_tokens):
    if price is None or any(type(x) is not int or x < 0 for x in (input_tokens, output_tokens)):
        blocked("价格或Token上限未知，不能估价")
    return (
        Decimal(price.input_per_million) * input_tokens + Decimal(price.output_per_million) * output_tokens
    ) / Decimal(1000000)
