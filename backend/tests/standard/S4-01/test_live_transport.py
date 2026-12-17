import json

import httpx
import pytest

from app.services.model_routes.live_transport import OfficialChatTransport


def adapter(handler):
    return OfficialChatTransport(
        base_url='https://dashscope.aliyuncs.com/compatible-mode/v1',
        api_key='synthetic-not-a-key', models=['qwen-plus'],
        transport=httpx.MockTransport(handler),
    )


async def test_usage_and_disabled_paid_features():
    sent = []

    def provider(request):
        body = json.loads(request.content)
        sent.append(body)
        return httpx.Response(200, json={
            'model': 'qwen-plus-2025-12-01',
            'usage': {'prompt_tokens': 20, 'completion_tokens': 5},
            'choices': [{'message': {'content': '{"value":1}'}}],
        })

    transport = adapter(provider)
    result = await transport('qwen-plus', 'chat', {'prompt': 'synthetic', 'max_tokens': 16,
                                                   'response_format': {'type': 'json_object'}})
    assert result == dict(data={'value': 1}, input_tokens=20, output_tokens=5)
    assert len(sent) == 1 and not sent[0]['enable_search'] and not sent[0]['enable_thinking']
    assert sent[0]['response_format'] == {'type': 'json_object'}
    assert transport.receipts[0]['model'] == 'qwen-plus-2025-12-01'


async def test_timeout_never_retries_and_missing_usage_is_not_zero():
    calls = []

    def provider(request):
        calls.append(True)
        raise httpx.ReadTimeout('synthetic timeout')

    with pytest.raises(httpx.ReadTimeout):
        await adapter(provider)('qwen-plus', 'chat', {'prompt': 'synthetic', 'max_tokens': 16})
    assert calls == [True]
    with pytest.raises(RuntimeError, match='usage'):
        await adapter(lambda r: httpx.Response(200, json={}))(
            'qwen-plus', 'chat', {'prompt': 'synthetic', 'max_tokens': 16}
        )


def test_reject_private_or_redirectable_endpoints():
    for url in ['https://private.invalid/compatible-mode/v1',
                'https://dashscope.aliyuncs.com/compatible-mode/v1?target=x',
                'http://dashscope.aliyuncs.com/compatible-mode/v1']:
        with pytest.raises(ValueError):
            OfficialChatTransport(base_url=url, api_key='synthetic', models=['qwen-plus'])


async def test_complete_json_fence_is_decoded_locally_without_another_request():
    calls = []

    def provider(request):
        calls.append(True)
        return httpx.Response(200, json={
            'model': 'qwen-plus', 'usage': {'prompt_tokens': 20, 'completion_tokens': 12},
            'choices': [{'message': {'content': '```json\n{"questions":[]}\n```'}}],
        })

    result = await adapter(provider)('qwen-plus', 'chat', {'prompt': 'synthetic', 'max_tokens': 16})
    assert result['data'] == {'questions': []} and calls == [True]
