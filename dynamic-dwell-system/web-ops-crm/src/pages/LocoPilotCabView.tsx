import React, { useEffect, useState } from "react";
import CoachLoadStrip from "../components/CoachLoadStrip";
import {
  connectDwellSocket,
  formatClockTime,
  formatDuration,
  isTestOfflineModeEnabled,
  readCachedDwellPlan,
  secondsUntil,
  setTestOfflineMode,
  subscribeTestOfflineMode,
  type CachedDwellPlan,
  type ConnectionState,
  type DwellSocketEvent,
} from "../services/websocket";

export interface LocoPilotCabViewProps {
  trainNo: string;
  apiBaseUrl?: string;
  wsBaseUrl?: string;
  cabToken?: string;
  nextStationName?: string;
  nextStationCode?: string;
  platformNo?: number;
  coachComposition?: string[];
}

function connectionBadge(state: ConnectionState, cachedAt?: string, hasCachedPlan = false): string {
  if (state === "LIVE") return "LIVE DATA · LINK ACTIVE";
  if (state === "CONNECTING") return "LINK CONNECTING";
  if (state === "RECONNECTING") return "LINK RECONNECTING";
  return hasCachedPlan
    ? `OFFLINE — USING CACHED DWELL PLAN (Synced ${formatClockTime(cachedAt)})`
    : "OFFLINE — NO CACHED DWELL PLAN";
}

