# CodeVerse 2.0 — integration repair and local setup

This folder contains the repaired source from the uploaded `Codeverse_2.0-main.zip`.
The changes repair the Python backend and connect the mobile telemetry buffer to
its dwell-calculation path. The project remains a decision-support prototype.
It is not a railway signalling, route-lock, or movement-authority system.

## What was repaired

- Completed the truncated per-coach bottleneck estimator and dynamic dwell calculator.
- Added `POST /api/public/telemetry/ping` with strict anonymous input validation,
  a 100-ping rolling buffer, 180-second retention, and a 250-ping per-train/minute cap.
- Connected buffered mobile pings to `/api/ops/trigger-calculation/{train_no}/{station_code}`.
  The fusion code still rejects stale, inaccurate, future, and mismatched-train reports;
  a single passenger device cannot move the fused position by itself.
- Added the CRM station-list, incident-patch, and extension-denial endpoints.
- Added same-platform timetable headway warnings to pending approvals.
- Enforced the 120-second station safety floor at the API and dwell-engine input.
- Enriched operations WebSocket messages with the schedule, platform, station, and coach-load
  fields expected by the Station Master and Loco Pilot screens.
- Corrected Python package marker filenames from `_init_.py` to `__init__.py`.
- Made Compose API keys and CORS origins configurable through a root `.env` file.

## Start the backend (Windows / macOS / Linux)

Open a terminal in `dynamic-dwell-system`:

```bash
cp .env.example .env
# On Windows PowerShell instead use: Copy-Item .env.example .env
docker compose up --build
```

The local stack starts PostgreSQL, Redis, and FastAPI. Check:

```bash
curl http://localhost:8000/healthz
```

OpenAPI docs are at `http://localhost:8000/docs`.

## Start the operations CRM

Open a second terminal:

```bash
cd web-ops-crm
cp .env.example .env.local
npm install
npm run dev
```

On Windows PowerShell, use `Copy-Item .env.example .env.local` instead of `cp`.
The CRM uses `http://localhost:8000` by default. The Compose defaults and the
provided Vite example keys match for local demonstration only.

## Start the passenger app

Open a third terminal:

```bash
cd mobile-public-app
cp .env.example .env
npm install
npx expo start
```

For an Android/iPhone physically connected to the same Wi-Fi as the laptop,
change `EXPO_PUBLIC_API_BASE_URL` in `mobile-public-app/.env` to the laptop's
LAN IPv4 address, for example:

```dotenv
EXPO_PUBLIC_API_BASE_URL=http://192.168.1.25:8000
```

Do not use `127.0.0.1` or `localhost` on a physical phone: those addresses point
to the phone itself. Find the laptop IPv4 address with `ipconfig` on Windows or
`ipconfig getifaddr en0` on macOS. Allow inbound TCP port 8000 through the laptop
firewall for the private Wi-Fi network. Restart Expo after changing `.env`.

The passenger app's anonymous location sharing is foreground-only and opt-in.
A passenger must select the correct demonstration train and grant the OS
location permission before pings are sent.

## Local demo train

Compose enables `SEED_DEMO_DATA=true`. The synthetic train and station are:

- Train: `TEST12951`
- Station: `TST`
- Platform: `1`

The seed creates a schedule about five minutes in the future. It is sample data,
not a live railway timetable. The backend's dwell-calculation endpoint also
requires an authorized operations request containing an official telemetry feed
and coach-load counts. Anonymous passenger pings alone do not create a train
schedule or trigger a dwell calculation.

## Tests

From `dynamic-dwell-system`:

```bash
python -m pip install -r requirements.txt
python -m pytest backend/tests -q
```

The repair verification in this environment passed all 21 backend tests and
Python syntax compilation. The web and Expo package builds were not run because
npm dependencies were not available in the offline environment; run `npm install`
and the package scripts on your machine to complete those checks.

## Security and operational limitations

- The `VITE_*_API_KEY` variables are included in the browser bundle and are
  inspectable by anyone who can load the CRM. They are suitable only for a
  local demo. Do not deploy this API-key-in-browser design. Use user sign-in,
  short-lived tokens, role-scoped authorization, and a backend session/proxy.
- Replace the demo API keys and database credentials before exposing the stack
  outside a private development machine. Do not commit `.env` files.
- Passenger GPS is user-supplied and can be spoofed. Use it only as an advisory
  signal alongside authoritative railway telemetry. Never use it to operate
  signalling, route locking, or train movement.
- WebSocket fan-out is process-local. A multi-replica deployment needs a shared
  pub/sub service such as Redis Pub/Sub so all API instances deliver updates.
- The five-field public Redis snapshot intentionally excludes operational
  details. Public passenger APIs must not read directly from PostgreSQL.
- Docker Compose credentials and the demo seed are for local testing only.
