export type IncidentType = "CHAIN_PULL" | "OVERCROWDING" | "MISSED_BOARDING" | "TRACK_CONFLICT";
export type IncidentFilter = IncidentType | "ALL";

export interface ApprovalRecord {
  id: number;
  train_no: string;
  station_code: string;
  bottleneck_coach: string;
  recommended_dwell_sec: number;
  requested_extra_sec: number;
  actual_target_departure: string;
  status: string;
  created_at?: string | null;
  platform_no?: number | null;
  scheduled_departure?: string | null;
  headway_conflict?: boolean;
  conflict_train_no?: string | null;
  conflict_departure?: string | null;
  conflict_minutes?: number | null;
}

export interface StationRecord {
  station_code: string;
  name: string;
  min_safety_dwell_sec: number;
  unreserved_multiplier: number;
  platform_count?: number;
}

export interface IncidentRecord {
  id: number;
  train_no: string;
  station_code: string;
  coach_no: string;
  issue_type: IncidentType;
  notes: string;
  resolved: boolean;
  created_at: string | null;
}

export interface CrmLoadResult<T> {
  data: T;
  demo: boolean;
  error?: string;
}

const now = Date.now();
const inMinutes = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const agoMinutes = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

export const MOCK_APPROVALS: ApprovalRecord[] = [
  {
    id: 4102,
    train_no: "12951",
    station_code: "TST",
    bottleneck_coach: "B3",
    recommended_dwell_sec: 420,
    requested_extra_sec: 240,
    actual_target_departure: inMinutes(14),
    scheduled_departure: inMinutes(7),
    status: "PENDING_CONTROLLER",
    created_at: agoMinutes(3),
    platform_no: 2,
    headway_conflict: true,
    conflict_train_no: "12295",
    conflict_departure: inMinutes(17),
    conflict_minutes: 3,
  },
  {
    id: 4103,
    train_no: "19019",
    station_code: "BPL",
    bottleneck_coach: "GEN1",
    recommended_dwell_sec: 360,
    requested_extra_sec: 180,
    actual_target_departure: inMinutes(22),
    scheduled_departure: inMinutes(18),
    status: "PENDING_CONTROLLER",
    created_at: agoMinutes(6),
    platform_no: 4,
    headway_conflict: false,
  },
  {
    id: 4104,
    train_no: "12627",
    station_code: "HBJ",
    bottleneck_coach: "S2",
    recommended_dwell_sec: 510,
    requested_extra_sec: 300,
    actual_target_departure: inMinutes(31),
    scheduled_departure: inMinutes(25),
    status: "PENDING_CONTROLLER",
    created_at: agoMinutes(1),
    platform_no: 1,
    headway_conflict: true,
    conflict_train_no: "22191",
    conflict_departure: inMinutes(35),
    conflict_minutes: 4,
  },
];

export const MOCK_STATIONS: StationRecord[] = [
  { station_code: "TST", name: "Test Central", min_safety_dwell_sec: 120, unreserved_multiplier: 1.2, platform_count: 4 },
  { station_code: "BPL", name: "Bhopal Junction", min_safety_dwell_sec: 150, unreserved_multiplier: 1.5, platform_count: 6 },
  { station_code: "HBJ", name: "Rani Kamlapati", min_safety_dwell_sec: 120, unreserved_multiplier: 1.2, platform_count: 5 },
  { station_code: "ET", name: "Itarsi Junction", min_safety_dwell_sec: 180, unreserved_multiplier: 2.0, platform_count: 8 },
];

export const MOCK_INCIDENTS: IncidentRecord[] = [
  { id: 8801, train_no: "12951", station_code: "TST", coach_no: "B3", issue_type: "OVERCROWDING", notes: "Platform marshal deployed near coach B3; queue dispersed before boarding completed.", resolved: false, created_at: agoMinutes(12) },
  { id: 8802, train_no: "19019", station_code: "BPL", coach_no: "GEN1", issue_type: "CHAIN_PULL", notes: "Passenger report reviewed with on-platform staff. Cause verification pending.", resolved: false, created_at: agoMinutes(44) },
  { id: 8803, train_no: "12627", station_code: "HBJ", coach_no: "S2", issue_type: "MISSED_BOARDING", notes: "Passenger assistance desk notified; case closed after support.", resolved: true, created_at: agoMinutes(96) },
  { id: 8804, train_no: "22191", station_code: "ET", coach_no: "B1", issue_type: "TRACK_CONFLICT", notes: "Platform allocation reviewed by section control.", resolved: true, created_at: agoMinutes(180) },
  { id: 8805, train_no: "12951", station_code: "TST", coach_no: "B3", issue_type: "OVERCROWDING", notes: "High boarding concentration detected during peak arrival window.", resolved: false, created_at: agoMinutes(8) },
];

const API_TIMEOUT_MS = 8_000;

function normalizeBase(baseUrl: string): string {
  return baseUrl.replace(/\/$/, "");
}

export async function crmRequest<T>(
  apiBaseUrl: string,
  crmApiKey: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    if (crmApiKey) headers.set("X-CRM-API-Key", crmApiKey);
    const response = await fetch(`${normalizeBase(apiBaseUrl)}${path}`, {
      ...init,
      signal: controller.signal,
      headers,
    });
    const raw = await response.text();
    let payload: unknown = null;
    if (raw) {
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = raw;
      }
    }
    if (!response.ok) {
      const detail = typeof payload === "object" && payload !== null && "detail" in payload
        ? String((payload as { detail: unknown }).detail)
        : `Request failed (${response.status})`;
      throw new Error(detail);
    }
    return payload as T;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function loadCrmData<T>(
  apiBaseUrl: string,
  crmApiKey: string,
  path: string,
  fallback: T,
): Promise<CrmLoadResult<T>> {
  try {
    const data = await crmRequest<T>(apiBaseUrl, crmApiKey, path);
    return { data, demo: false };
  } catch (error) {
    return {
      data: fallback,
      demo: true,
      error: error instanceof Error ? error.message : "Backend unavailable",
    };
  }
}

export function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" }).format(date);
}

export function formatClock(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}
