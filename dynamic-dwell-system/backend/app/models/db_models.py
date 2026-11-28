"""SQLAlchemy models for railway reference data and dwell decisions."""

from __future__ import annotations

from datetime import datetime
from enum import Enum

from sqlalchemy import (
    Boolean,
    DateTime,
    Enum as SAEnum,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class DwellDecisionStatus(str, Enum):
    AUTO_APPROVED = "AUTO_APPROVED"
    PENDING_CONTROLLER = "PENDING_CONTROLLER"
    APPROVED_BY_CONTROLLER = "APPROVED_BY_CONTROLLER"
    DENIED_BY_CONTROLLER = "DENIED_BY_CONTROLLER"


class CRMIncidentType(str, Enum):
    CHAIN_PULL = "CHAIN_PULL"
    OVERCROWDING = "OVERCROWDING"
    MISSED_BOARDING = "MISSED_BOARDING"
    TRACK_CONFLICT = "TRACK_CONFLICT"


def _enum_values(enum_cls: type[Enum]) -> list[str]:
    return [member.value for member in enum_cls]


class Station(Base):
    __tablename__ = "stations"

    station_code: Mapped[str] = mapped_column(String(16), primary_key=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    min_safety_dwell_sec: Mapped[int] = mapped_column(Integer, nullable=False, default=120, server_default="120")
    unreserved_multiplier: Mapped[float] = mapped_column(Float, nullable=False, default=1.2, server_default="1.2")
    platform_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")

    schedules: Mapped[list["Schedule"]] = relationship(back_populates="station")


class Train(Base):
    __tablename__ = "trains"

    train_no: Mapped[str] = mapped_column(String(16), primary_key=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    coach_composition: Mapped[list[str]] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"), nullable=False, default=list
    )

    schedules: Mapped[list["Schedule"]] = relationship(back_populates="train")


class Schedule(Base):
    __tablename__ = "schedules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    train_no: Mapped[str] = mapped_column(ForeignKey("trains.train_no", ondelete="CASCADE"), nullable=False, index=True)
    station_code: Mapped[str] = mapped_column(ForeignKey("stations.station_code", ondelete="RESTRICT"), nullable=False, index=True)
    scheduled_arrival: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    scheduled_departure: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    static_dwell_sec: Mapped[int] = mapped_column(Integer, nullable=False)
    platform_no: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    train: Mapped[Train] = relationship(back_populates="schedules")
    station: Mapped[Station] = relationship(back_populates="schedules")


class LiveTrainState(Base):
    __tablename__ = "live_train_state"

    train_no: Mapped[str] = mapped_column(ForeignKey("trains.train_no", ondelete="CASCADE"), primary_key=True)
    current_delay_sec: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    fused_lat: Mapped[float] = mapped_column(Float, nullable=False)
    fused_lng: Mapped[float] = mapped_column(Float, nullable=False)
    speed_kmph: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    next_station_code: Mapped[str] = mapped_column(String(16), nullable=False)
    predicted_arrival: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_updated: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class DwellDecision(Base):
    __tablename__ = "dwell_decisions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    train_no: Mapped[str] = mapped_column(ForeignKey("trains.train_no", ondelete="CASCADE"), nullable=False, index=True)
    station_code: Mapped[str] = mapped_column(ForeignKey("stations.station_code", ondelete="RESTRICT"), nullable=False, index=True)
    # These references preserve the exact schedule/ETA basis used by the
    # original calculation when controller approval happens later.
    schedule_id: Mapped[int | None] = mapped_column(ForeignKey("schedules.id", ondelete="SET NULL"), nullable=True, index=True)
    arrival_reference: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    bottleneck_coach: Mapped[str] = mapped_column(String(16), nullable=False)
    recommended_dwell_sec: Mapped[int] = mapped_column(Integer, nullable=False)
    actual_target_departure: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[DwellDecisionStatus] = mapped_column(
        SAEnum(DwellDecisionStatus, name="dwell_decision_status", values_callable=_enum_values),
        nullable=False,
        default=DwellDecisionStatus.AUTO_APPROVED,
    )
    requested_extra_sec: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    controller_approved_extra_sec: Mapped[int | None] = mapped_column(Integer, nullable=True)
    controller_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    controller_approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class CRMIncident(Base):
    __tablename__ = "crm_incidents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    train_no: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    station_code: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    coach_no: Mapped[str] = mapped_column(String(16), nullable=False)
    issue_type: Mapped[CRMIncidentType] = mapped_column(
        SAEnum(CRMIncidentType, name="crm_incident_type", values_callable=_enum_values),
        nullable=False,
    )
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    resolved: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class DepartureConfirmation(Base):
    """Audit record proving two distinct authorized roles confirmed departure."""

    __tablename__ = "departure_confirmations"
    __table_args__ = (UniqueConstraint("decision_id", name="uq_departure_confirmation_decision"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    decision_id: Mapped[int] = mapped_column(ForeignKey("dwell_decisions.id", ondelete="RESTRICT"), nullable=False)
    train_no: Mapped[str] = mapped_column(ForeignKey("trains.train_no", ondelete="CASCADE"), nullable=False)
    station_code: Mapped[str] = mapped_column(ForeignKey("stations.station_code", ondelete="RESTRICT"), nullable=False)
    station_master_staff_id: Mapped[str] = mapped_column(String(64), nullable=False)
    guard_staff_id: Mapped[str] = mapped_column(String(64), nullable=False)
    actual_departure: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    confirmed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
