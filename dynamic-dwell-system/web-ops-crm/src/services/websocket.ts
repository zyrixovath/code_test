/**
 * Offline-first WebSocket client for the Dynamic Dwell operations terminal.
 *
 * The service persists operational dwell plans before notifying the page, so a
 * later tunnel/dead-zone disconnect does not erase the last valid plan. The
 * browser cache is a convenience for decision support only; it is not an
 * authority to clear a train for departure.
 */

export type CrowdLevel = "NORMAL" | "MODERATE" | "HIGH_CROWD_REACH_EARLY";
export type DwellDecisionStatus =
  | "AUTO_APPROVED"
  | "PENDING_CONTROLLER"
  | "APPROVED_BY_CONTROLLER"
  | "DENIED_BY_CONTROLLER";

export interface CoachLoad {
  coach_id: string;
  boarding_count: number;
  deboarding_count: number;
  senior_citizen_count: number;
  divyangjan_count: number;
  heavy_luggage_families?: number;
}

export interface OperationalPayload {
  recommended_dwell_sec: number;
  actual_target_departure: string;
  bottleneck_coach: string;
  requires_controller_approval: boolean;
  requested_extra_sec?: number;
  offline_cached_at?: string;
  /** Optional display context supplied by an enriched operations event. */
  scheduled_departure?: string;
  scheduled_arrival?: string;
  static_dwell_sec?: number;
  current_delay_sec?: number;
  coach_loads?: CoachLoad[];
  station_name?: string;
  platform_no?: number;
  predicted_arrival?: string;
}

export interface PublicAppPayload {
  public_doors_closing_at?: string;
  crowd_status?: CrowdLevel;
}

export interface DwellSocketEvent {
  event: string;
  decision_id?: number;
  train_no: string;
  station_code: string;
  status?: DwellDecisionStatus;
  operational_payload: OperationalPayload;
  public_app_payload?: PublicAppPayload;
  /** Context fields are optional to remain compatible with the Phase 2 API. */
  coach_composition?: string[];
  platform_no?: number;
  station_name?: string;
  predicted_arrival?: string;
}

export interface CachedDwellPlan {
  version: 1;
  train_no: string;
  station_code: string;
  decision_id?: number;
  status?: DwellDecisionStatus;
  operational_payload: OperationalPayload;
  coach_composition: string[];
  platform_no?: number;
  station_name?: string;
  predicted_arrival?: string;
  cached_at: string;
}

export type ConnectionState = "CONNECTING" | "LIVE" | "RECONNECTING" | "OFFLINE";
export type SocketScope = "ops" | "cab";

export interface DwellSocketOptions {
  scope: SocketScope;
  identifier: string;
  baseUrl?: string;
  token?: string;
  onEvent: (event: DwellSocketEvent, cached: CachedDwellPlan) => void;
  onState: (state: ConnectionState, detail?: string) => void;
  minReconnectMs?: number;
  maxReconnectMs?: number;
}

export interface DwellSocketHandle {
  close: () => void;
  reconnect: () => void;
  getCachedPlan: () => CachedDwellPlan | null;
}

const CACHE_PREFIX = "dynamic-dwell:cached-plan:v1";
let testOfflineMode = false;
const deadZoneListeners = new Set<(enabled: boolean) => void>();

function canUseBrowserStorage(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function cacheKey(scope: SocketScope, identifier: string): string {
  return `${CACHE_PREFIX}:${scope}:${encodeURIComponent(identifier)}`;
}

function safeJsonParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function readCachedDwellPlan(scope: SocketScope, identifier: string): CachedDwellPlan | null {
  if (!canUseBrowserStorage()) return null;
  const direct = safeJsonParse<CachedDwellPlan>(window.localStorage.getItem(cacheKey(scope, identifier)));
  const candidates: CachedDwellPlan[] = direct ? [direct] : [];
  // The station board caches one entry per train under a station-prefixed key.
  // Restore the freshest plan for that station after a full page reload.
  if (scope === "ops") {
    const prefix = `${cacheKey("ops", identifier)}:`;
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const candidate = safeJsonParse<CachedDwellPlan>(window.localStorage.getItem(key));
      if (candidate) candidates.push(candidate);
    }
  }
  const valid = candidates.filter((record) =>
    record.version === 1
    && Boolean(record.operational_payload?.actual_target_departure)
    && Number.isFinite(Date.parse(record.operational_payload.actual_target_departure)),
  );
  valid.sort((a, b) => Date.parse(b.cached_at) - Date.parse(a.cached_at));
  return valid[0] || null;
}

