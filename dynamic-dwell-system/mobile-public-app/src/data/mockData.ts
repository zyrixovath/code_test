import type { PublicTrainStatus } from "../types";

const now = Date.now();

export const DEMO_TRAIN_NO = "TEST12951";

/** Used only when Redis/API is unavailable and no local snapshot exists. */
export const MOCK_PUBLIC_TRAIN_STATUS: PublicTrainStatus = {
  public_doors_closing_at: new Date(now + 15 * 60 * 1000).toISOString(),
  crowd_level: "MODERATE",
  coach_composition: [
    "ENG", "GEN1", "GEN2", "S1", "S2", "S3", "S4", "B1", "B2", "B3",
    "B4", "A1", "A2", "H1", "GEN3", "GEN4", "SLR",
  ],
  platform_no: 2,
  predicted_arrival: new Date(now + 8 * 60 * 1000).toISOString(),
};
