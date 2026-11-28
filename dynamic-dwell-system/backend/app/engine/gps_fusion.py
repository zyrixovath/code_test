"""Robust fusion of official train telemetry and anonymous passenger GPS pings.

Passenger pings are advisory, untrusted observations. This module does not
persist raw pings, and the API must not use them as a train-control signal.
Official telemetry remains the fallback when crowd observations are absent,
stale, inaccurate, or inconsistent.
"""

from __future__ import annotations

import math
import statistics
from datetime import datetime, timedelta, timezone
from typing import Iterable

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_APP_PING_AGE_SEC = 180
MAX_APP_PING_ACCURACY_M = 150.0
MAX_POSITION_OUTLIER_KM = 2.0
MAX_REASONABLE_TRAIN_SPEED_KMPH = 250.0
MAX_OFFICIAL_AGE_FOR_POSITION_SEC = 900


class OfficialTrainFeed(BaseModel):
    model_config = ConfigDict(extra="forbid")

    train_no: str = Field(min_length=1)
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    timestamp: datetime
    speed_kmph: float | None = Field(default=None, ge=0, le=300)
    next_station_code: str = Field(min_length=1)
    predicted_arrival: datetime | None = None
    scheduled_arrival: datetime | None = None
    current_delay_sec: int = 0
    distance_to_next_station_km: float | None = Field(default=None, ge=0, le=1000)

    @field_validator("timestamp", "predicted_arrival", "scheduled_arrival")
    @classmethod
    def timestamps_must_be_timezone_aware(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.utcoffset() is None:
            raise ValueError("telemetry datetimes must include a timezone")
        return value


class PassengerAppPing(BaseModel):
    """Anonymous location/speed observation; no user or device identifier."""

    model_config = ConfigDict(extra="forbid")

    train_no: str | None = None
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    timestamp: datetime
    accuracy_m: float = Field(default=35.0, gt=0, le=5000)
    speed_kmph: float | None = Field(default=None, ge=0, le=300)

    @field_validator("timestamp")
    @classmethod
    def timestamp_must_be_timezone_aware(cls, value: datetime) -> datetime:
        if value.utcoffset() is None:
            raise ValueError("telemetry datetimes must include a timezone")
        return value


class FusedTelemetry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    train_no: str
    fused_lat: float
    fused_lng: float
    speed_kmph: float
    next_station_code: str
    predicted_arrival: datetime
    current_delay_sec: int
    last_updated: datetime
    telemetry_source: str
    accepted_ping_count: int
    rejected_ping_count: int


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    radius_km = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    a = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlng / 2) ** 2
    return radius_km * 2 * math.asin(math.sqrt(min(1.0, a)))


def _robust_speed_samples(
    official: OfficialTrainFeed,
    app_pings: list[PassengerAppPing],
    now: datetime,
) -> tuple[float, str]:
    samples: list[tuple[float, float]] = []  # (speed, weight)

    official_age = max(0.0, (now - official.timestamp).total_seconds())
    if official.speed_kmph is not None and official_age <= MAX_OFFICIAL_AGE_FOR_POSITION_SEC:
        # Official feed is more trusted, but its weight decays with age.
        samples.append((official.speed_kmph, 2.0 / (1.0 + official_age / 300.0)))

    ordered = sorted(app_pings, key=lambda ping: ping.timestamp)
    for ping in ordered:
        if ping.speed_kmph is not None:
            samples.append((ping.speed_kmph, min(3.0, 50.0 / max(ping.accuracy_m, 15.0))))

    for first, second in zip(ordered, ordered[1:]):
        elapsed = (second.timestamp - first.timestamp).total_seconds()
        if elapsed < 2:
            continue
        distance = _haversine_km(first.lat, first.lng, second.lat, second.lng)
        speed = distance / (elapsed / 3600.0)
        if 0 <= speed <= MAX_REASONABLE_TRAIN_SPEED_KMPH:
            accuracy = (first.accuracy_m + second.accuracy_m) / 2
            samples.append((speed, min(2.0, 40.0 / max(accuracy, 15.0))))

    if not samples:
        return 0.0, "OFFICIAL_FALLBACK"

    speeds = [speed for speed, _ in samples]
    median_speed = statistics.median(speeds)
    deviations = [abs(speed - median_speed) for speed in speeds]
    mad = statistics.median(deviations)
    # A minimum tolerance avoids rejecting small variations when MAD is zero.
    threshold = max(8.0, 3.0 * 1.4826 * mad)
    retained = [(speed, weight) for speed, weight in samples if abs(speed - median_speed) <= threshold]
    if not retained:
        return (official.speed_kmph or 0.0), "OFFICIAL_FALLBACK"

    total_weight = sum(weight for _, weight in retained)
    fused_speed = sum(speed * weight for speed, weight in retained) / total_weight
    source = "OFFICIAL_AND_APP" if official.speed_kmph is not None and len(retained) > 1 else "APP_GPS"
    if len(retained) == 1 and official.speed_kmph is not None:
        source = "OFFICIAL_FALLBACK"
    return round(fused_speed, 2), source


