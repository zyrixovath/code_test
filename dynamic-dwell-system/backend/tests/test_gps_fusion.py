from datetime import datetime, timedelta, timezone

from backend.app.engine.gps_fusion import fuse_train_telemetry

UTC = timezone.utc
NOW = datetime(2026, 11, 28, 16, 0, tzinfo=UTC)


def official_feed(**overrides):
    values = {
        "train_no": "12951",
        "lat": 23.2500,
        "lng": 77.4000,
        "timestamp": NOW - timedelta(seconds=10),
        "speed_kmph": 60.0,
        "next_station_code": "BPL",
        "predicted_arrival": NOW + timedelta(minutes=15),
        "scheduled_arrival": NOW + timedelta(minutes=8),
        "current_delay_sec": 0,
        "distance_to_next_station_km": 10.0,
    }
    values.update(overrides)
    return values


def test_fusion_uses_recent_app_data_and_computes_eta_and_delay():
    pings = [
        {
            "train_no": "12951",
            "lat": 23.2501,
            "lng": 77.4001,
            "timestamp": NOW - timedelta(seconds=20),
            "accuracy_m": 20,
            "speed_kmph": 60,
        },
        {
            "train_no": "12951",
            "lat": 23.2502,
            "lng": 77.4002,
            "timestamp": NOW - timedelta(seconds=5),
            "accuracy_m": 25,
            "speed_kmph": 60,
        },
    ]

    result = fuse_train_telemetry(official_feed(), pings, now=NOW)

    assert result.telemetry_source == "OFFICIAL_AND_APP"
    assert result.accepted_ping_count == 2
    assert result.rejected_ping_count == 0
    assert result.speed_kmph == 60.0
    assert result.predicted_arrival == NOW + timedelta(minutes=10)
    assert result.current_delay_sec == 120
    assert abs(result.fused_lat - 23.2501) < 0.001


def test_stale_wrong_train_and_inaccurate_pings_are_rejected():
    pings = [
        {
            "train_no": "12951",
            "lat": 23.25,
            "lng": 77.4,
            "timestamp": NOW - timedelta(minutes=10),
            "accuracy_m": 20,
            "speed_kmph": 50,
        },
        {
            "train_no": "11111",
            "lat": 23.25,
            "lng": 77.4,
            "timestamp": NOW - timedelta(seconds=5),
            "accuracy_m": 20,
            "speed_kmph": 50,
        },
        {
            "train_no": "12951",
            "lat": 23.25,
            "lng": 77.4,
            "timestamp": NOW - timedelta(seconds=5),
            "accuracy_m": 900,
            "speed_kmph": 50,
        },
    ]

    result = fuse_train_telemetry(official_feed(), pings, now=NOW)

    assert result.accepted_ping_count == 0
    assert result.rejected_ping_count == 3
    assert result.telemetry_source == "OFFICIAL_FALLBACK"
    assert result.fused_lat == 23.25
    assert result.speed_kmph == 60


def test_location_median_filter_removes_far_away_ping():
    pings = [
        {
            "train_no": "12951",
            "lat": 23.2500,
            "lng": 77.4000,
            "timestamp": NOW - timedelta(seconds=20),
            "accuracy_m": 20,
            "speed_kmph": 60,
        },
        {
            "train_no": "12951",
            "lat": 23.2501,
            "lng": 77.4001,
            "timestamp": NOW - timedelta(seconds=10),
            "accuracy_m": 20,
            "speed_kmph": 60,
        },
        {
            "train_no": "12951",
            "lat": 23.8,
            "lng": 77.9,
            "timestamp": NOW - timedelta(seconds=5),
            "accuracy_m": 10,
            "speed_kmph": 200,
        },
    ]

    result = fuse_train_telemetry(official_feed(), pings, now=NOW)

    assert result.accepted_ping_count == 2
    assert result.rejected_ping_count == 1
    assert result.fused_lat < 23.3
    assert result.fused_lng < 77.5
