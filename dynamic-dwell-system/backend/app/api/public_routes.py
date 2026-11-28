"""Public passenger status and anonymous telemetry APIs.

Public status reads only a sanitized Redis snapshot. Anonymous location pings
are short-lived advisory observations; they contain no user/device identifiers
and must never be used as a train-control signal.
"""

from __future__ import annotations

import json
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from redis import Redis
from redis.exceptions import RedisError

from backend.app.redis_client import get_redis_client

router = APIRouter(prefix="/api/public", tags=["public"])

TELEMETRY_RETENTION_SECONDS = 180
TELEMETRY_RATE_WINDOW_SECONDS = 60
TELEMETRY_MAX_PINGS_PER_WINDOW = 250
TELEMETRY_MAX_BUFFERED_PINGS = 100


class PublicTrainStatus(BaseModel):
    model_config = ConfigDict(extra="forbid")

    public_doors_closing_at: str
    crowd_level: str
    coach_composition: list[str]
    platform_no: int
    predicted_arrival: str


class PublicTelemetryPing(BaseModel):
    """Anonymous location/speed observation with a strict allow-list."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    train_no: str = Field(min_length=1, max_length=16, pattern=r"^[A-Za-z0-9_-]+$")
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    speed_kmph: float = Field(ge=0, le=300)
    timestamp: datetime

    @field_validator("timestamp")
    @classmethod
    def timestamp_must_be_timezone_aware(cls, value: datetime) -> datetime:
        if value.utcoffset() is None:
            raise ValueError("timestamp must include a timezone")
        return value


def ingest_anonymous_telemetry(ping: PublicTelemetryPing, cache: Redis) -> dict[str, bool | int]:
    """Buffer a bounded, short-lived ping and apply a per-train rate limit."""

    base_key = f"telemetry:train:{ping.train_no}"
    rate_key = f"{base_key}:rate"
    ping_key = f"{base_key}:pings"

    count = cache.incr(rate_key)
    if count == 1:
        cache.expire(rate_key, TELEMETRY_RATE_WINDOW_SECONDS)
    if count > TELEMETRY_MAX_PINGS_PER_WINDOW:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Telemetry rate limit exceeded for this train",
        )

    # Persist only the five explicitly permitted values. Pydantic's
    # extra='forbid' prevents identity/device fields from entering this model.
    payload = ping.model_dump(mode="json")
    cache.lpush(ping_key, json.dumps(payload, separators=(",", ":")))
    cache.ltrim(ping_key, 0, TELEMETRY_MAX_BUFFERED_PINGS - 1)
    cache.expire(ping_key, TELEMETRY_RETENTION_SECONDS)
    return {"accepted": True, "retention_seconds": TELEMETRY_RETENTION_SECONDS}


@router.post("/telemetry/ping", status_code=status.HTTP_202_ACCEPTED)
def receive_anonymous_telemetry(
    ping: PublicTelemetryPing,
    cache: Redis = Depends(get_redis_client),
) -> dict[str, bool | int]:
    """Accept an opt-in anonymous ping for short-lived telemetry fusion."""

    try:
        return ingest_anonymous_telemetry(ping, cache)
    except HTTPException:
        raise
    except RedisError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Telemetry buffer is temporarily unavailable",
        ) from exc


@router.get("/train/{train_no}", response_model=PublicTrainStatus)
def get_public_train_status(
    train_no: str,
    cache: Redis = Depends(get_redis_client),
) -> PublicTrainStatus:
    """Return only the Redis snapshot; never fall back to PostgreSQL."""

    key = f"public:train:{train_no}:status"
    try:
        raw_snapshot = cache.get(key)
    except RedisError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Public status cache is temporarily unavailable",
        ) from exc

    if raw_snapshot is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No cached public status is available for this train",
        )

    try:
        payload = json.loads(raw_snapshot)
        return PublicTrainStatus.model_validate(payload)
    except (json.JSONDecodeError, ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Cached public status is invalid",
        ) from exc
