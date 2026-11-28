"""FastAPI entry point for the Integrated Dynamic Dwell prototype."""

from __future__ import annotations

from contextlib import asynccontextmanager
import os

from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from backend.app.api.crm_routes import router as crm_router
from backend.app.api.ops_routes import router as ops_router
from backend.app.api.public_routes import router as public_router
from backend.app.auth import validate_security_config, websocket_token_valid
from backend.app.database import create_schema
from backend.app.redis_client import get_redis_client
from backend.app.websocket_manager import websocket_manager


@asynccontextmanager
async def lifespan(_: FastAPI):
    validate_security_config()
    create_schema()
    if os.getenv("SEED_DEMO_DATA", "false").lower() == "true":
        from backend.seed_demo import seed_demo_data
        seed_demo_data()
    # Redis is a required service for the public API's cache-only contract.
    try:
        get_redis_client().ping()
    except Exception as exc:
        print(f"Warning: Redis unavailable on startup ({exc}); continuing without Redis.")
    
    yield


app = FastAPI(
    title="Integrated Dynamic Dwell Time and Passenger Alert System",
    version="2.0.0",
    description=(
        "Phase 2 prototype: PostgreSQL persistence, Redis public snapshots, "
        "telemetry fusion, internal operations and Section Controller APIs. "
        "This service provides decision support only; it does not control train movement."
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in os.getenv("CORS_ALLOW_ORIGINS", "http://localhost:5173").split(",") if origin.strip()],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=["Content-Type", "X-Ops-API-Key", "X-CRM-API-Key", "X-Station-Master-Key", "X-Guard-Key"],
)

app.include_router(public_router)
app.include_router(ops_router)
app.include_router(crm_router)


@app.get("/healthz", tags=["health"])
def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.websocket("/ws/ops/{station_code}")
async def station_ops_websocket(websocket: WebSocket, station_code: str, token: str | None = Query(default=None)) -> None:
    if not websocket_token_valid(token, cab=False):
        await websocket.close(code=1008, reason="Unauthorized")
        return
    channel = f"ops:{station_code}"
    await websocket_manager.connect(channel, websocket)
    try:
        while True:
            message = await websocket.receive_text()
            if message.strip().lower() == "ping":
                await websocket.send_json({"event": "pong"})
    except WebSocketDisconnect:
        websocket_manager.disconnect(channel, websocket)


@app.websocket("/ws/cab/{train_no}")
async def cab_websocket(websocket: WebSocket, train_no: str, token: str | None = Query(default=None)) -> None:
    if not websocket_token_valid(token, cab=True):
        await websocket.close(code=1008, reason="Unauthorized")
        return
    channel = f"cab:{train_no}"
    await websocket_manager.connect(channel, websocket)
    try:
        while True:
            message = await websocket.receive_text()
            if message.strip().lower() == "ping":
                await websocket.send_json({"event": "pong"})
    except WebSocketDisconnect:
        websocket_manager.disconnect(channel, websocket)


@app.get("/")
def home():
    return {"status": "running"}
