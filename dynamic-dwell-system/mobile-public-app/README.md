# Phase 5 — Passenger Mobile App

Expo + React Native + TypeScript passenger preview for the Integrated Dynamic
Dwell Time and Passenger Alert System.

## Features

- Reads only `GET /api/public/train/{train_no}` for passenger train status.
- Polls every 15 seconds with ±2.5-second jitter and a seven-second request timeout.
- Persists the exact five-field public status snapshot in AsyncStorage. When the
  network drops, the last saved snapshot remains visible; a synthetic preview is
  shown only when no local or live status has ever been received.
- Shows the `public_doors_closing_at` countdown as a passenger notice, not a
  train-control instruction.
- Keeps the public Redis contract unchanged. Current delay is labelled
  unavailable because the five-field public snapshot does not contain that value.
- Includes a coach-order / 24-bay schematic with an editable booked-coach field.
  The mapping is explicitly illustrative; actual platform coach markers and
  station staff instructions always take precedence.
- Optional anonymous GPS telemetry posts only `train_no`, `lat`, `lng`,
  `speed_kmph`, and `timestamp`, every 10 seconds while the app is foregrounded.
  The code does not request background location permission and does not send
  account, name, phone, user, advertising, or device identifiers. This is
  payload-level minimization, not a guarantee of end-to-end anonymity: hosting
  or reverse-proxy logs may still process connection metadata such as IP data.

## Run in Expo Go

Install dependencies from this folder:

```bash
npm install
npx expo install --fix
```

Configure the backend URL in `.env`:

```bash
cp .env.example .env
```

For Expo Go on a physical phone, set `EXPO_PUBLIC_API_BASE_URL` to the computer's
LAN address, for example `http://192.168.1.25:8000`. Do not use `127.0.0.1` on a
physical phone; that points to the phone itself. Keep the phone and development
computer on the same trusted Wi-Fi network.

Start the backend in the project root:

```bash
docker compose up --build
```

Start the mobile app from `mobile-public-app/`:

```bash
npx expo start
```

Scan the QR code with Expo Go. The screen opens with synthetic train
`TEST12951` while waiting for the API. To receive live data, a Redis public
status snapshot must first have been written by a Phase 2 calculation.

## Demo without a backend

The app immediately displays mock public status and a sample coach composition.
It labels the data `DEMO PREVIEW DATA`; it does not present mock values as live.
Pull down to retry the API. If a valid status was received previously, the app
uses the AsyncStorage copy when the API is unavailable.

## Anonymous telemetry and stop behaviour

The passenger must turn on the **I am Onboard This Train** switch and grant
foreground location permission. The sender uses balanced accuracy, rejects
fixes worse than 150 metres, and sends
one small ping every 10 seconds. It does not queue failed pings, avoiding the
replay of stale location data. The server keeps a bounded Redis list for up to
180 seconds and the Phase 2 operations calculation consumes the buffer into the
existing GPS fusion filter.

The passenger can turn sharing off at any time. Sharing also stops when the app
leaves the foreground. If the passenger confirms that the **next predicted
stop is their destination**, the sender auto-stops 90 seconds after that
predicted arrival time. This is an estimate—not proof of actual arrival—because
the current five-field public status payload has no station-arrival event or
next-station code. The passenger can always stop manually sooner.

Expo's current Location docs state that iOS background location requires a
development build and is not supported in Expo Go. This prototype therefore
uses foreground-only location; background tracking would need a separate,
transparent consent flow, a native development build, platform-specific
permissions, and review. See the official [Expo Location documentation](https://docs.expo.dev/versions/latest/sdk/location/).

## API contract changes included with Phase 5

A small Phase 2 backend patch adds:

- `POST /api/public/telemetry/ping`: validates the five anonymous fields and
  writes to a bounded, 180-second Redis list only. It does not write GPS data to
  PostgreSQL.
- `POST /api/ops/trigger-calculation/...`: reads the short-lived Redis ping
  batch and supplies it to the existing `fuse_train_telemetry` function before
  deleting the consumed batch.

The public **GET** endpoint is unchanged and still returns exactly the five
allow-listed fields. The anonymous pings are untrusted advisory observations;
they are not proof of train identity or position and must not be used as a
train-control input.

## Safety / privacy notes

- Do not use the schematic bay number as a certified coach stopping position.
  Confirm the live platform coach marker with station signs or staff.
- Follow station safety markings; do not run or cross tracks to reach a coach.
- The mobile app is a prototype passenger information tool, not a railway
  operating or train-control application.
- Location is optional, foreground-only, and sent without persistent user or
  device identifiers. Production deployments still need a reviewed privacy
  notice, retention policy, abuse controls and legal review.
