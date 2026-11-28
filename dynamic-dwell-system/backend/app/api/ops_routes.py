"""Internal railway operations endpoints and dwell decision fan-out."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone

from anyio import from_thread

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from redis import Redis
from redis.exceptions import RedisError
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.auth import (
    GUARD_API_KEY,
    STATION_MASTER_API_KEY,
    require_guard_key,
    require_ops_api_key,
    require_station_master_key,
)
from backend.app.database import get_db
from backend.app.redis_client import get_redis_client
from backend.app.engine.bottleneck import CoachLoad
from backend.app.engine.calculator import DwellEngineInput, calculate_dynamic_dwell
from backend.app.engine.gps_fusion import (
    OfficialTrainFeed,
    PassengerAppPing,
    fuse_train_telemetry,
)
from backend.app.models.db_models import (
    DepartureConfirmation,
    DwellDecision,
    DwellDecisionStatus,
    LiveTrainState,
    Schedule,
    Station,
    Train,
)
from backend.app.websocket_manager import websocket_manager
from backend.app.timeutils import as_utc

router = APIRouter(prefix="/api/ops", tags=["operations"], dependencies=[Depends(require_ops_api_key)])


class TriggerCalculationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    official_feed: OfficialTrainFeed
    onboard_app_pings: list[PassengerAppPing] = Field(default_factory=list)
    coach_loads: list[CoachLoad] = Field(min_length=1)


class DepartureConfirmRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision_id: int = Field(gt=0)
    station_master_staff_id: str = Field(min_length=1, max_length=64)
    guard_staff_id: str = Field(min_length=1, max_length=64)
    actual_departure: datetime

    @field_validator("actual_departure")
    @classmethod
    def departure_must_be_timezone_aware(cls, value: datetime) -> datetime:
        if value.utcoffset() is None:
            raise ValueError("actual_departure must include a timezone")
        return value


def _write_public_snapshot(cache: Redis, train_no: str, snapshot: dict) -> None:
    """Write exactly the five permitted passenger-facing fields."""
    allowed_keys = {
        "public_doors_closing_at",
        "crowd_level",
        "coach_composition",
        "platform_no",
        "predicted_arrival",
    }
    if set(snapshot) != allowed_keys:
        raise ValueError("public snapshot must contain exactly the five allow-listed fields")
    cache.set(
        f"public:train:{train_no}:status",
        json.dumps(snapshot, separators=(",", ":")),
        ex=int(os.getenv("PUBLIC_CACHE_TTL_SEC", "1800")),
    )


def _load_buffered_passenger_pings(cache: Redis, train_no: str) -> list[PassengerAppPing]:
    """Read recent anonymous pings collected by the public mobile endpoint.

    Invalid buffered records are discarded independently. Passenger reports
    remain advisory inputs and are filtered again by the fusion algorithm.
    """

    try:
        raw_pings = cache.lrange(f"telemetry:train:{train_no}:pings", 0, 99)
    except RedisError as exc:
        raise HTTPException(status_code=503, detail="Passenger telemetry buffer is unavailable") from exc

    parsed: list[PassengerAppPing] = []
    for raw in raw_pings:
        try:
            value = json.loads(raw)
            parsed.append(PassengerAppPing.model_validate(value))
        except (json.JSONDecodeError, TypeError, ValueError):
            # One malformed anonymous report must not block an official feed.
            continue
    return parsed


def _load_schedule(db: Session, train_no: str, station_code: str) -> Schedule | None:
    now = datetime.now(timezone.utc)
    upcoming = db.scalar(
        select(Schedule)
        .where(
            Schedule.train_no == train_no,
            Schedule.station_code == station_code,
            Schedule.scheduled_arrival >= now,
        )
        .order_by(Schedule.scheduled_arrival.asc())
        .limit(1)
    )
    if upcoming is not None:
        return upcoming
    return db.scalar(
        select(Schedule)
        .where(Schedule.train_no == train_no, Schedule.station_code == station_code)
        .order_by(Schedule.scheduled_arrival.desc())
        .limit(1)
    )


@router.post("/trigger-calculation/{train_no}/{station_code}")
def trigger_dwell_calculation(
    train_no: str,
    station_code: str,
    request: TriggerCalculationRequest,
    db: Session = Depends(get_db),
    cache: Redis = Depends(get_redis_client),
) -> dict:
    """Fuse telemetry, calculate dwell, persist, cache public view, broadcast."""
    if request.official_feed.train_no != train_no:
        raise HTTPException(status_code=422, detail="official_feed train_no does not match URL")

    train = db.get(Train, train_no)
    station = db.get(Station, station_code)
    schedule = _load_schedule(db, train_no, station_code)
    if train is None or station is None or schedule is None:
        raise HTTPException(status_code=404, detail="Train, station, or matching schedule was not found")

    # Use the database timetable as the delay reference, not a client-supplied
    # schedule timestamp from the telemetry request.
    official_feed = request.official_feed.model_copy(
        update={"scheduled_arrival": as_utc(schedule.scheduled_arrival)}
    )
    # Merge explicitly supplied observations with the short-lived buffer filled
    # by mobile-public-app POST /api/public/telemetry/ping. De-duplicate by
    # timestamp and coordinates so a caller cannot double-count the same ping.
    buffered_pings = _load_buffered_passenger_pings(cache, train_no)
    combined_pings: list[PassengerAppPing] = []
    seen_pings: set[tuple[str | None, str, float, float]] = set()
    for ping in [*buffered_pings, *request.onboard_app_pings]:
        parsed_ping = ping if isinstance(ping, PassengerAppPing) else PassengerAppPing.model_validate(ping)
        key = (
            parsed_ping.train_no,
            parsed_ping.timestamp.isoformat(),
            round(parsed_ping.lat, 6),
            round(parsed_ping.lng, 6),
        )
        if key not in seen_pings:
            combined_pings.append(parsed_ping)
            seen_pings.add(key)

    fused = fuse_train_telemetry(
        official_feed,
        combined_pings,
    )
    if fused.next_station_code != station_code:
        raise HTTPException(
            status_code=422,
            detail="official feed next_station_code must match the station being calculated",
        )

    engine_input = DwellEngineInput(
        train_no=train_no,
        station_code=station_code,
        scheduled_arrival=as_utc(schedule.scheduled_arrival),
        scheduled_departure=as_utc(schedule.scheduled_departure),
        static_dwell_sec=schedule.static_dwell_sec,
        predicted_arrival=fused.predicted_arrival,
        current_delay_sec=fused.current_delay_sec,
        station_min_safety_floor_sec=station.min_safety_dwell_sec,
        unreserved_crowd_multiplier=station.unreserved_multiplier,
        max_auto_extension_sec=int(os.getenv("MAX_AUTO_EXTENSION_SEC", "120")),
        coach_loads=request.coach_loads,
    )
    try:
        result = calculate_dynamic_dwell(engine_input)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=f"Dwell calculation rejected input: {exc}") from exc

    operational = result.operational_payload.model_dump(mode="json")
    public_payload = result.public_app_payload
    decision_status = (
        DwellDecisionStatus.PENDING_CONTROLLER
        if result.operational_payload.requires_controller_approval
        else DwellDecisionStatus.AUTO_APPROVED
    )

    live_state = db.get(LiveTrainState, train_no)
    if live_state is None:
        live_state = LiveTrainState(
            train_no=train_no,
            current_delay_sec=fused.current_delay_sec,
            fused_lat=fused.fused_lat,
            fused_lng=fused.fused_lng,
            speed_kmph=fused.speed_kmph,
            next_station_code=fused.next_station_code,
            predicted_arrival=fused.predicted_arrival,
            last_updated=fused.last_updated,
        )
        db.add(live_state)
    else:
        live_state.current_delay_sec = fused.current_delay_sec
        live_state.fused_lat = fused.fused_lat
        live_state.fused_lng = fused.fused_lng
        live_state.speed_kmph = fused.speed_kmph
        live_state.next_station_code = fused.next_station_code
        live_state.predicted_arrival = fused.predicted_arrival
        live_state.last_updated = fused.last_updated

    decision = DwellDecision(
        train_no=train_no,
        station_code=station_code,
        schedule_id=schedule.id,
        arrival_reference=fused.predicted_arrival,
        bottleneck_coach=result.operational_payload.bottleneck_coach,
        recommended_dwell_sec=result.operational_payload.recommended_dwell_sec,
        actual_target_departure=result.operational_payload.actual_target_departure,
        status=decision_status,
        requested_extra_sec=result.operational_payload.requested_extra_sec,
    )
    db.add(decision)
    try:
        db.commit()
        db.refresh(decision)
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail="Could not persist dwell decision") from exc

    offline_cached_at = datetime.now(timezone.utc).isoformat()
    # Enrich the operational payload to match the Station Master and Loco Pilot
    # WebSocket display contracts. These fields are operational context, not
    # part of the public Redis snapshot.
    operational.update({
        "offline_cached_at": offline_cached_at,
        "scheduled_arrival": as_utc(schedule.scheduled_arrival).isoformat(),
        "scheduled_departure": as_utc(schedule.scheduled_departure).isoformat(),
        "static_dwell_sec": schedule.static_dwell_sec,
        "current_delay_sec": fused.current_delay_sec,
        "coach_loads": [load.model_dump(mode="json") for load in request.coach_loads],
        "station_name": station.name,
        "platform_no": schedule.platform_no,
        "predicted_arrival": fused.predicted_arrival.isoformat(),
    })
    public_snapshot = {
        "public_doors_closing_at": public_payload.public_doors_closing_at.isoformat(),
        "crowd_level": public_payload.crowd_status.value,
        "coach_composition": train.coach_composition,
        "platform_no": schedule.platform_no,
        "predicted_arrival": fused.predicted_arrival.isoformat(),
    }
    try:
        _write_public_snapshot(cache, train_no, public_snapshot)
    except (RedisError, ValueError) as exc:
        # The decision is committed; report cache failure so staff know the
        # passenger snapshot may be stale. Never fall back to a DB public read.
        raise HTTPException(
            status_code=503,
            detail=f"Decision {decision.id} was saved but public Redis cache update failed",
        ) from exc

    event = {
        "event": "dwell_decision_updated",
        "decision_id": decision.id,
        "train_no": train_no,
        "station_code": station_code,
        "status": decision.status.value,
        "operational_payload": operational,
        "public_app_payload": public_payload.model_dump(mode="json"),
        "coach_composition": train.coach_composition,
        "platform_no": schedule.platform_no,
        "station_name": station.name,
        "predicted_arrival": fused.predicted_arrival.isoformat(),
    }
    from_thread.run(websocket_manager.broadcast_ops_and_cab, station_code, train_no, event)

    return {
        "decision_id": decision.id,
        "status": decision.status.value,
        "operational_payload": operational,
        "public_app_payload": public_payload.model_dump(mode="json"),
        "telemetry": {
            "speed_kmph": fused.speed_kmph,
            "current_delay_sec": fused.current_delay_sec,
            "telemetry_source": fused.telemetry_source,
            "accepted_ping_count": fused.accepted_ping_count,
            "rejected_ping_count": fused.rejected_ping_count,
        },
    }


@router.post("/depart-confirm/{train_no}/{station_code}", dependencies=[Depends(require_station_master_key), Depends(require_guard_key)])
def confirm_departure(
    train_no: str,
    station_code: str,
    request: DepartureConfirmRequest,
    db: Session = Depends(get_db),
) -> dict:
    """Record two-person confirmation; this endpoint does not control signals."""
    if STATION_MASTER_API_KEY == GUARD_API_KEY:
        raise HTTPException(status_code=500, detail="Station Master and Guard secrets must be distinct")
    if request.station_master_staff_id.strip() == request.guard_staff_id.strip():
        raise HTTPException(status_code=422, detail="Station Master and Guard must be two distinct staff members")

    decision = db.get(DwellDecision, request.decision_id)
    if decision is None or decision.train_no != train_no or decision.station_code != station_code:
        raise HTTPException(status_code=404, detail="Matching dwell decision was not found")
    if decision.status in {DwellDecisionStatus.PENDING_CONTROLLER, DwellDecisionStatus.DENIED_BY_CONTROLLER}:
        raise HTTPException(status_code=409, detail="Decision is not cleared for departure confirmation")
    if as_utc(request.actual_departure) < as_utc(decision.actual_target_departure):
        raise HTTPException(status_code=409, detail="Actual departure cannot precede the approved target departure")
    if db.scalar(
        select(DepartureConfirmation).where(DepartureConfirmation.decision_id == decision.id)
    ) is not None:
        raise HTTPException(status_code=409, detail="Departure has already been confirmed for this decision")

    confirmation = DepartureConfirmation(
        decision_id=decision.id,
        train_no=train_no,
        station_code=station_code,
        station_master_staff_id=request.station_master_staff_id.strip(),
        guard_staff_id=request.guard_staff_id.strip(),
        actual_departure=request.actual_departure,
    )
    db.add(confirmation)
    try:
        db.commit()
        db.refresh(confirmation)
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail="Could not save departure confirmation") from exc

    return {
        "confirmation_id": confirmation.id,
        "decision_id": decision.id,
        "train_no": train_no,
        "station_code": station_code,
        "confirmed_by": {
            "station_master": confirmation.station_master_staff_id,
            "guard": confirmation.guard_staff_id,
        },
        "actual_departure": confirmation.actual_departure.isoformat(),
        "message": "Departure confirmation recorded; no train-control command was issued.",
    }
