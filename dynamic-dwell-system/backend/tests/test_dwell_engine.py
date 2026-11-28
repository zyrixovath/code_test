from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from backend.app.engine.bottleneck import (
    CoachLoad,
    assess_coach,
    find_bottleneck_coach,
)
from backend.app.engine.calculator import (
    CrowdStatus,
    DwellEngineInput,
    calculate_dynamic_dwell,
)


UTC = timezone.utc


def dt(hour: int, minute: int, second: int = 0) -> datetime:
    return datetime(2026, 11, 29, hour, minute, second, tzinfo=UTC)


def make_input(**overrides) -> DwellEngineInput:
    values = {
        "train_no": "12951",
        "station_code": "BPL",
        "scheduled_arrival": dt(10, 0),
        "scheduled_departure": dt(10, 3),
        "static_dwell_sec": 180,
        "predicted_arrival": dt(10, 0),
        "current_delay_sec": 0,
        "station_min_safety_floor_sec": 120,
        "unreserved_crowd_multiplier": 1.35,
        "max_auto_extension_sec": 120,
        "coach_loads": [
            CoachLoad(coach_id="B3", boarding_count=2, deboarding_count=1)
        ],
    }
    values.update(overrides)
    return DwellEngineInput(**values)


def test_on_time_low_crowd_must_not_depart_before_schedule():
    result = calculate_dynamic_dwell(make_input())

    assert result.operational_payload.recommended_dwell_sec == 180
    assert result.operational_payload.actual_target_departure == dt(10, 3)
    assert result.operational_payload.actual_target_departure >= dt(10, 3)
    assert result.operational_payload.requires_controller_approval is False


def test_late_low_crowd_can_recover_to_120_second_safety_floor():
    data = make_input(
        scheduled_departure=dt(10, 5),
        static_dwell_sec=300,
        predicted_arrival=dt(10, 8),
        current_delay_sec=180,
    )

    result = calculate_dynamic_dwell(data)

    assert result.operational_payload.recommended_dwell_sec == 120
    assert result.operational_payload.actual_target_departure == dt(10, 10)
    assert result.operational_payload.actual_target_departure >= data.scheduled_departure


def test_single_bottleneck_coach_is_selected_not_train_wide_total():
    coach_loads = [
        CoachLoad(coach_id="S1", boarding_count=10, deboarding_count=0),
        CoachLoad(coach_id="B3", boarding_count=20, deboarding_count=5),
        CoachLoad(coach_id="GEN1", boarding_count=5, deboarding_count=2),
    ]

    result = find_bottleneck_coach(coach_loads, unreserved_crowd_multiplier=1.35)

    assert result.bottleneck.coach_id == "B3"
    assert result.bottleneck.effective_service_sec == 45
    assert len(result.coach_assessments) == 3
    # The result is the maximum single-coach estimate, not a sum of coaches.
    assert result.bottleneck.effective_service_sec == max(
        item.effective_service_sec for item in result.coach_assessments
    )


def test_senior_divyangjan_and_luggage_penalties_are_added():
    coach = CoachLoad(
        coach_id="S1",
        boarding_count=1,
        deboarding_count=1,
        senior_citizen_count=1,
        divyangjan_count=1,
        heavy_luggage_families=1,
    )

    assessment = assess_coach(coach, unreserved_crowd_multiplier=1.35)

    # Base = (1 × 2s) + (1 × 1s) = 3s; mobility = 8 + 15 + 5 = 28s.
    assert assessment.base_service_sec == 3
    assert assessment.mobility_penalty_sec == 28
    assert assessment.effective_service_sec == 31


def test_extension_over_120_seconds_is_capped_and_sent_for_approval():
    data = make_input(
        scheduled_departure=dt(10, 2),
        static_dwell_sec=120,
        predicted_arrival=dt(10, 0),
        coach_loads=[
            CoachLoad(coach_id="GEN1", boarding_count=200, deboarding_count=100)
        ],
    )

    result = calculate_dynamic_dwell(data)
    operational = result.operational_payload

    # GEN1 base = 200*2 + 100*1 = 500; ×1.35 = 675 seconds.
    assert operational.bottleneck_coach == "GEN1"
    assert operational.requested_extra_sec == 555
    assert operational.recommended_dwell_sec == 240
    assert operational.requires_controller_approval is True
    assert operational.actual_target_departure == dt(10, 4)


def test_general_coach_multiplier_applies_only_to_unreserved_base_time():
    general = assess_coach(
        CoachLoad(coach_id="GEN2", boarding_count=10, deboarding_count=0),
        unreserved_crowd_multiplier=1.5,
    )
    sleeper = assess_coach(
        CoachLoad(coach_id="S2", boarding_count=10, deboarding_count=0),
        unreserved_crowd_multiplier=1.5,
    )

    assert general.is_unreserved is True
    assert general.effective_service_sec == 30
    assert sleeper.is_unreserved is False
    assert sleeper.effective_service_sec == 20


def test_public_doors_close_60_seconds_before_target_and_no_extension_text():
    result = calculate_dynamic_dwell(make_input())
    operational = result.operational_payload
    public = result.public_app_payload

    assert public.public_doors_closing_at == (
        operational.actual_target_departure - timedelta(seconds=60)
    )
    assert public.crowd_status == CrowdStatus.NORMAL
    assert "requested_extra_sec" not in public.model_dump()


def test_high_bottleneck_crowd_maps_to_reach_early_status():
    result = calculate_dynamic_dwell(
        make_input(
            coach_loads=[
                CoachLoad(coach_id="S1", boarding_count=20, deboarding_count=10)
            ]
        )
    )

    assert result.public_app_payload.crowd_status == CrowdStatus.HIGH_CROWD_REACH_EARLY


def test_mixed_naive_and_aware_timestamps_are_rejected():
    data = make_input(predicted_arrival=datetime(2026, 11, 29, 10, 0))

    with pytest.raises(ValueError, match="timezone-aware"):
        calculate_dynamic_dwell(data)


def test_negative_passenger_counts_are_rejected():
    with pytest.raises(ValidationError):
        CoachLoad(coach_id="S1", boarding_count=-1)
