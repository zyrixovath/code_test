# Phase 3 — Railway Operations Terminal

React 18 + TypeScript + Vite + Tailwind CSS frontend for the Phase 2 FastAPI API.

## Included

- `src/services/websocket.ts` — authenticated station/cab WebSockets, capped exponential backoff, browser online/offline handling, simulated dead-zone control, localStorage persistence, countdown helpers, and dual-authority POST helper.
- `src/pages/StationMasterView.tsx` — station dwell board, halt classification, bottleneck dispatch alert, independent Station Master/Guard sign-offs, identity distinction check, and departure time gating.
- `src/pages/LocoPilotCabView.tsx` — high-contrast cab display with target-departure countdown, next-station card, permanent decision-support banner, offline badge, and local cached plan.
- `src/components/CoachLoadStrip.tsx` — ordered coach schematic with bottleneck highlighting and load density colors.

## Run locally

Start the backend stack from the repository root:

```bash
docker compose up --build
```

In another terminal:

```bash
cd web-ops-crm
cp .env.example .env
npm install
npm run dev
```

Open <http://localhost:5173>. The synthetic station/train values default to `TST` and `TEST12951` and must match the backend seed data.

## Generate a test dwell event

Use the backend Swagger page at <http://localhost:8000/docs> and call:

`POST /api/ops/trigger-calculation/TEST12951/TST`

Use the local ops key from `docker-compose.yml`. Supply a synthetic `official_feed` and at least one `coach_loads` item. Once the WebSocket event arrives, the plan is stored in `localStorage`; use **Test Offline Dead-Zone Mode** to pause the live socket and verify the cached countdown remains active. Turn the mode off to reconnect.

## WebSocket and cache behavior

- Station board: `/ws/ops/{station_code}` using the ops token.
- Cab board: `/ws/cab/{train_no}` using the cab token.
- Each dwell event is persisted before React is notified.
- The offline badge includes the cached sync time. The countdown continues from the stored ISO `actual_target_departure`.
- Local cache keys are versioned (`dynamic-dwell:cached-plan:v1:*`). Clearing browser storage removes only the browser's offline copy; it does not change the backend decision.

## Backend event compatibility

The Phase 3 UI works with the Phase 2 event shape and displays missing optional fields as unavailable. To support the detailed coach banner and schematic, the Phase 2 ops broadcast has been extended to include the original per-coach counts, timetable fields, platform, station name, and coach composition inside the authenticated ops/cab event. These operational details are never added to the public Redis snapshot.

## Safety and security notes

- The frontend is decision-support only. The cab view does not issue train-control commands.
- Departure confirmation requires distinct Station Master and Guard IDs and both role credentials. The UI additionally locks until the later of scheduled departure and the approved target departure. The backend independently validates authorization and target time.
- A `PENDING_CONTROLLER` decision cannot be confirmed by the UI.
- The `VITE_*` demo keys are bundled into browser JavaScript and are suitable only for a private local prototype. Never deploy static role secrets to a public browser. Replace this with short-lived user sessions and a same-origin backend/BFF that authorizes role claims server-side before any shared or production deployment.
- The localStorage copy is not tamper-proof and must not be treated as an authority record. Follow railway operating rules and independent safety systems.