function persistDwellPlan(scope: SocketScope, event: DwellSocketEvent): CachedDwellPlan {
  const receivedAt = new Date().toISOString();
  // Controller-approval events may update only the decision fields. Retain the
  // original timetable and coach context so an approval never blanks the cab
  // composition or bottleneck detail in a dead zone.
  const previous = readCachedDwellPlan(scope, event.train_no);
  const payload: OperationalPayload = {
    ...(previous?.operational_payload || {} as OperationalPayload),
    ...event.operational_payload,
    // Preserve the backend's audit timestamp when supplied; otherwise stamp
    // the exact instant this browser received and persisted the decision.
    offline_cached_at: event.operational_payload.offline_cached_at || receivedAt,
  };
  const cached: CachedDwellPlan = {
    version: 1,
    train_no: event.train_no,
    station_code: event.station_code || previous?.station_code || "",
    decision_id: event.decision_id ?? previous?.decision_id,
    status: event.status ?? previous?.status,
    operational_payload: payload,
    coach_composition: event.coach_composition || previous?.coach_composition || [],
    platform_no: event.platform_no ?? payload.platform_no ?? previous?.platform_no,
    station_name: event.station_name || payload.station_name || previous?.station_name,
    predicted_arrival: event.predicted_arrival || payload.predicted_arrival || previous?.predicted_arrival,
    cached_at: receivedAt,
  };
  if (canUseBrowserStorage()) {
    try {
      window.localStorage.setItem(cacheKey(scope, event.train_no), JSON.stringify(cached));
      // Ops screens can also restore the most recent plan for a station after
      // reload. Cab view remains keyed by train number.
      if (scope === "ops") {
        window.localStorage.setItem(`${cacheKey("ops", event.station_code)}:${encodeURIComponent(event.train_no)}`, JSON.stringify(cached));
      }
    } catch {
      // Storage can be blocked/full in kiosk/private mode. Keep the live event
      // usable in memory and never crash an operational display.
    }
  }
  return cached;
}

export function isTestOfflineModeEnabled(): boolean {
  return testOfflineMode;
}

export function setTestOfflineMode(enabled: boolean): void {
  if (testOfflineMode === enabled) return;
  testOfflineMode = enabled;
  for (const listener of deadZoneListeners) listener(enabled);
}

export function subscribeTestOfflineMode(listener: (enabled: boolean) => void): () => void {
  deadZoneListeners.add(listener);
  return () => deadZoneListeners.delete(listener);
}

function getWebSocketBaseUrl(apiBaseUrl?: string): string {
  if (apiBaseUrl) {
    const parsed = new URL(apiBaseUrl, typeof window !== "undefined" ? window.location.href : "http://localhost");
    parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    return parsed.toString().replace(/\/$/, "");
  }
  if (typeof window === "undefined") return "ws://localhost:8000";
  return `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}`;
}

function makeSocketUrl(options: DwellSocketOptions): string {
  const base = getWebSocketBaseUrl(options.baseUrl);
  const route = options.scope === "ops"
    ? `/ws/ops/${encodeURIComponent(options.identifier)}`
    : `/ws/cab/${encodeURIComponent(options.identifier)}`;
  const url = new URL(`${base}${route}`);
  if (options.token) url.searchParams.set("token", options.token);
  return url.toString();
}

/**
 * Connect to a station operations or cab channel. Reconnect uses capped
 * exponential backoff with jitter. Call close() from the owning React effect.
 */
