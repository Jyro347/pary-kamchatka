import asyncio
from dataclasses import dataclass
from typing import Any
from fastapi import WebSocket

from backend.core.logging_config import logger


@dataclass
class ClientConnection:
    websocket: WebSocket
    user_id: str
    group_id: str
    role: str


class ConnectionManager:
    """Manages active WebSocket connections for broadcast and targeted delivery.

    Note: In-memory connection registry assumes a single Uvicorn worker process.
    For multi-worker/horizontal scaling, an external Pub/Sub broker (e.g. Redis)
    is required to fan out events across worker processes.
    """

    def __init__(self) -> None:
        self._connections: dict[WebSocket, ClientConnection] = {}
        self._by_user: dict[str, set[WebSocket]] = {}
        self._by_group: dict[str, set[WebSocket]] = {}
        self._lock = asyncio.Lock()

    async def connect(
        self, websocket: WebSocket, user_id: str, group_id: str, role: str,
        subprotocol: str | None = None,
    ) -> ClientConnection:
        await websocket.accept(subprotocol=subprotocol)
        client = ClientConnection(
            websocket=websocket, user_id=user_id, group_id=group_id, role=role
        )
        async with self._lock:
            self._connections[websocket] = client
            self._by_user.setdefault(user_id, set()).add(websocket)
            self._by_group.setdefault(group_id, set()).add(websocket)
        logger.info(
            "ws_connected user=%s group=%s role=%s total=%d",
            user_id,
            group_id,
            role,
            len(self._connections),
        )
        return client

    async def disconnect(self, websocket: WebSocket) -> None:
        async with self._lock:
            client = self._connections.pop(websocket, None)
            if not client:
                return
            user_sockets = self._by_user.get(client.user_id)
            if user_sockets:
                user_sockets.discard(websocket)
                if not user_sockets:
                    self._by_user.pop(client.user_id, None)
            group_sockets = self._by_group.get(client.group_id)
            if group_sockets:
                group_sockets.discard(websocket)
                if not group_sockets:
                    self._by_group.pop(client.group_id, None)
        logger.info(
            "ws_disconnected user=%s group=%s total=%d",
            client.user_id,
            client.group_id,
            len(self._connections),
        )

    async def update_user_group(self, user_id: str, new_group_id: str) -> None:
        async with self._lock:
            sockets = list(self._by_user.get(user_id, ()))
            for ws in sockets:
                client = self._connections.get(ws)
                if not client or client.group_id == new_group_id:
                    continue
                old_set = self._by_group.get(client.group_id)
                if old_set:
                    old_set.discard(ws)
                    if not old_set:
                        self._by_group.pop(client.group_id, None)
                client.group_id = new_group_id
                self._by_group.setdefault(new_group_id, set()).add(ws)

    async def _send_batch(
        self, sockets: list[WebSocket], payload: dict[str, Any]
    ) -> int:
        if not sockets:
            return 0
        delivered = 0
        dead: list[WebSocket] = []
        for ws in sockets:
            try:
                await ws.send_json(payload)
                delivered += 1
            except Exception:
                dead.append(ws)
        for ws in dead:
            await self.disconnect(ws)
        return delivered

    async def broadcast(self, payload: dict[str, Any]) -> int:
        async with self._lock:
            targets = list(self._connections.keys())
        return await self._send_batch(targets, payload)

    async def send_to_user(self, user_id: str, payload: dict[str, Any]) -> int:
        async with self._lock:
            targets = list(self._by_user.get(user_id, ()))
        return await self._send_batch(targets, payload)

    async def send_to_group(self, group_id: str, payload: dict[str, Any]) -> int:
        async with self._lock:
            targets = list(self._by_group.get(group_id, ()))
        return await self._send_batch(targets, payload)

    def stats(self) -> dict[str, int]:
        return {
            "active_connections": len(self._connections),
            "active_users": len(self._by_user),
            "active_groups": len(self._by_group),
        }


manager = ConnectionManager()
