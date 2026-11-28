import React from "react";
import type { CoachLoad } from "../services/websocket";

export interface CoachLoadStripProps {
  coachComposition: string[];
  coachLoads?: CoachLoad[];
  bottleneckCoach?: string;
  compact?: boolean;
}

function densityClass(passengers: number, bottleneck: boolean): string {
  if (bottleneck) return "border-rose-300 bg-rose-950 text-rose-100 ring-2 ring-rose-500/70 animate-pulse";
  if (passengers >= 40) return "border-amber-500/70 bg-amber-950/70 text-amber-100";
  if (passengers >= 16) return "border-yellow-500/60 bg-yellow-950/60 text-yellow-100";
  return "border-emerald-600/60 bg-emerald-950/50 text-emerald-100";
}

/** Horizontal coach-order schematic. The highlighted coach is the single
 * engine-reported bottleneck; colors for the remaining coaches use passenger
 * exchange counts supplied with the event or parent props. */
export default function CoachLoadStrip({
  coachComposition,
  coachLoads = [],
  bottleneckCoach,
  compact = false,
}: CoachLoadStripProps) {
  const byCoach = new Map(coachLoads.map((load) => [load.coach_id, load]));
  if (!coachComposition.length) {
    return (
      <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-4 text-sm text-slate-400">
        Coach composition has not been supplied by the live train feed.
      </div>
    );
  }

  return (
    <div className="space-y-3" aria-label="Train coach load schematic">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Coach load · engine to rear</p>
        <div className="flex flex-wrap gap-3 text-[10px] font-medium text-slate-400">
          <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-emerald-500"/>Low</span>
          <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-amber-500"/>Busy</span>
          <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-rose-500"/>Bottleneck</span>
        </div>
      </div>
      <div className="overflow-x-auto pb-2">
        <div className="flex min-w-max items-center gap-1.5" role="list">
          {coachComposition.map((coachId, index) => {
            const load = byCoach.get(coachId);
            const exchange = load ? load.boarding_count + load.deboarding_count : 0;
            const isBottleneck = coachId === bottleneckCoach;
            return (
              <React.Fragment key={`${coachId}-${index}`}>
                {index > 0 && <span className="h-px w-3 shrink-0 bg-slate-600" aria-hidden="true" />}
                <div
                  role="listitem"
                  title={load
                    ? `${coachId}: ${load.boarding_count} boarding, ${load.deboarding_count} deboarding`
                    : `${coachId}: no live count supplied`}
                  className={`flex min-w-[64px] flex-col items-center justify-center rounded-lg border px-2 py-2 text-center shadow-sm transition ${densityClass(exchange, isBottleneck)} ${compact ? "min-w-[54px] py-1.5" : ""}`}
                >
                  <span className="text-xs font-black tracking-wide">{coachId}</span>
                  <span className="mt-1 text-[10px] opacity-80">{load ? `${exchange} pax` : "—"}</span>
                  {isBottleneck && <span className="mt-1 text-[8px] font-extrabold uppercase tracking-wider">Critical</span>}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
}
