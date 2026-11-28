"""Redis connection factory kept separate from SQLAlchemy infrastructure.

The public route imports this module only; it has no SQLAlchemy dependency and
cannot accidentally obtain or query a PostgreSQL session.
"""

from __future__ import annotations

import os

import redis
from redis import Redis

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
_redis_client: Redis | None = None


def get_redis_client() -> Redis:
    global _redis_client
    if _redis_client is None:
        _redis_client = redis.Redis.from_url(
            REDIS_URL,
            decode_responses=True,
            socket_connect_timeout=3,
            socket_timeout=3,
            health_check_interval=30,
        )
    return _redis_client
