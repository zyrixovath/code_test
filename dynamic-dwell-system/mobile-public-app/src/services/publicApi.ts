import AsyncStorage from "@react-native-async-storage/async-storage";

import { MOCK_PUBLIC_TRAIN_STATUS } from "../data/mockData";
import type {
  CrowdLevel,
  PublicStatusSnapshot,
  PublicTrainStatus,
} from "../types";

const CACHE_PREFIX = "dynamic-dwell:public-status:v1:";
const POLL_INTERVAL_MS = 15_000;
const POLL_JITTER_MS = 2_500;
const REQUEST_TIMEOUT_MS = 7_000;

const configuredBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
export const API_BASE_URL = (configuredBaseUrl || "http://127.0.0.1:8000").replace(/\/+$/, "");

const CROWD_LEVELS: CrowdLevel[] = ["NORMAL", "MODERATE", "HIGH_CROWD_REACH_EARLY"];

function cacheKey(trainNo: string): string {
  return `${CACHE_PREFIX}${encodeURIComponent(trainNo)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePublicTrainStatus(value: unknown): PublicTrainStatus {
  if (!isRecord(value)) throw new Error("Public train status is not an object");

  const crowdLevel = value.crowd_level;
  const coaches = value.coach_composition;
  if (
    typeof value.public_doors_closing_at !== "string" ||
    !Number.isFinite(Date.parse(value.public_doors_closing_at)) ||
    typeof value.predicted_arrival !== "string" ||
    !Number.isFinite(Date.parse(value.predicted_arrival)) ||
    typeof value.platform_no !== "number" ||
    !Number.isInteger(value.platform_no) ||
    !Array.isArray(coaches) ||
    !coaches.every((coach) => typeof coach === "string") ||
    typeof crowdLevel !== "string" ||
    !CROWD_LEVELS.includes(crowdLevel as CrowdLevel)
  ) {
    throw new Error("Public train status has an unexpected schema");
  }

  // Rebuild the allow-listed object. Ignore any accidental extra response fields.
  return {
    public_doors_closing_at: value.public_doors_closing_at,
    crowd_level: crowdLevel as CrowdLevel,
    coach_composition: coaches as string[],
    platform_no: value.platform_no,
    predicted_arrival: value.predicted_arrival,
  };
}

export async function readCachedPublicStatus(
  trainNo: string,
): Promise<PublicStatusSnapshot | null> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey(trainNo));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.syncedAt !== "string") return null;
    return {
      status: parsePublicTrainStatus(parsed.status),
      source: "CACHED",
      syncedAt: parsed.syncedAt,
    };
  } catch {
    return null;
  }
}

async function writeCachedPublicStatus(
  trainNo: string,
  status: PublicTrainStatus,
  syncedAt: string,
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      cacheKey(trainNo),
      JSON.stringify({ status, syncedAt }),
    );
  } catch {
    // Cache failure must not take down the passenger status screen.
  }
}

export async function fetchPublicTrainStatus(
  trainNo: string,
): Promise<PublicTrainStatus> {
  const safeTrainNo = encodeURIComponent(trainNo.trim());
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${API_BASE_URL}/api/public/train/${safeTrainNo}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Live status unavailable (${response.status})`);
    }
    const json: unknown = await response.json();
    return parsePublicTrainStatus(json);
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface PollingOptions {
  onUpdate: (snapshot: PublicStatusSnapshot) => void;
  onError?: (message: string) => void;
  intervalMs?: number;
  useMockOnEmpty?: boolean;
}

export interface PublicStatusPollingHandle {
  stop: () => void;
  refresh: () => Promise<void>;
}

/**
 * Reads local cache immediately, then polls the Redis-only public endpoint.
 * The next poll is scheduled with jitter to spread platform-wide request bursts.
 */
export function startPublicStatusPolling(
  trainNo: string,
  options: PollingOptions,
): PublicStatusPollingHandle {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let requestInFlight = false;
  const intervalMs = options.intervalMs ?? POLL_INTERVAL_MS;

  const scheduleNext = (): void => {
    if (stopped) return;
    const jitter = Math.floor(Math.random() * (POLL_JITTER_MS * 2 + 1)) - POLL_JITTER_MS;
    timer = setTimeout(() => void refresh(), Math.max(5_000, intervalMs + jitter));
  };

  const refresh = async (): Promise<void> => {
    if (stopped || requestInFlight) return;
    requestInFlight = true;
    try {
      const liveStatus = await fetchPublicTrainStatus(trainNo);
      const syncedAt = new Date().toISOString();
      await writeCachedPublicStatus(trainNo, liveStatus, syncedAt);
      options.onUpdate({ status: liveStatus, source: "LIVE", syncedAt });
      options.onError?.("");
    } catch (error) {
      const cached = await readCachedPublicStatus(trainNo);
      if (cached) {
        options.onUpdate({ ...cached, message: "Showing the last saved train status." });
      } else if (options.useMockOnEmpty !== false) {
        options.onUpdate({
          status: MOCK_PUBLIC_TRAIN_STATUS,
          source: "MOCK",
          syncedAt: null,
          message: "Demo preview — live backend data has not been received yet.",
        });
      }
      options.onError?.(error instanceof Error ? error.message : "Live status connection unavailable");
    } finally {
      requestInFlight = false;
      scheduleNext();
    }
  };

  void readCachedPublicStatus(trainNo).then((cached) => {
    if (stopped) return;
    if (cached) options.onUpdate({ ...cached, message: "Loaded from this device." });
    else if (options.useMockOnEmpty !== false) {
      options.onUpdate({
        status: MOCK_PUBLIC_TRAIN_STATUS,
        source: "MOCK",
        syncedAt: null,
        message: "Demo preview — connect the backend for live train information.",
      });
    }
    void refresh();
  });

  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
    refresh,
  };
}
