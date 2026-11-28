# Phase 4 — Railway Operations & Passenger Incident CRM

Phase 4 adds the Section Controller console, station-rule manager, incident CRM,
and one responsive CRM navigation shell. It reuses the existing React 18, Vite,
TypeScript, and Tailwind stack; no extra frontend package is required.

## Files

```text
web-ops-crm/src/
├── App.tsx                              # Adds Operations CRM navigation
├── components/
│   └── CRMLayout.tsx                    # Sidebar, pending badge, backend health
├── pages/
│   ├── SectionControllerCRM.tsx         # Pending extensions and conflict warnings
│   ├── StationConfigCRM.tsx             # Search, edit, presets, 120s guardrail
│   └── IncidentLogCRM.tsx               # Incident register, filters, create/resolve
├── services/
│   └── crmApi.ts                        # Shared types, API client, mock fallback data
└── index.css                            # Shared form-field styles
```

The CRM API router is also extended at `backend/app/api/crm_routes.py` to expose
station listing, timetable-based platform/headway warnings, issue-type incident
filtering, incident resolution updates, and a distinct deny-extension action.

## Configure and run

Copy `.env.example` to `.env` and set the local API URL and development keys.
The CRM frontend expects `VITE_CRM_API_KEY` to match backend `CRM_API_KEY`.
These `VITE_*` values are bundled into browser JavaScript; use only temporary
local development credentials, not production secrets.

From the repository root:

```bash
docker compose up --build
```

In another terminal:

```bash
cd web-ops-crm
cp .env.example .env   # skip if already copied/configured
npm install
npm run dev
```

Open <http://localhost:5173> and select **Operations CRM** in the top bar.

## CRM routes used

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/crm/pending-approvals` | Pending extensions with platform/headway warning context |
| POST | `/api/crm/approve-extension/{decision_id}` | Approve full or capped extension |
| POST | `/api/crm/deny-extension/{decision_id}` | Deny the excess and retain no more than the +120s cap |
| POST | `/api/crm/deny-extension/{decision_id}` | Deny the excess while retaining no more than the +120s automatic cap |
| GET | `/api/crm/stations` | List station rule settings |
| PATCH | `/api/crm/stations/{station_code}` | Update safety floor and crowd multiplier |
| GET | `/api/crm/incidents` | List incidents; accepts `issue_type`, `train_no`, `station_code`, and `resolved` filters |
| POST | `/api/crm/incidents` | Create incident ticket, optionally marked resolved |
| PATCH | `/api/crm/incidents/{incident_id}` | Update notes / resolved status |
| GET | `/healthz` | Backend connection status shown in the CRM shell |

All `/api/crm/*` routes require `X-CRM-API-Key`.

## Mock-data behaviour

If the CRM API cannot be reached or does not authorize the request, each page
loads realistic local sample records and displays a **DEMO DATA** banner. Buttons
remain interactive for demonstrations, but any action not confirmed by the
backend is explicitly labelled **DEMO ACTION ONLY** and is not represented as a
persisted server action.

## Controller and platform warning semantics

The pending approvals endpoint checks the current train's assigned platform for
other stored schedules with an arrival or departure within five minutes of the
target departure. This is a timetable-based warning only. The database has no
verified live block-occupancy, route-lock, signal-aspect, or express-service
classification data, so the CRM must not treat a missing warning as proof that
a platform or route is clear.

## Metrics semantics

The current backend schema does not persist measured delay-recovery outcomes or
verified prevented incidents. Those two cards therefore show illustrative
values only in demo mode and `—` in live mode until an audited metrics source is
added. Open chain-pull / overcrowding tickets are calculated from the actual
incident list.

## Safety boundary

This UI is a decision-support and incident-management prototype. It does not
operate signals, brakes, doors, interlocking, or train movement. Controller
approval and UI state must not replace formal railway operating rules or
independently validated safety systems.
