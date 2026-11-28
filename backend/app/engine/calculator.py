"""Safety-bounded dynamic dwell calculation and dual payload generation."""

from __future__ import annotations

import math
from datetime import datetime, timedelta
from enum import Enum

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .bottleneck import (
    LOW_CROWD_PASSENGER_THRESHOLD,
    MODERATE_CROWD_PASSENGER_THRESHOLD,
    CoachLoad,
    CoachAssessment,
    find_bottleneck_coach,
)


class DwellEngineInput(BaseModel):
    """Validated input model; fields map directly to operational data."""

    model_config = ConfigDict(extra="forbid")

    train_no: str = Field(min_length=1, max_length=16)
    station_code: str = Field(min_length=1, max_length=16)
    scheduled_arrival: datetime
    scheduled_departure: datetime
    static_dwell_sec: int = Field(ge=0)
    predicted_arrival: datetime
    current_delay_sec: int
    station_min_safety_floor_sec: int = Field(default=120, ge=120, le=3600)
    unreserved_crowd_multiplier: float = Field(default=1.0, gt=0, le=10)
    max_auto_extension_sec: int = Field(default=120, ge=0, le=3600)
    coach_loads: list[CoachLoad] = Field(min_length=1)


class CrowdStatus(str, Enum):
    NORMAL = "NORMAL"
    MODERATE = "MODERATE"
    HIGH_CROWD_REACH_EARLY = "HIGH_CROWD_REACH_EARLY"


class OperationalPayload(BaseModel):
    """Operationally relevant output for station and train staff."""

    model_config = ConfigDict(extra="forbid")

    recommended_dwell_sec: int
    actual_target_departure: datetime
    bottleneck_coach: str
    requires_controller_approval: bool
    requested_extra_sec: int


class PublicAppPayload(BaseModel):
    """Conservative passenger-facing output; does not expose extension data."""

    model_config = ConfigDict(extra="forbid")

    public_doors_closing_at: datetime
    crowd_status: CrowdStatus


class DwellEngineResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operational_payload: OperationalPayload
    public_app_payload: PublicAppPayload


def _validate_timestamps(data: DwellEngineInput) -> None:
    """Reject incomparable naive/aware datetime combinations."""

    timestamps = (
        data.scheduled_arrival,
        data.scheduled_departure,
        data.predicted_arrival,
    )
    awareness = {value.utcoffset() is not None for value in timestamps}
    if len(awareness) != 1:
        raise ValueError(
            "scheduled_arrival, scheduled_departure, and predicted_arrival "
            "must all be timezone-aware or all be timezone-naive"
        )
    if data.scheduled_departure < data.scheduled_arrival:
        raise ValueError("scheduled_departure cannot be before scheduled_arrival")


def _crowd_status(bottleneck: CoachAssessment) -> CrowdStatus:
    """Classify demand at the bottleneck coach only (never train-wide sum)."""

    count = bottleneck.passenger_exchange_count
    if count <= LOW_CROWD_PASSENGER_THRESHOLD:
        return CrowdStatus.NORMAL
    if count <= MODERATE_CROWD_PASSENGER_THRESHOLD:
        return CrowdStatus.MODERATE
    return CrowdStatus.HIGH_CROWD_REACH_EARLY


def calculate_dynamic_dwell(data: DwellEngineInput | dict) -> DwellEngineResult:
    """Calculate a conservative dwell target and separate public/operational views.

    The required handling duration is based on the busiest individual coach,
    subject to the station's hard safety floor. Automatic extensions are capped;
    any excess is flagged for controller review. The target never precedes the
    scheduled departure and the passenger-facing door time is 60 seconds before
    the target.
    """

    if not isinstance(data, DwellEngineInput):
        data = DwellEngineInput.model_validate(data)
    _validate_timestamps(data)

    assessment = find_bottleneck_coach(
        data.coach_loads,
        unreserved_crowd_multiplier=data.unreserved_crowd_multiplier,
    )
    bottleneck = assessment.bottleneck

    required_handling_sec = max(
        data.station_min_safety_floor_sec,
        bottleneck.effective_service_sec,
    )
    requested_extra_sec = max(0, required_handling_sec - data.static_dwell_sec)

    # The automatic portion is capped at scheduled dwell + configured allowance.
    # A later published schedule departure still remains an absolute lower bound.
    automatic_dwell_cap = data.static_dwell_sec + data.max_auto_extension_sec
    automatic_handling_sec = min(required_handling_sec, automatic_dwell_cap)
    calculated_target = data.predicted_arrival + timedelta(seconds=automatic_handling_sec)
    actual_target_departure = max(data.scheduled_departure, calculated_target)

    recommended_dwell_sec = max(
        0,
        math.ceil((actual_target_departure - data.predicted_arrival).total_seconds()),
    )
    requires_controller_approval = requested_extra_sec > data.max_auto_extension_sec

    operational_payload = OperationalPayload(
        recommended_dwell_sec=recommended_dwell_sec,
        actual_target_departure=actual_target_departure,
        bottleneck_coach=bottleneck.coach_id,
        requires_controller_approval=requires_controller_approval,
        requested_extra_sec=requested_extra_sec,
    )
    public_app_payload = PublicAppPayload(
        public_doors_closing_at=actual_target_departure - timedelta(seconds=60),
        crowd_status=_crowd_status(bottleneck),
    )
    return DwellEngineResult(
        operational_payload=operational_payload,
        public_app_payload=public_app_payload,
    )
