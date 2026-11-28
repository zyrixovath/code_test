# Integrated Dynamic Dwell Time and Passenger Alert System — Phase 2

Phase 2 extends the Phase 1 mathematical engine with a local FastAPI service,
PostgreSQL persistence, Redis public-status isolation, robust telemetry fusion,
WebSocket fan-out, and Section Controller endpoints.

> **Safety boundary:** this repository is a development prototype and decision-
> support service. It does not operate railway signals, brakes, doors, or train
> movement. Passenger GPS is anonymous, untrusted supporting telemetry; it is
> never proof of train identity or position. The dwell-time coefficients and
> thresholds in Phase 1 are modelling assumptions, not certified railway
> operating values. Do not connect this prototype to live railway operations.

## Project layout

```text
backend/
├── app/
│   ├── api/
│   │   ├── ops_routes.py
│   │   ├── public_routes.py
│   │   └── crm_routes.py
│   ├── engine/
│   │   ├── bottleneck.py       # Phase 1
│   │   ├── calculator.py       # Phase 1
│   │   └── gps_fusion.py
│   ├── models/db_models.py
│   ├── database.py
│   ├── redis_client.py
│   ├── auth.py
│   ├── websocket_manager.py
│   └── main.py
├── seed_demo.py
└── tests/
    ├── test_dwell_engine.py
    └── test_gps_fusion.py
Dockerfile
docker-compose.yml
requirements.txt
```

## Start all services locally

Requirements: Docker Engine and Docker Compose.

```bash
docker compose up --build
```

The compose file starts PostgreSQL 16, Redis 7, and FastAPI. The backend creates
the tables on startup and inserts one **synthetic demo station/train/schedule**
(`TST` / `TEST12951`) so the endpoints can be tried immediately. This seed is
for local testing only. Open:

- Swagger UI: <http://localhost:8000/docs>
- Health check: <http://localhost:8000/healthz>

Stop services:

```bash
docker compose down
```

Remove local database/cache volumes as well:

```bash
docker compose down -v
```

The API keys in `docker-compose.yml` are development placeholders. Change them
before sharing the environment. For a non-Docker local run, install
`requirements.txt`, start PostgreSQL and Redis, set the values in `.env.example`
(or export equivalent variables), then run:

```bash
uvicorn backend.app.main:app --reload
```

For a non-demo database, set `SEED_DEMO_DATA=false` and create station, train,
and schedule records through a separately managed data-ingestion process.

## API security headers

The runnable prototype uses separate static API keys. Replace this with your
organization's identity provider, short-lived credentials, role checks, and
station-scoped authorization before any shared deployment.

| Endpoint group | Required header |
|---|---|
| Internal operations routes | `X-Ops-API-Key` |
| Station Master departure confirmation | `X-Ops-API-Key`, `X-Station-Master-Key`, and `X-Guard-Key` |
| CRM / Section Controller routes | `X-CRM-API-Key` |
| Public train status | No API key; Redis snapshot only |
| Ops WebSocket | `?token=<OPS_API_KEY>` |
| Cab WebSocket | `?token=<CAB_API_KEY>` |

The departure confirmation requires different Station Master and Guard staff
IDs and different role secrets. It records a confirmation audit row; it does
not issue any train-control command.

## Main endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/ops/trigger-calculation/{train_no}/{station_code}` | Fuse telemetry, run Phase 1, persist decision, write sanitized Redis snapshot, broadcast staff payload |
| `POST` | `/api/ops/depart-confirm/{train_no}/{station_code}` | Record dual-authority departure confirmation |
| `GET` | `/api/public/train/{train_no}` | Read the five-field public snapshot from Redis only |
| `GET` | `/api/crm/pending-approvals` | List controller-pending decisions |
| `POST` | `/api/crm/approve-extension/{decision_id}` | Approve or cap a pending extension and update Redis/WebSockets |
| `POST` | `/api/crm/incidents` | Create a passenger / operations incident |
| `GET` | `/api/crm/incidents` | Query incidents; optional `train_no`, `station_code`, `resolved`, `limit` filters |
| `PATCH` | `/api/crm/stations/{station_code}` | Update station safety floor and unreserved multiplier |
| `WS` | `/ws/ops/{station_code}` | Station operations WebSocket |
| `WS` | `/ws/cab/{train_no}` | Loco Pilot cab WebSocket |

