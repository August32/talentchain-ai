"""Explicit official-provider transport; installed only behind RoutedExecution.

No dotenv discovery, retries, endpoint fallback, tools, images, or paid search.
An absent/malformed usage receipt raises and retains the durable reservation.
"""

import json
import re
import time
from urllib.parse import urlsplit

import httpx


class OfficialChatTransport:
    def __init__(self, *, base_url, api_key, models, input_limit=16000, output_limit=2048,
                 transport=None):
        url = urlsplit(base_url)
        if (url.scheme, url.hostname, url.path.rstrip('/')) != (
            'https', 'dashscope.aliyuncs.com', '/compatible-mode/v1'
        ) or url.username or url.password or url.port or url.query or url.fragment:
            raise ValueError('Only the explicitly priced official Beijing endpoint is supported')
        if not api_key or not models or not 1 <= input_limit <= 32000 or not 1 <= output_limit <= 4096:
            raise ValueError('Explicit credentials, models and bounded limits required')
        self.url, self.key, self.models = base_url.rstrip('/'), api_key, frozenset(models)
        self.input_limit, self.output_limit = input_limit, output_limit
        self.transport = transport
        self.receipts = []

    async def __call__(self, model, capability, payload, repair=False):
        if capability != 'chat' or model not in self.models or payload.get('images'):
            raise ValueError('Unapproved capability or model')
        if len(json.dumps(payload, ensure_ascii=False).encode()) > self.input_limit:
            raise ValueError('Input exceeds conservative byte/token bound')
        maximum = payload.get('max_tokens')
        if type(maximum) is not int or not 1 <= maximum <= self.output_limit:
            raise ValueError('Output exceeds approved token bound')
        prompt = payload.get('prompt')
        if not isinstance(prompt, str) or not prompt:
            raise ValueError('Server-owned complete prompt required')
        if len(prompt.encode()) + 1024 > self.input_limit:
            raise ValueError('Prompt plus conservative protocol overhead exceeds input bound')
        body = dict(model=model, messages=[dict(role='user', content=prompt)],
                    max_tokens=maximum, stream=False, enable_thinking=False,
                    enable_search=False)
        if payload.get('response_format') == {'type': 'json_object'}:
            body['response_format'] = {'type': 'json_object'}
        began = time.monotonic()
        async with httpx.AsyncClient(transport=self.transport, timeout=30, trust_env=False,
                                    follow_redirects=False) as client:
            response = await client.post(self.url + '/chat/completions', json=body,
                                         headers={'Authorization': 'Bearer ' + self.key})
        # Never propagate response bodies/URLs/keys in error messages.
        if response.status_code != 200:
            raise RuntimeError('Provider rejected the request; receipt requires reconciliation')
        raw = response.json()
        usage = raw.get('usage') or {}
        incoming, outgoing = usage.get('prompt_tokens'), usage.get('completion_tokens')
        if (type(incoming) is not int or type(outgoing) is not int
                or not 0 <= incoming <= self.input_limit or not 0 <= outgoing <= maximum):
            raise RuntimeError('Missing or out-of-bound provider usage receipt')
        actual_model = raw.get('model')
        if not isinstance(actual_model, str) or not actual_model.startswith(model):
            raise RuntimeError('Unexpected provider model; retain reservation')
        content = raw['choices'][0]['message']['content']
        self.receipts.append(dict(model=actual_model, input_tokens=incoming,
                                  output_tokens=outgoing, latency_ms=int((time.monotonic()-began)*1000)))
        # JSON failure remains a billed validation failure, never a free retry.
        text = content.strip() if isinstance(content, str) else content
        if isinstance(text, str):
            fence = re.fullmatch(r"```(?:json)?\s*\n(.*?)\n```", text, re.DOTALL | re.IGNORECASE)
            if fence:
                text = fence[1]
        try:
            data = json.loads(text)
        except (ValueError, TypeError):
            data = content
        return dict(data=data, input_tokens=incoming, output_tokens=outgoing)
