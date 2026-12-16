"""Dedicated graph stream entry point, requiring a trusted task-actor context resolver."""

from redis.exceptions import ResponseError

from app.workers.graph import STREAM, execute

GROUP = "graph_sync"


async def consume_once(redis, resolve_actor_context, consumer, *, pending_idle_ms=300000):
    try:
        await redis.xgroup_create(STREAM, GROUP, id="0", mkstream=True)
    except ResponseError as exc:
        if "BUSYGROUP" not in str(exc):
            raise
    # Pending redelivery never steals a running writer: execute rejects that state.
    claimed = await redis.xautoclaim(
        STREAM, GROUP, consumer, min_idle_time=pending_idle_ms, start_id="0-0", count=1
    )
    messages = claimed[1] if len(claimed) > 1 else []
    if not messages:
        groups = await redis.xreadgroup(GROUP, consumer, {STREAM: ">"}, count=1, block=1000)
        messages = groups[0][1] if groups else []
    for event_id, payload in messages:
        raw = payload.get("task_id", payload.get(b"task_id"))
        task_id = int(raw)
        # Resolver must load task actor+epoch from storage, never consumer credentials.
        async with resolve_actor_context(task_id) as ctx:
            await execute(ctx, task_id, holder=consumer)
        await redis.xack(STREAM, GROUP, event_id)
    return len(messages)
