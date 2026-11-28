"""In-process WebSocket fan-out for one API process.

For multi-replica deployments, replace this process-local manager with Redis
Pub/Sub or a durable message broker so every API replica receives broadcasts.
"""

from __future__ import annotations

from collections import defaultdict

from fastapi import WebSocket
from starlette.websockets import WebSocketState


class WebSocketManager:
    def __init__(self) -> None:
        self._connections: dict[str, set[WebSocket]] = defaultdict(set)

    async def connect(self, channel: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self._connections[channel].add(websocket)

    def disconnect(self, channel: str, websocket: WebSocket) -> None:
        self._connections[channel].discard(websocket)
        if not self._connections[channel]:
            self._connections.pop(channel, None)

    async def broadcast(self, channel: str, message: dict) -> None:
        stale: list[WebSocket] = []
        for websocket in tuple(self._connections.get(channel, set())):
            try:
                if websocket.client_state == WebSocketState.CONNECTED:
                    await websocket.send_json(message)
                else:
                    stale.append(websocket)
            except Exception:
                stale.append(websocket)
        for websocket in stale:
            self.disconnect(channel, websocket)

    async def broadcast_ops_and_cab(self, station_code: str, train_no: str, message: dict) -> None:
        await self.broadcast(f"ops:{station_code}", message)
        await self.broadcast(f"cab:{train_no}", message)


websocket_manager = WebSocketManager()