export function connectDwellSocket(options: DwellSocketOptions): DwellSocketHandle {
  let socket: WebSocket | null = null;
  let reconnectTimer: number | null = null;
  let heartbeatTimer: number | null = null;
  let reconnectAttempt = 0;
  let manuallyClosed = false;
  let browserOffline = typeof navigator !== "undefined" && !navigator.onLine;
  let cached = readCachedDwellPlan(options.scope, options.identifier);

  const minDelay = options.minReconnectMs ?? 1_000;
  const maxDelay = options.maxReconnectMs ?? 30_000;

  const stopTimers = () => {
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
    reconnectTimer = null;
    heartbeatTimer = null;
  };

  const setOfflineState = (reason: string) => {
    options.onState("OFFLINE", reason);
  };

  const closeSocket = () => {
    stopTimers();
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
      socket = null;
    }
  };

  const scheduleReconnect = () => {
    if (manuallyClosed || testOfflineMode || browserOffline) {
      setOfflineState(testOfflineMode ? "Test dead-zone mode is enabled" : "Network unavailable");
      return;
    }
    if (reconnectTimer !== null) return;
    const exponential = Math.min(maxDelay, minDelay * 2 ** reconnectAttempt);
    const jittered = Math.round(exponential * (0.8 + Math.random() * 0.4));
    reconnectAttempt += 1;
    // Surface the offline cached-plan state immediately; retry continues
    // quietly in the background with capped exponential backoff.
    options.onState("OFFLINE", `Reconnect retry in ${Math.ceil(jittered / 1000)}s`);
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, jittered);
  };

  const connect = () => {
    if (manuallyClosed || testOfflineMode || browserOffline) {
      setOfflineState(testOfflineMode ? "Test dead-zone mode is enabled" : "Network unavailable");
      return;
    }
    closeSocket();
    options.onState("CONNECTING");
    try {
      socket = new WebSocket(makeSocketUrl(options));
      socket.onopen = () => {
        reconnectAttempt = 0;
        options.onState("LIVE");
        heartbeatTimer = window.setInterval(() => {
          if (socket?.readyState === WebSocket.OPEN) socket.send("ping");
        }, 20_000);
      };
      socket.onmessage = (message: MessageEvent<string>) => {
        let event: DwellSocketEvent;
        try {
          event = JSON.parse(message.data) as DwellSocketEvent;
        } catch {
          return;
        }
        if (event.event === "pong" || !event.train_no || !event.operational_payload) return;
        if (!event.operational_payload.actual_target_departure) return;
        // Persist before handing control back to React. This ordering matters
        // when the network disappears immediately after the message arrives.
        cached = persistDwellPlan(options.scope, event);
        options.onEvent(event, cached);
      };
      socket.onerror = () => socket?.close();
      socket.onclose = () => {
        stopTimers();
        if (!manuallyClosed && !testOfflineMode && !browserOffline) scheduleReconnect();
        else setOfflineState(testOfflineMode ? "Test dead-zone mode is enabled" : "Network unavailable");
      };
    } catch (error) {
      scheduleReconnect();
    }
  };

  const onBrowserOnline = () => {
    browserOffline = false;
    if (!testOfflineMode && !manuallyClosed) connect();
  };
  const onBrowserOffline = () => {
    browserOffline = true;
    closeSocket();
    setOfflineState("Browser reports no network connection");
  };
  const onDeadZoneChange = (enabled: boolean) => {
    if (enabled) {
      closeSocket();
      setOfflineState("Test dead-zone mode is enabled");
    } else if (!browserOffline && !manuallyClosed) {
      reconnectAttempt = 0;
      connect();
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", onBrowserOnline);
    window.addEventListener("offline", onBrowserOffline);
  }
  const unsubscribeDeadZone = subscribeTestOfflineMode(onDeadZoneChange);

  connect();

  return {
    close: () => {
      manuallyClosed = true;
      closeSocket();
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onBrowserOnline);
        window.removeEventListener("offline", onBrowserOffline);
      }
      unsubscribeDeadZone();
    },
    reconnect: () => {
      manuallyClosed = false;
      reconnectAttempt = 0;
      connect();
    },
    getCachedPlan: () => cached || readCachedDwellPlan(options.scope, options.identifier),
  };
}

export function formatClockTime(iso: string | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3_600);
  const minutes = Math.floor((safe % 3_600) / 60);
  const seconds = safe % 60;
  return hours > 0
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function secondsUntil(iso: string | undefined, nowMs = Date.now()): number {
  if (!iso) return 0;
  const timestamp = Date.parse(iso);
  return Number.isFinite(timestamp) ? Math.max(0, Math.ceil((timestamp - nowMs) / 1000)) : 0;
}

export async function postDepartureConfirmation(args: {
  apiBaseUrl?: string;
  trainNo: string;
  stationCode: string;
  decisionId: number;
  stationMasterStaffId: string;
  guardStaffId: string;
  opsApiKey: string;
  stationMasterApiKey: string;
  guardApiKey: string;
  actualDeparture?: string;
}): Promise<void> {
  const base = (args.apiBaseUrl || "").replace(/\/$/, "");
  const response = await fetch(
    `${base}/api/ops/depart-confirm/${encodeURIComponent(args.trainNo)}/${encodeURIComponent(args.stationCode)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ops-API-Key": args.opsApiKey,
        "X-Station-Master-Key": args.stationMasterApiKey,
        "X-Guard-Key": args.guardApiKey,
      },
      body: JSON.stringify({
        decision_id: args.decisionId,
        station_master_staff_id: args.stationMasterStaffId,
        guard_staff_id: args.guardStaffId,
        actual_departure: args.actualDeparture || new Date().toISOString(),
      }),
    },
  );
  if (!response.ok) {
    const body = await response.json().catch(() => ({} as { detail?: string }));
    throw new Error(body.detail || `Departure confirmation failed (${response.status})`);
  }
}
