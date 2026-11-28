import { AppState, type AppStateStatus } from "react-native";
import * as Location from "expo-location";

const SEND_INTERVAL_MS = 10_000;
const REQUEST_TIMEOUT_MS = 5_000;
const ARRIVAL_GRACE_MS = 90_000;

export interface AnonymousTelemetryPing {
  train_no: string;
  lat: number;
  lng: number;
  speed_kmph: number;
  timestamp: string;
}

export type TelemetryState =
  | "requesting-permission"
  | "sharing"
  | "network-unavailable"
  | "paused-app-backgrounded"
  | "stopped-at-predicted-arrival"
  | "stopped-by-passenger";

export interface StartTelemetryOptions {
  trainNo: string;
  apiBaseUrl: string;
  /** Set only when the passenger confirms the next predicted stop is their destination. */
  stopAfterPredictedArrivalAt?: string;
  onState?: (state: TelemetryState, detail?: string) => void;
}

export interface TelemetrySession {
  stop: () => void;
  isActive: () => boolean;
}

async function postAnonymousPing(
  apiBaseUrl: string,
  ping: AnonymousTelemetryPing,
): Promise<void> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/api/public/telemetry/ping`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(ping),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Telemetry endpoint returned ${response.status}`);
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Starts opt-in, foreground-only, anonymous telemetry. No account, device,
 * advertising, or user identifier is read or transmitted. Raw pings are not
 * queued offline; stale positions are deliberately discarded.
 */
export async function startAnonymousTelemetry(
  options: StartTelemetryOptions,
): Promise<TelemetrySession> {
  options.onState?.("requesting-permission");
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== "granted") {
    throw new Error("Location permission was not granted. Live tracking remains off.");
  }

  let active = true;
  let requestInFlight = false;
  let interval: ReturnType<typeof setInterval> | null = null;

  const stopInternal = (state: TelemetryState, detail?: string): void => {
    if (!active) return;
    active = false;
    if (interval) clearInterval(interval);
    appStateSubscription.remove();
    options.onState?.(state, detail);
  };

  const destinationTime = options.stopAfterPredictedArrivalAt
    ? Date.parse(options.stopAfterPredictedArrivalAt)
    : Number.NaN;

  const sendOnePing = async (): Promise<void> => {
    if (!active || requestInFlight) return;
    const currentAppState = AppState.currentState;
    if (currentAppState !== null && currentAppState !== "active") {
      stopInternal("paused-app-backgrounded", "Sharing stopped when the app left the foreground.");
      return;
    }
    if (Number.isFinite(destinationTime) && Date.now() >= destinationTime + ARRIVAL_GRACE_MS) {
      stopInternal(
        "stopped-at-predicted-arrival",
        "Sharing stopped after the next station's predicted arrival window.",
      );
      return;
    }

    requestInFlight = true;
    try {
      const recentPosition = await Location.getLastKnownPositionAsync({
        maxAge: 6_000,
        requiredAccuracy: 150,
      });
      const position = recentPosition ?? await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        mayShowUserSettingsDialog: true,
      });
      if (!active) return;
      const accuracy = position.coords.accuracy;
      if (accuracy !== null && accuracy > 150) {
        options.onState?.("network-unavailable", "GPS accuracy is too low; this location was not shared.");
        return;
      }

      const speedKmph = position.coords.speed === null
        ? 0
        : Math.max(0, position.coords.speed * 3.6);
      const ping: AnonymousTelemetryPing = {
        train_no: options.trainNo,
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        speed_kmph: Number(speedKmph.toFixed(1)),
        timestamp: new Date(position.timestamp).toISOString(),
      };
      await postAnonymousPing(options.apiBaseUrl, ping);
      if (active) {
        options.onState?.("sharing", "Anonymous ping sent. No account or device ID is included.");
      }
    } catch (error) {
      if (active) {
        options.onState?.(
          "network-unavailable",
          error instanceof Error ? error.message : "Location update could not be sent.",
        );
      }
    } finally {
      requestInFlight = false;
    }
  };

  const appStateSubscription = AppState.addEventListener(
    "change",
    (nextState: AppStateStatus) => {
      if (nextState !== "active") {
        stopInternal(
          "paused-app-backgrounded",
          "Telemetry pauses when the app is backgrounded. Re-enable it when the app is open.",
        );
      }
    },
  );

  options.onState?.("sharing", "Anonymous sharing is active while this app is open.");
  interval = setInterval(() => void sendOnePing(), SEND_INTERVAL_MS);
  void sendOnePing();

  return {
    stop: () => stopInternal("stopped-by-passenger", "You turned off anonymous live tracking."),
    isActive: () => active,
  };
}

export const TELEMETRY_SEND_INTERVAL_SECONDS = SEND_INTERVAL_MS / 1000;
