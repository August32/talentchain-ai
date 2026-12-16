"""Three deterministic, model-free Dify definitions for isolated Standard only."""

import hashlib
from pathlib import Path

CODES = ("talent_monthly", "department_training", "policy_impact")
TITLES = {
    "talent_monthly": "人才月报草稿",
    "department_training": "部门培养草稿",
    "policy_impact": "制度变更影响草稿",
}


def expected(payload):
    return {
        "schema_version": "m8:1",
        "code": payload["code"],
        "source_hash": payload["source_hash"],
        "status": "draft",
        "requires_hitl": True,
        "summary": TITLES[payload["code"]],
        "items": payload["items"],
    }


def definition(code):
    python = """import json

def main(payload: str) -> dict:
    data = json.loads(payload)
    if data['code'] != CODE:
        raise ValueError('workflow code mismatch')
    result = {'schema_version': 'm8:1', 'code': CODE, 'source_hash': data['source_hash'],
              'status': 'draft', 'requires_hitl': True, 'summary': TITLE, 'items': data['items']}
    return {'result': json.dumps(result, ensure_ascii=False, sort_keys=True)}
""".replace("CODE", repr(code)).replace("TITLE", repr(TITLES[code]))
    nodes = [
        {
            "id": "start",
            "type": "custom",
            "position": {"x": 0, "y": 0},
            "width": 244,
            "height": 90,
            "data": {
                "type": "start",
                "title": "授权最小输入",
                "variables": [
                    {
                        "variable": "payload",
                        "label": "payload",
                        "type": "paragraph",
                        "required": True,
                        "max_length": 200000,
                    }
                ],
            },
        },
        {
            "id": "draft",
            "type": "custom",
            "position": {"x": 300, "y": 0},
            "width": 244,
            "height": 90,
            "data": {
                "type": "code",
                "title": TITLES[code],
                "code_language": "python3",
                "code": python,
                "variables": [{"variable": "payload", "value_selector": ["start", "payload"]}],
                "outputs": {"result": {"type": "string", "children": None}},
            },
        },
        {
            "id": "end",
            "type": "custom",
            "position": {"x": 600, "y": 0},
            "width": 244,
            "height": 90,
            "data": {
                "type": "end",
                "title": "仅草稿",
                "outputs": [{"variable": "result", "value_selector": ["draft", "result"]}],
            },
        },
    ]
    edges = [
        {
            "id": a + "-" + b,
            "source": a,
            "target": b,
            "sourceHandle": "source",
            "targetHandle": "target",
            "type": "custom",
            "data": {"sourceType": at, "targetType": bt},
        }
        for a, b, at, bt in (("start", "draft", "start", "code"), ("draft", "end", "code", "end"))
    ]
    return {
        "version": "0.5.0",
        "kind": "app",
        "dependencies": [],
        "app": {
            "name": "TalentChain Standard M8 " + code,
            "mode": "workflow",
            "icon": "📄",
            "icon_background": "#FFFFFF",
            "description": "Local synthetic deterministic workflow; no providers",
            "use_icon_as_answer_icon": False,
        },
        "workflow": {
            "environment_variables": [],
            "conversation_variables": [],
            "features": {
                "file_upload": {"enabled": False},
                "opening_statement": "",
                "suggested_questions": [],
                "suggested_questions_after_answer": {"enabled": False},
                "speech_to_text": {"enabled": False},
                "text_to_speech": {"enabled": False},
                "retriever_resource": {"enabled": False},
                "sensitive_word_avoidance": {"enabled": False},
            },
            "graph": {"nodes": nodes, "edges": edges, "viewport": {"x": 0, "y": 0, "zoom": 1}},
        },
    }


def definition_hash(code):
    return hashlib.sha256(Path(__file__).with_name(code + ".yml").read_bytes()).hexdigest()