export default function LocoPilotCabView({
  trainNo,
  apiBaseUrl,
  wsBaseUrl,
  cabToken,
  nextStationName,
  nextStationCode,
  platformNo,
  coachComposition = [],
}: LocoPilotCabViewProps) {
  const [plan, setPlan] = useState<CachedDwellPlan | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("CONNECTING");
  const [connectionDetail, setConnectionDetail] = useState("");
  const [testOffline, setTestOffline] = useState(isTestOfflineModeEnabled());
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => subscribeTestOfflineMode(setTestOffline), []);

  useEffect(() => {
    const cached = readCachedDwellPlan("cab", trainNo);
    if (cached) setPlan(cached);
    const socket = connectDwellSocket({
      scope: "cab",
      identifier: trainNo,
      baseUrl: wsBaseUrl || apiBaseUrl,
      token: cabToken,
      onEvent: (event: DwellSocketEvent, persisted) => {
        setPlan(persisted);
        setConnectionDetail("");
        if (event.station_code) setConnection("LIVE");
      },
      onState: (state, detail) => {
        setConnection(state);
        setConnectionDetail(detail || "");
        if (state === "OFFLINE") {
          const fallback = readCachedDwellPlan("cab", trainNo);
          if (fallback) setPlan(fallback);
        }
      },
    });
    return () => socket.close();
  }, [trainNo, apiBaseUrl, wsBaseUrl, cabToken]);

  const payload = plan?.operational_payload;
  const remaining = secondsUntil(payload?.actual_target_departure, now);
  const effectiveComposition = plan?.coach_composition?.length ? plan.coach_composition : coachComposition;
  const stationLabel = nextStationName || payload?.station_name || plan?.station_name || nextStationCode || plan?.station_code || "Next station pending";
  const platformLabel = platformNo ?? plan?.platform_no ?? payload?.platform_no;
  const cachedAt = plan?.cached_at || payload?.offline_cached_at;

  return (
    <main className="min-h-screen overflow-hidden bg-[#05080d] px-4 py-5 text-slate-100 sm:px-7">
      <div className="mx-auto flex min-h-[calc(100vh-2.5rem)] max-w-6xl flex-col gap-5">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.28em] text-cyan-400">Cab Decision Support Terminal</p>
            <h1 className="mt-1 text-xl font-black tracking-tight text-white sm:text-2xl">TRAIN {trainNo}</h1>
          </div>
          <div className={`rounded-lg border px-3 py-2 text-[10px] font-extrabold tracking-wider ${connection === "LIVE" ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200" : "border-amber-400/40 bg-amber-400/10 text-amber-100"}`}>
            {connectionBadge(connection, cachedAt, Boolean(plan))}
          </div>
        </header>

        <section className="flex flex-1 flex-col justify-center rounded-3xl border border-slate-800 bg-gradient-to-b from-slate-900 to-[#090d14] px-5 py-8 text-center shadow-[0_25px_90px_rgba(0,0,0,0.45)] sm:px-10">
          <p className="text-xs font-black uppercase tracking-[0.3em] text-cyan-300">Recommended Halt</p>
          <div className="mt-3 font-mono text-6xl font-black tabular-nums tracking-tight text-white drop-shadow-[0_0_24px_rgba(34,211,238,0.12)] sm:text-8xl">
            {payload ? formatDuration(payload.recommended_dwell_sec) : "--:--"}
          </div>
          <p className="mt-2 text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">HH:MM:SS / MM:SS format</p>

          <div className="mx-auto mt-8 w-full max-w-2xl rounded-2xl border border-cyan-500/20 bg-cyan-500/[0.05] px-4 py-5">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.25em] text-cyan-300">Countdown to Target Departure</p>
            <p className="mt-2 font-mono text-5xl font-black tabular-nums text-cyan-100 sm:text-7xl">{payload ? formatDuration(remaining) : "--:--"}</p>
            <p className="mt-2 text-sm text-slate-400">Target departure: <strong className="font-mono text-slate-200">{formatClockTime(payload?.actual_target_departure)}</strong></p>
          </div>

          <div className="mx-auto mt-6 w-full max-w-3xl rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-4 text-left sm:text-center">
            <p className="text-xs font-black leading-relaxed tracking-wide text-amber-100 sm:text-sm">
              DECISION SUPPORT ONLY — AWAIT STATION MASTER STARTER &amp; GUARD ALL-RIGHT SIGNAL
            </p>
          </div>

          {payload?.requires_controller_approval && (
            <p className="mx-auto mt-4 max-w-2xl rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs font-bold text-rose-200">
              SECTION CONTROLLER APPROVAL REQUIRED. This display does not authorize departure.
            </p>
          )}
        </section>

        <section className="grid gap-4 lg:grid-cols-[1.1fr_1.9fr]">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500">Next-Station Pre-Arrival</p>
            <h2 className="mt-2 text-2xl font-black text-white">{stationLabel}</h2>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-slate-950/80 p-3">
                <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Platform</p>
                <p className="mt-1 text-2xl font-black tabular-nums text-cyan-200">{platformLabel ?? "—"}</p>
              </div>
              <div className="rounded-xl bg-slate-950/80 p-3">
                <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Bottleneck</p>
                <p className="mt-1 text-2xl font-black text-rose-200">{payload?.bottleneck_coach || "—"}</p>
              </div>
            </div>
            <p className="mt-4 text-xs leading-relaxed text-slate-400">
              Plan cached: <span className="font-mono text-slate-200">{formatClockTime(cachedAt)}</span>
            </p>
            {connectionDetail && connection !== "LIVE" && <p className="mt-1 text-[10px] text-slate-500">{connectionDetail}</p>}
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <CoachLoadStrip
              coachComposition={effectiveComposition}
              coachLoads={payload?.coach_loads}
              bottleneckCoach={payload?.bottleneck_coach}
              compact
            />
          </div>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
          <p className="text-[10px] text-slate-600">Cached plan remains visible during network loss. Follow authorized railway instructions.</p>
          <button
            type="button"
            onClick={() => setTestOfflineMode(!testOffline)}
            className={`rounded-lg border px-3 py-2 text-xs font-bold ${testOffline ? "border-rose-400 bg-rose-500/20 text-rose-200" : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500"}`}
          >
            {testOffline ? "Exit Test Dead-Zone Mode" : "Test Offline Dead-Zone Mode"}
          </button>
        </footer>
      </div>
    </main>
  );
}
