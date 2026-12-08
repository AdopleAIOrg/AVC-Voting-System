"""In-process booth event delivery used by the WebSocket notification layer.

PostgreSQL remains authoritative. Events are only hints that cause a booth to
reload its state through the existing authenticated HTTP endpoint.
"""

import asyncio
import logging
from collections import defaultdict

from fastapi import WebSocket


logger = logging.getLogger(__name__)
_connections: dict[int, set[WebSocket]] = defaultdict(set)
_connections_lock = asyncio.Lock()


async def register(system_id: int, websocket: WebSocket) -> None:
    async with _connections_lock:
        previous = list(_connections.get(system_id, ()))
        _connections[system_id] = {websocket}
    for old_socket in previous:
        try:
            await old_socket.close(code=4001, reason="Replaced by a newer terminal connection")
        except Exception:
            pass


async def unregister(system_id: int, websocket: WebSocket) -> None:
    async with _connections_lock:
        connections = _connections.get(system_id)
        if not connections:
            return
        connections.discard(websocket)
        if not connections:
            _connections.pop(system_id, None)


async def publish(system_id: int, message: dict[str, object]) -> None:
    async with _connections_lock:
        targets = list(_connections.get(system_id, ()))

    stale: list[WebSocket] = []
    for websocket in targets:
        try:
            await websocket.send_json(message)
        except Exception:
            logger.info("Removing disconnected booth WebSocket for system %s", system_id)
            stale.append(websocket)

    for websocket in stale:
        await unregister(system_id, websocket)