def fuse_train_telemetry(
    official_feed: OfficialTrainFeed | dict,
    onboard_app_pings: Iterable[PassengerAppPing | dict],
    *,
    now: datetime | None = None,
) -> FusedTelemetry:
    """Fuse trusted official telemetry with recent, quality-filtered app pings.

    Algorithm:
    * Reject app pings for another train, stale/future pings, and poor accuracy.
    * Use coordinate medians to identify position outliers, then an accuracy-
      weighted mean for the retained app cluster and a recent official point.
    * Filter speed samples using median absolute deviation, then use a weighted
      mean. Recent official speed has higher source weight than app reports.
    * Recompute ETA only when a remaining distance and positive fused speed are
      available. Otherwise retain the official ETA.
    * Derive delay from fused ETA versus scheduled arrival when available.

    A passenger app ping cannot establish a train's identity or location on its
    own. This is prototype telemetry fusion and requires validation against
    authoritative railway feeds before operational use.
    """

    official = (
        official_feed
        if isinstance(official_feed, OfficialTrainFeed)
        else OfficialTrainFeed.model_validate(official_feed)
    )
    reference_now = now or datetime.now(timezone.utc)
    if reference_now.utcoffset() is None:
        raise ValueError("now must be timezone-aware")

    parsed_pings: list[PassengerAppPing] = []
    rejected_count = 0
    for raw_ping in onboard_app_pings:
        ping = raw_ping if isinstance(raw_ping, PassengerAppPing) else PassengerAppPing.model_validate(raw_ping)
        age_sec = (reference_now - ping.timestamp).total_seconds()
        if (
            (ping.train_no is not None and ping.train_no != official.train_no)
            or age_sec < -30
            or age_sec > MAX_APP_PING_AGE_SEC
            or ping.accuracy_m > MAX_APP_PING_ACCURACY_M
        ):
            rejected_count += 1
            continue
        parsed_pings.append(ping)

    # Establish a robust center from current app observations, when available.
    if parsed_pings:
        median_lat = statistics.median(ping.lat for ping in parsed_pings)
        median_lng = statistics.median(ping.lng for ping in parsed_pings)
        position_pings = [
            ping for ping in parsed_pings
            if _haversine_km(median_lat, median_lng, ping.lat, ping.lng) <= MAX_POSITION_OUTLIER_KM
        ]
        rejected_count += len(parsed_pings) - len(position_pings)
        # A lone anonymous handset is not enough evidence to move the fused
        # train location away from the official source.
        if len(position_pings) < 2:
            rejected_count += len(position_pings)
            position_pings = []
    else:
        median_lat, median_lng = official.lat, official.lng
        position_pings = []

    coordinate_samples: list[tuple[float, float, float]] = []
    official_age = max(0.0, (reference_now - official.timestamp).total_seconds())
    if official_age <= MAX_OFFICIAL_AGE_FOR_POSITION_SEC:
        if not position_pings or _haversine_km(median_lat, median_lng, official.lat, official.lng) <= MAX_POSITION_OUTLIER_KM:
            coordinate_samples.append((official.lat, official.lng, 2.0 / (1.0 + official_age / 300.0)))

    for ping in position_pings:
        weight = min(4.0, max(0.1, (50.0 / max(ping.accuracy_m, 10.0)) ** 2))
        coordinate_samples.append((ping.lat, ping.lng, weight))

    if coordinate_samples:
        total_weight = sum(weight for _, _, weight in coordinate_samples)
        fused_lat = sum(lat * weight for lat, _, weight in coordinate_samples) / total_weight
        fused_lng = sum(lng * weight for _, lng, weight in coordinate_samples) / total_weight
    else:
        # A last-resort coordinate fallback is explicitly marked as official.
        fused_lat, fused_lng = official.lat, official.lng

    speed_kmph, speed_source = _robust_speed_samples(official, position_pings, reference_now)
    if official_age > MAX_OFFICIAL_AGE_FOR_POSITION_SEC and not position_pings:
        telemetry_source = "OFFICIAL_FALLBACK"
    elif position_pings:
        telemetry_source = "OFFICIAL_AND_APP" if official_age <= MAX_OFFICIAL_AGE_FOR_POSITION_SEC else "APP_GPS"
    else:
        telemetry_source = speed_source if speed_source == "OFFICIAL_FALLBACK" else "OFFICIAL_FALLBACK"

    predicted_arrival = official.predicted_arrival
    if official.distance_to_next_station_km is not None and speed_kmph > 1.0:
        minutes = official.distance_to_next_station_km / speed_kmph * 60.0
        predicted_arrival = reference_now + timedelta(minutes=minutes)
    if predicted_arrival is None:
        raise ValueError(
            "official_feed must provide predicted_arrival or a remaining distance "
            "that can be combined with a positive fused speed"
        )

    if official.scheduled_arrival is not None:
        current_delay_sec = int(round((predicted_arrival - official.scheduled_arrival).total_seconds()))
    else:
        current_delay_sec = official.current_delay_sec

    return FusedTelemetry(
        train_no=official.train_no,
        fused_lat=round(fused_lat, 7),
        fused_lng=round(fused_lng, 7),
        speed_kmph=speed_kmph,
        next_station_code=official.next_station_code,
        predicted_arrival=predicted_arrival,
        current_delay_sec=current_delay_sec,
        last_updated=reference_now,
        telemetry_source=telemetry_source,
        accepted_ping_count=len(position_pings),
        rejected_ping_count=rejected_count,
    )
