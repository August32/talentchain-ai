import asyncio
import socket

import httpx
import uvicorn
from sqlalchemy import select

from app.ai.llm_gateway import LLMGateway
from app.core.security import create_access_token
from app.models.pgsql_models import ChatMessage


async def test_real_http_disconnect_closes_provider_and_saves_partial(world, monkeypatch):
    closed = asyncio.Event()

    async def provider(self, *args, **kwargs):
        try:
            yield "已生成文本"
            await asyncio.Event().wait()
        finally:
            closed.set()

    monkeypatch.setattr(LLMGateway, "stream", provider)
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen()
    port = listener.getsockname()[1]
    server = uvicorn.Server(
        uvicorn.Config(world.app, host="127.0.0.1", port=port, lifespan="off", log_level="error")
    )
    task = asyncio.create_task(server.serve(sockets=[listener]))
    try:
        for _ in range(100):
            if server.started:
                break
            await asyncio.sleep(0.01)
        token, _ = create_access_token(
            auth_epoch=1,
            user_id=2, username="hr2", display_name="hr", role_code="hr", data_scope="all"
        )
        async with httpx.AsyncClient() as client:
            async with client.stream(
                "POST",
                f"http://127.0.0.1:{port}/api/v1/ask-data/stream",
                headers={"Authorization": "Bearer " + token},
                json={"question": "统计部门人才数量"},
            ) as response:
                lines = []
                async for line in response.aiter_lines():
                    lines.append(line)
                    if "已生成文本" in line:
                        break
                assert any("已生成文本" in line for line in lines), lines
        await asyncio.wait_for(closed.wait(), 2)
        for _ in range(100):
            async with world.pg() as db:
                message = await db.scalar(select(ChatMessage).where(ChatMessage.sender_role == "assistant"))
                content = message.content
            if content.endswith("[用户已中止生成]"):
                break
            await asyncio.sleep(0.01)
        assert content == "已生成文本[用户已中止生成]"
        assert message.generation_status == "interrupted"
    finally:
        server.should_exit = True
        await asyncio.wait_for(task, 5)


async def test_talent_disconnect_cancels_unverified_structured_answer(world, monkeypatch):
    entered, closed = asyncio.Event(), asyncio.Event()

    async def provider(self, *args, **kwargs):
        try:
            entered.set()
            await asyncio.Event().wait()
        finally:
            closed.set()

    monkeypatch.setattr(LLMGateway, "structured", provider)
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen()
    port = listener.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(world.app, lifespan="off", log_level="error"))
    task = asyncio.create_task(server.serve(sockets=[listener]))
    try:
        for _ in range(100):
            if server.started:
                break
            await asyncio.sleep(0.01)
        token, _ = create_access_token(
            auth_epoch=1, user_id=2, username="hr2", display_name="hr", role_code="hr", data_scope="all",
        )
        async with httpx.AsyncClient() as client:
            async with client.stream(
                "POST", f"http://127.0.0.1:{port}/api/v1/talents/rag/stream",
                headers={"Authorization": "Bearer " + token},
                json={"talent_ids": [1], "question": "概括档案"},
            ) as response:
                async for line in response.aiter_lines():
                    assert "event: delta" not in line
                    if "event: step_status" in line:
                        await asyncio.wait_for(entered.wait(), 2)
                        break
        await asyncio.wait_for(closed.wait(), 2)
        for _ in range(100):
            async with world.pg() as db:
                message = await db.scalar(select(ChatMessage).where(ChatMessage.sender_role == "assistant"))
            if message.generation_status == "interrupted":
                break
            await asyncio.sleep(0.01)
        assert message.generation_status == "interrupted"
        assert message.content == "[用户已中止生成]" and message.talent_result is None
    finally:
        server.should_exit = True
        await asyncio.wait_for(task, 5)
