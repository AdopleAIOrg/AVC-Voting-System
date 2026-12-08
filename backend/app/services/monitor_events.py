"""In-process monitor-board event delivery.

Events are notifications only. Monitor clients reload the authoritative board
through the authenticated HTTP endpoint after receiving an event.
"""

import asyncio
import logging

from fastapi import WebSocket


logger = logging.getLogger(__name__)
_connections: set[WebSocket] = set()
_connections_lock = asyncio.Lock()


async def register(websocket: WebSocket) -> None:
    async with _connections_lock:
        _connections.add(websocket)


async def unregister(websocket: WebSocket) -> None:
    async with _connections_lock:
        _connections.discard(websocket)


async def publish(message: dict[str, object]) -> None:
    async with _connections_lock:
        targets = list(_connections)

    stale: list[WebSocket] = []
    for websocket in targets:
        try:
            await websocket.send_json(message)
        except Exception:
            logger.info("Removing disconnected monitor WebSocket")
            stale.append(websocket)

    for websocket in stale:
        await unregister(websocket)
