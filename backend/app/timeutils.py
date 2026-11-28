"""UTC normalization helpers for timezone-aware API/DB boundaries."""

from datetime import datetime, timezone


def as_utc(value: datetime) -> datetime:
    """Treat legacy naive DB values as UTC and normalize aware values to UTC."""
    if value.utcoffset() is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)