### Example: trigger one synthetic calculation

Use the demo keys shown in `docker-compose.yml`. Supply current UTC timestamps
with a timezone offset. The stored timetable is the delay reference; any
`scheduled_arrival` sent inside `official_feed` is replaced by the database
schedule before delay is calculated.

```bash
curl -X POST \
  'http://localhost:8000/api/ops/trigger-calculation/TEST12951/TST' \
  -H 'Content-Type: application/json' \
  -H 'X-Ops-API-Key: local-ops-secret-change-before-use' \
  -d '{
    "official_feed": {
      "train_no": "TEST12951",
      "lat": 23.25,
      "lng": 77.40,
      "timestamp": "2026-11-28T16:00:00Z",
      "speed_kmph": 60,
      "next_station_code": "TST",
      "predicted_arrival": "2026-11-28T16:05:00Z",
      "current_delay_sec": 0
    },
    "onboard_app_pings": [],
    "coach_loads": [
      {"coach_id":"GEN1","boarding_count":12,"deboarding_count":3},
      {"coach_id":"S1","boarding_count":4,"deboarding_count":2},
      {"coach_id":"B1","boarding_count":2,"deboarding_count":1}
    ]
  }'
```

Replace the timestamp values with current/future values when testing. Then
request the public snapshot:

```bash
curl 'http://localhost:8000/api/public/train/TEST12951'
```

The Redis value contains **only** these fields:

```json
{
  "public_doors_closing_at": "...",
  "crowd_level": "NORMAL",
  "coach_composition": ["ENG", "GEN1", "S1", "S2", "B1", "B2"],
  "platform_no": 1,
  "predicted_arrival": "..."
}
```

It does not contain requested extension seconds, bottleneck coach, approval
state, or internal operational buffers. Public route code has no SQLAlchemy
session dependency and does not query PostgreSQL or run the dwell engine.

## Telemetry fusion behaviour

`fuse_train_telemetry(official_feed, onboard_app_pings)`:

- Rejects pings that belong to a different train, are over 180 seconds old,
  have materially future timestamps, or have accuracy worse than 150 metres.
- Requires at least two spatially compatible anonymous pings before allowing
  the app cohort to move the fused location away from the official source.
- Applies coordinate median filtering and accuracy-weighted averaging.
- Applies median-absolute-deviation filtering to speed values, followed by a
  weighted mean. Recent official speed has higher source weight.
- Recomputes ETA only when `distance_to_next_station_km` and a positive fused
  speed are available; otherwise it retains the official ETA.
- Computes delay relative to the database schedule at the ops endpoint.
- Does not persist individual raw app pings.

These are conservative prototype filters, not a proof of onboard status or a
replacement for official railway telemetry validation.

## Redis isolation and distributed behaviour

- Public key: `public:train:{train_no}:status`.
- Snapshot allow-list: `public_doors_closing_at`, `crowd_level`,
  `coach_composition`, `platform_no`, `predicted_arrival`.
- Default TTL: 1,800 seconds (`PUBLIC_CACHE_TTL_SEC`).
- Public reads return `404` on cache miss and `503` on cache failure/invalid
  data. They intentionally do not fall back to the database.
- The included WebSocket manager is process-local. The Docker setup runs one
  API process. For multiple Uvicorn workers or replicas, move fan-out to Redis
  Pub/Sub or a durable broker so all connected clients receive each update.
- PostgreSQL and Redis cannot be committed atomically by a normal DB
  transaction. A production deployment should add a transactional outbox and
  retry worker so a Redis outage cannot leave a stale passenger snapshot after
  a committed controller decision.

## Testing

```bash
python -m pip install -r requirements.txt
python -m pytest backend/tests -q
```

The GPS-fusion tests run without PostgreSQL or Redis. The full service requires
both services to be available at startup. `Base.metadata.create_all()` is used
for local bootstrapping only; production schema changes should use Alembic
migrations and a reviewed deployment process.

## Safety and deployment gaps before any real-world use

This is not production-certified software. At minimum, deployment requires
railway authority approval, independently verified input feeds, field-calibrated
passenger-flow models, safety case and hazard analysis, monitoring/alerting,
load testing, audit retention, rate limits, strong identity/role management,
network segmentation, TLS, and human operating procedures. WebSocket messages
and dwell recommendations must remain advisory until separately certified.
