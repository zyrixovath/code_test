"""Insert one explicitly synthetic station/train/schedule for local smoke tests."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from backend.app.database import SessionLocal, create_schema
from backend.app.models.db_models import Schedule, Station, Train


def seed_demo_data() -> None:
    create_schema()
    with SessionLocal() as db:
        station = db.get(Station, "TST")
        train = db.get(Train, "TEST12951")
        if station is None:
            db.add(
                Station(
                    station_code="TST",
                    name="Demo Test Station",
                    min_safety_dwell_sec=120,
                    unreserved_multiplier=1.2,
                    platform_count=2,
                )
            )
        if train is None:
            db.add(
                Train(
                    train_no="TEST12951",
                    name="Synthetic Demonstration Train",
                    coach_composition=["ENG", "GEN1", "S1", "S2", "B1", "B2"],
                )
            )
        db.flush()
        existing_schedule = db.scalar(
            select(Schedule).where(
                Schedule.train_no == "TEST12951",
                Schedule.station_code == "TST",
            ).limit(1)
        )
        if existing_schedule is None:
            arrival = datetime.now(timezone.utc) + timedelta(minutes=5)
            db.add(
                Schedule(
                    train_no="TEST12951",
                    station_code="TST",
                    scheduled_arrival=arrival,
                    scheduled_departure=arrival + timedelta(seconds=180),
                    static_dwell_sec=180,
                    platform_no=1,
                )
            )
        db.commit()


if __name__ == "__main__":
    seed_demo_data()
    print("Synthetic demo records are ready: train TEST12951 at station TST.")
