from datetime import datetime, timezone
import json

import pytest
from pydantic import ValidationError

from backend.app.api.public_routes import PublicTelemetryPing, ingest_anonymous_telemetry


class MemoryRedis:
    def __init__(self) -> None:
        self.values: dict[str, list[str] | int] = {}
        self.expiry: dict[str, int] = {}

    def incr(self, key: str) -> int:
        value = int(self.values.get(key, 0)) + 1
        self.values[key] = value
        return value

    def expire(self, key: str, seconds: int) -> bool:
        self.expiry[key] = seconds
        return True

    def lpush(self, key: str, value: str) -> int:
        current = self.values.setdefault(key, [])
        assert isinstance(current, list)
        current.insert(0, value)
        return len(current)

    def ltrim(self, key: str, start: int, end: int) -> bool:
        current = self.values.get(key, [])
        assert isinstance(current, list)
        self.values[key] = current[start : end + 1]
        return True

    def lrange(self, key: str, start: int, end: int) -> list[str]:
        current = self.values.get(key, [])
        assert isinstance(current, list)
        return current[start : end + 1]

    def delete(self, key: str) -> int:
        self.values.pop(key, None)
        return 1


def test_public_telemetry_is_bounded_and_contains_no_identifiers() -> None:
    cache = MemoryRedis()
    ping = PublicTelemetryPing(
        train_no="TEST12951",
        lat=23.25,
        lng=77.40,
        speed_kmph=46.2,
        timestamp=datetime.now(timezone.utc),
    )

    result = ingest_anonymous_telemetry(ping, cache)  # type: ignore[arg-type]

    assert result == {"accepted": True, "retention_seconds": 180}
    buffered = cache.lrange("telemetry:train:TEST12951:pings", 0, 99)
    assert len(buffered) == 1
    assert set(json.loads(buffered[0])) == {
        "train_no", "lat", "lng", "speed_kmph", "timestamp"
    }
    assert cache.expiry["telemetry:train:TEST12951:pings"] == 180


def test_public_telemetry_rejects_user_or_device_identifiers() -> None:
    with pytest.raises(ValidationError):
        PublicTelemetryPing.model_validate({
            "train_no": "TEST12951",
            "lat": 23.25,
            "lng": 77.40,
            "speed_kmph": 46.2,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "device_id": "must-not-be-accepted",
        })


def test_public_telemetry_rejects_naive_timestamp() -> None:
    with pytest.raises(ValidationError):
        PublicTelemetryPing.model_validate({
            "train_no": "TEST12951",
            "lat": 23.25,
            "lng": 77.40,
            "speed_kmph": 46.2,
            "timestamp": datetime.now().replace(tzinfo=None).isoformat(),
        })


def test_public_telemetry_buffer_is_bounded_and_rate_limited() -> None:
    from fastapi import HTTPException

    cache = MemoryRedis()
    ping = PublicTelemetryPing(
        train_no="TEST12951",
        lat=23.25,
        lng=77.40,
        speed_kmph=46.2,
        timestamp=datetime.now(timezone.utc),
    )

    for _ in range(250):
        ingest_anonymous_telemetry(ping, cache)  # type: ignore[arg-type]

    assert len(cache.lrange("telemetry:train:TEST12951:pings", 0, 999)) == 100
    with pytest.raises(HTTPException) as error:
        ingest_anonymous_telemetry(ping, cache)  # type: ignore[arg-type]
    assert error.value.status_code == 429
