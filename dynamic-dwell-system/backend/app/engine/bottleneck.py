"""Per-coach passenger handling estimates for the Dynamic Dwell Engine.

The estimator deliberately evaluates coaches independently. It never adds the
passenger counts from different coaches together; the coach with the largest
estimated service time is the train's bottleneck for this station stop.

The service-time coefficients below are initial planning assumptions, not
railway-certified constants. They must be calibrated against measured station
and coach data before operational use.
"""

from __future__ import annotations

import math
import re
from collections.abc import Iterable

from pydantic import BaseModel, ConfigDict, Field, field_validator

# Initial deterministic model assumptions. Keep these in one place so they can
# later be calibrated from measured boarding/deboarding observations.
BOARDING_SECONDS_PER_PASSENGER = 2.0
DEBOARDING_SECONDS_PER_PASSENGER = 1.0
SENIOR_CITIZEN_PENALTY_SEC = 8
DIVYANGJAN_PENALTY_SEC = 15
HEAVY_LUGGAGE_FAMILY_PENALTY_SEC = 5

# Crowd labels are based on the passenger exchange at the bottleneck coach,
# not a sum across the train.
LOW_CROWD_PASSENGER_THRESHOLD = 10
MODERATE_CROWD_PASSENGER_THRESHOLD = 25


class CoachLoad(BaseModel):
    """Passenger counts for one coach at one station stop."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    coach_id: str = Field(min_length=1, max_length=16)
    boarding_count: int = Field(default=0, ge=0)
    deboarding_count: int = Field(default=0, ge=0)
    senior_citizen_count: int = Field(default=0, ge=0)
    divyangjan_count: int = Field(default=0, ge=0)
    heavy_luggage_families: int = Field(default=0, ge=0)

    @field_validator("coach_id")
    @classmethod
    def coach_id_must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("coach_id must not be blank")
        return value


class CoachAssessment(BaseModel):
    """Transparent calculation result for a single coach."""

    model_config = ConfigDict(extra="forbid")

    coach_id: str
    is_unreserved: bool
    boarding_count: int
    deboarding_count: int
    passenger_exchange_count: int
    base_service_sec: float
    mobility_penalty_sec: int
    effective_service_sec: int


class BottleneckAssessment(BaseModel):
    """The most time-consuming coach and the estimates for all coaches."""

    model_config = ConfigDict(extra="forbid")

    bottleneck: CoachAssessment
    coach_assessments: list[CoachAssessment]


def is_unreserved_coach(coach_id: str) -> bool:
    """Return True for common GEN/UR/unreserved coach identifiers.

    Examples recognized: GEN, GEN1, UR1, UNRESERVED, GENERAL2.
    Sleeper/AC identifiers such as S1, B3, and A1 are not classified as
    unreserved.
    """

    normalized = re.sub(r"[^A-Z0-9]", "", coach_id.upper())
    return normalized.startswith(("GEN", "UR", "UNRESERVED", "GENERAL"))


def assess_coach(
    coach: CoachLoad,
    unreserved_crowd_multiplier: float,
) -> CoachAssessment:
    """Estimate handling seconds for one coach, including mobility penalties.

    The unreserved multiplier applies only to the base passenger-exchange
    estimate. Mobility support penalties are added afterward and are not
    multiplied.
    """

    if not math.isfinite(unreserved_crowd_multiplier) or unreserved_crowd_multiplier <= 0:
        raise ValueError("unreserved_crowd_multiplier must be a positive finite number")

    is_unreserved = is_unreserved_coach(coach.coach_id)
    base_service_sec = (
        coach.boarding_count * BOARDING_SECONDS_PER_PASSENGER
        + coach.deboarding_count * DEBOARDING_SECONDS_PER_PASSENGER
    )
    if is_unreserved:
        base_service_sec *= unreserved_crowd_multiplier

    mobility_penalty_sec = (
        coach.senior_citizen_count * SENIOR_CITIZEN_PENALTY_SEC
        + coach.divyangjan_count * DIVYANGJAN_PENALTY_SEC
        + coach.heavy_luggage_families * HEAVY_LUGGAGE_FAMILY_PENALTY_SEC
    )
    effective_service_sec = math.ceil(base_service_sec + mobility_penalty_sec)

    return CoachAssessment(
        coach_id=coach.coach_id,
        is_unreserved=is_unreserved,
        boarding_count=coach.boarding_count,
        deboarding_count=coach.deboarding_count,
        passenger_exchange_count=coach.boarding_count + coach.deboarding_count,
        base_service_sec=base_service_sec,
        mobility_penalty_sec=mobility_penalty_sec,
        effective_service_sec=effective_service_sec,
    )


def find_bottleneck_coach(
    coach_loads: Iterable[CoachLoad],
    unreserved_crowd_multiplier: float = 1.0,
) -> BottleneckAssessment:
    """Return the single coach with the greatest estimated handling time."""

    assessments = [
        assess_coach(coach, unreserved_crowd_multiplier)
        for coach in coach_loads
    ]
    if not assessments:
        raise ValueError("At least one coach load is required")

    # max() is stable: ties retain the first coach in the supplied composition.
    bottleneck = max(assessments, key=lambda item: item.effective_service_sec)
    return BottleneckAssessment(
        bottleneck=bottleneck,
        coach_assessments=assessments,
    )
