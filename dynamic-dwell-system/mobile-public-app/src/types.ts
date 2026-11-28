export type CrowdLevel = "NORMAL" | "MODERATE" | "HIGH_CROWD_REACH_EARLY";

/** Exactly matches the five-field Redis public snapshot from Phase 2. */
export interface PublicTrainStatus {
  public_doors_closing_at: string;
  crowd_level: CrowdLevel;
  coach_composition: string[];
  platform_no: number;
  predicted_arrival: string;
}

export type PublicStatusSource = "LIVE" | "CACHED" | "MOCK";

export interface PublicStatusSnapshot {
  status: PublicTrainStatus;
  source: PublicStatusSource;
  syncedAt: string | null;
  message?: string;
}
