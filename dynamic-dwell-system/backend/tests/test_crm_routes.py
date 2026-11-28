from datetime import datetime, timedelta, timezone

import os
import sys
import types

# CRM route imports use Redis for the controller approval endpoint type hints.
# These route-unit tests exercise DB-only handlers, so provide a tiny import
# shim when the optional Redis client package is not installed in the runner.
try:
    import redis  # noqa: F401
except ModuleNotFoundError:
    redis_stub = types.ModuleType("redis")
    redis_exceptions_stub = types.ModuleType("redis.exceptions")

    class _RedisPlaceholder:  # pragma: no cover - used only for import-time typing
        pass

    redis_stub.Redis = _RedisPlaceholder  # type: ignore[attr-defined]
    redis_exceptions_stub.RedisError = Exception  # type: ignore[attr-defined]
    sys.modules["redis"] = redis_stub
    sys.modules["redis.exceptions"] = redis_exceptions_stub

os.environ.setdefault("DATABASE_URL", "sqlite://")

import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from backend.app.api.crm_routes import (
    IncidentCreateRequest,
    IncidentPatchRequest,
    StationPatchRequest,
    create_incident,
    get_incidents,
    get_pending_approvals,
    get_stations,
    patch_incident,
)
from backend.app.models.db_models import (
    Base,
    CRMIncidentType,
    DwellDecision,
    DwellDecisionStatus,
    Schedule,
    Station,
    Train,
)


@pytest.fixture
def db() -> Session:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()


def test_station_list_returns_rule_values(db: Session) -> None:
    db.add(Station(station_code="TST", name="Test Central", min_safety_dwell_sec=120, unreserved_multiplier=1.2, platform_count=4))
    db.commit()
    result = get_stations(db)
    assert result == [{
        "station_code": "TST",
        "name": "Test Central",
        "min_safety_dwell_sec": 120,
        "unreserved_multiplier": 1.2,
        "platform_count": 4,
    }]


def test_station_patch_schema_rejects_floor_below_120() -> None:
    with pytest.raises(ValidationError):
        StationPatchRequest(min_safety_dwell_sec=119)


def test_incident_create_filter_and_resolve(db: Session) -> None:
    created = create_incident(
        IncidentCreateRequest(
            train_no="12951",
            station_code="TST",
            coach_no="B3",
            issue_type=CRMIncidentType.OVERCROWDING,
            notes="Marshal deployed",
        ),
        db,
    )
    assert created["resolved"] is False
    filtered = get_incidents(train_no=None, station_code=None, issue_type=CRMIncidentType.OVERCROWDING, resolved=False, limit=100, db=db)
    assert len(filtered) == 1
    updated = patch_incident(created["id"], IncidentPatchRequest(resolved=True), db)
    assert updated["resolved"] is True
    assert get_incidents(train_no=None, station_code=None, resolved=False, issue_type=None, limit=100, db=db) == []


def test_pending_approval_includes_same_platform_headway_warning(db: Session) -> None:
    now = datetime.now(timezone.utc)
    db.add_all([
        Station(station_code="TST", name="Test Central", min_safety_dwell_sec=120, unreserved_multiplier=1.2, platform_count=2),
        Train(train_no="12951", name="Demo Express", coach_composition=["ENG", "B3"]),
        Train(train_no="12295", name="Other Express", coach_composition=["ENG", "B1"]),
    ])
    db.flush()
    current = Schedule(
        train_no="12951", station_code="TST", scheduled_arrival=now,
        scheduled_departure=now + timedelta(minutes=3), static_dwell_sec=180, platform_no=2,
    )
    other = Schedule(
        train_no="12295", station_code="TST", scheduled_arrival=now + timedelta(minutes=8),
        scheduled_departure=now + timedelta(minutes=11), static_dwell_sec=120, platform_no=2,
    )
    db.add_all([current, other])
    db.flush()
    decision = DwellDecision(
        train_no="12951", station_code="TST", schedule_id=current.id,
        arrival_reference=now, bottleneck_coach="B3", recommended_dwell_sec=420,
        actual_target_departure=now + timedelta(minutes=5), status=DwellDecisionStatus.PENDING_CONTROLLER,
        requested_extra_sec=240,
    )
    db.add(decision)
    db.commit()
    pending = get_pending_approvals(db)
    assert len(pending) == 1
    assert pending[0]["platform_no"] == 2
    assert pending[0]["headway_conflict"] is True
    assert pending[0]["conflict_train_no"] == "12295"
