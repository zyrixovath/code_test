import React, { useEffect, useMemo, useState } from "react";
import CoachLoadStrip from "../components/CoachLoadStrip";
import {
  connectDwellSocket,
  formatClockTime,
  formatDuration,
  isTestOfflineModeEnabled,
  postDepartureConfirmation,
  readCachedDwellPlan,
  secondsUntil,
  setTestOfflineMode,
  subscribeTestOfflineMode,
  type CachedDwellPlan,
  type ConnectionState,
  type DwellSocketEvent,
} from "../services/websocket";

export interface StationMasterViewProps {
  stationCode: string;
  apiBaseUrl?: string;
  wsBaseUrl?: string;
  wsToken?: string;
  opsApiKey?: string;
  stationMasterApiKey?: string;
  guardApiKey?: string;
  /** Optional timetable/context data can fill fields not yet broadcast by Phase 2. */
  scheduledDepartureByTrain?: Record<string, string>;
  staticDwellByTrain?: Record<string, number>;
  coachCompositionByTrain?: Record<string, string[]>;
  stationName?: string;
}

interface TrainRow {
  plan: CachedDwellPlan;
  countdown: number;
  scheduledDeparture?: string;
  staticDwellSec?: number;
  coachComposition: string[];
}

const stateStyles: Record<string, string> = {
  EXTENDED: "border-amber-400/40 bg-amber-400/10 text-amber-200",
  "DELAY-RECOVERY TRIMMED": "border-cyan-400/40 bg-cyan-400/10 text-cyan-200",
  STANDARD: "border-emerald-400/40 bg-emerald-400/10 text-emerald-200",
};

function classifyHalt(recommended: number, staticDwell?: number): { label: string; detail: string } {
  if (staticDwell === undefined) return { label: "STANDARD", detail: "Static dwell not provided" };
  if (recommended > staticDwell) return { label: "EXTENDED", detail: `+${formatDuration(recommended - staticDwell)}` };
  if (recommended < staticDwell) return { label: "DELAY-RECOVERY TRIMMED", detail: `${formatDuration(staticDwell - recommended)} saved` };
  return { label: "STANDARD", detail: "Scheduled dwell retained" };
}

function statusLabel(state: ConnectionState, cachedAt?: string, hasCachedPlan = false): string {
  if (state === "LIVE") return "LIVE · CONNECTED";
  if (state === "CONNECTING") return "CONNECTING";
  if (state === "RECONNECTING") return "RECONNECTING";
  return hasCachedPlan
    ? `OFFLINE — USING CACHED DWELL PLAN (Synced ${formatClockTime(cachedAt)})`
    : "OFFLINE — NO CACHED DWELL PLAN";
}

export default function StationMasterView({
  stationCode,
  apiBaseUrl,
  wsBaseUrl,
  wsToken,
  opsApiKey = "",
  stationMasterApiKey = "",
  guardApiKey = "",
  scheduledDepartureByTrain = {},
  staticDwellByTrain = {},
  coachCompositionByTrain = {},
  stationName,
}: StationMasterViewProps) {
  const [plans, setPlans] = useState<Record<string, CachedDwellPlan>>({});
  const [connection, setConnection] = useState<ConnectionState>("CONNECTING");
  const [connectionDetail, setConnectionDetail] = useState("");
  const [now, setNow] = useState(Date.now());
  const [testOffline, setTestOffline] = useState(isTestOfflineModeEnabled());
  const [stationMasterGranted, setStationMasterGranted] = useState(false);
  const [guardConfirmed, setGuardConfirmed] = useState(false);
  const [stationMasterStaffId, setStationMasterStaffId] = useState("SM-DEMO");
  const [guardStaffId, setGuardStaffId] = useState("GUARD-DEMO");
  const [confirmingTrain, setConfirmingTrain] = useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => subscribeTestOfflineMode(setTestOffline), []);

  useEffect(() => {
    const handleEvent = (event: DwellSocketEvent, cached: CachedDwellPlan) => {
      setPlans((current) => ({ ...current, [event.train_no]: cached }));
      setConnectionDetail("");
    };
    const socket = connectDwellSocket({
      scope: "ops",
      identifier: stationCode,
      baseUrl: wsBaseUrl || apiBaseUrl,
      token: wsToken,
      onEvent: handleEvent,
      onState: (state, detail) => {
        setConnection(state);
        setConnectionDetail(detail || "");
        if (state === "OFFLINE") {
          const cached = readCachedDwellPlan("ops", stationCode);
          if (cached) setPlans((current) => ({ ...current, [cached.train_no]: cached }));
        }
      },
    });
    const cached = readCachedDwellPlan("ops", stationCode);
    if (cached) setPlans({ [cached.train_no]: cached });
    return () => socket.close();
  }, [stationCode, apiBaseUrl, wsBaseUrl, wsToken]);

  const rows: TrainRow[] = useMemo(() => Object.values(plans).map((plan) => ({
    plan,
    countdown: secondsUntil(plan.operational_payload.actual_target_departure, now),
    scheduledDeparture: plan.operational_payload.scheduled_departure || scheduledDepartureByTrain[plan.train_no],
    staticDwellSec: plan.operational_payload.static_dwell_sec ?? staticDwellByTrain[plan.train_no],
    coachComposition: plan.coach_composition.length
      ? plan.coach_composition
      : (coachCompositionByTrain[plan.train_no] || []),
  })), [plans, now, scheduledDepartureByTrain, staticDwellByTrain, coachCompositionByTrain]);

  const selected = rows[0];
  const selectedPayload = selected?.plan.operational_payload;
  const scheduledDepartureMs = selected?.scheduledDeparture ? Date.parse(selected.scheduledDeparture) : Number.NaN;
  const targetDepartureMs = selectedPayload ? Date.parse(selectedPayload.actual_target_departure) : Number.NaN;
  const earliestDepartureMs = Math.max(
    Number.isFinite(scheduledDepartureMs) ? scheduledDepartureMs : 0,
    Number.isFinite(targetDepartureMs) ? targetDepartureMs : 0,
  );
  const signoffsComplete = stationMasterGranted && guardConfirmed;
  const distinctStaff = stationMasterStaffId.trim().length > 0
    && guardStaffId.trim().length > 0
    && stationMasterStaffId.trim() !== guardStaffId.trim();
  const timeGateOpen = Number.isFinite(earliestDepartureMs) && now >= earliestDepartureMs;
  const pendingApproval = selected?.plan.status === "PENDING_CONTROLLER"
    || Boolean(selectedPayload?.requires_controller_approval);
  const canConfirm = Boolean(selected && selected.plan.decision_id)
    && signoffsComplete && distinctStaff && timeGateOpen && !pendingApproval && !confirmingTrain;

  const onConfirmDeparture = async () => {
    if (!selected || !selected.plan.decision_id) return;
    setErrorMessage("");
    setConfirmationMessage("");
    setConfirmingTrain(selected.plan.train_no);
    try {
      await postDepartureConfirmation({
        apiBaseUrl,
        trainNo: selected.plan.train_no,
        stationCode,
        decisionId: selected.plan.decision_id,
        stationMasterStaffId,
        guardStaffId,
        opsApiKey,
        stationMasterApiKey,
        guardApiKey,
        actualDeparture: new Date().toISOString(),
      });
      setConfirmationMessage("Dual-authority departure confirmation recorded. No train-control command was issued.");
      setStationMasterGranted(false);
      setGuardConfirmed(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Departure confirmation failed.");
    } finally {
      setConfirmingTrain(null);
    }
  };

  const bottleneckLoad = selectedPayload?.coach_loads?.find(
    (load) => load.coach_id === selectedPayload.bottleneck_coach,
  );
  const halt = selectedPayload
    ? classifyHalt(selectedPayload.recommended_dwell_sec, selected?.staticDwellSec)
    : { label: "STANDARD", detail: "Awaiting live dwell decision" };
  const statusText = statusLabel(connection, selected?.plan.cached_at || selected?.plan.operational_payload.offline_cached_at, Boolean(selected));

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-col gap-4 border-b border-slate-800 pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-cyan-400">Railway Operations Terminal</p>
            <h1 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">Station Master & Guard Board</h1>
            <p className="mt-1 text-sm text-slate-400">{stationName || stationCode} · Live dwell decision monitoring</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full border px-3 py-2 text-[11px] font-bold tracking-wide ${connection === "LIVE" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-amber-400/40 bg-amber-400/10 text-amber-200"}`}>
              {connection === "OFFLINE" ? statusText : statusText}
            </span>
            <button
              type="button"
              onClick={() => setTestOfflineMode(!testOffline)}
              className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${testOffline ? "border-rose-400 bg-rose-500/20 text-rose-200" : "border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700"}`}
            >
              {testOffline ? "Exit Test Dead-Zone Mode" : "Test Offline Dead-Zone Mode"}
            </button>
          </div>
        </header>

        {connectionDetail && connection !== "LIVE" && <p className="text-xs text-slate-500">{connectionDetail}</p>}

        <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 shadow-xl shadow-black/20">
          <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
            <div>
              <h2 className="font-bold">Live Train Arrival & Dwell Board</h2>
              <p className="mt-0.5 text-xs text-slate-400">Departure clearance is not issued by this dashboard.</p>
            </div>
            <span className="text-xs text-slate-500">{rows.length} monitored train{rows.length === 1 ? "" : "s"}</span>
          </div>
          {rows.length === 0 ? (
            <div className="p-10 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-800 text-xl">↔</div>
              <p className="mt-3 font-semibold text-slate-200">Waiting for a dwell decision</p>
              <p className="mt-1 text-sm text-slate-500">A train decision broadcast on /ws/ops/{stationCode} will appear here. Cached plans are restored automatically.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-slate-950/60 text-[10px] uppercase tracking-[0.16em] text-slate-500">
                  <tr>
                    <th className="px-5 py-3 font-bold">Train</th>
                    <th className="px-4 py-3 font-bold">Scheduled Dep.</th>
                    <th className="px-4 py-3 font-bold">Target Dep.</th>
                    <th className="px-4 py-3 font-bold">Recommended Halt</th>
                    <th className="px-4 py-3 font-bold">Halt Status</th>
                    <th className="px-4 py-3 font-bold">Target Countdown</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const classification = classifyHalt(row.plan.operational_payload.recommended_dwell_sec, row.staticDwellSec);
                    return (
                      <tr key={row.plan.train_no} className="border-t border-slate-800/80 align-middle">
                        <td className="px-5 py-4 font-black text-white">{row.plan.train_no}</td>
                        <td className="px-4 py-4 tabular-nums text-slate-300">{formatClockTime(row.scheduledDeparture)}</td>
                        <td className="px-4 py-4 tabular-nums font-bold text-cyan-200">{formatClockTime(row.plan.operational_payload.actual_target_departure)}</td>
                        <td className="px-4 py-4 tabular-nums text-slate-200">{formatDuration(row.plan.operational_payload.recommended_dwell_sec)}</td>
                        <td className="px-4 py-4">
                          <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-extrabold ${stateStyles[classification.label]}`}>
                            {classification.label}{classification.detail && ` · ${classification.detail}`}
                          </span>
                        </td>
                        <td className="px-4 py-4 font-mono font-bold tabular-nums text-amber-200">{formatDuration(row.countdown)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {selected && selectedPayload && (
          <>
            <section className="rounded-2xl border border-rose-500/30 bg-gradient-to-r from-rose-950/70 to-slate-900 p-5 shadow-lg shadow-rose-950/20">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-rose-300">Bottleneck Coach · Crowd Marshal Dispatch</p>
                  <h2 className="mt-1 text-xl font-black text-white">COACH {selectedPayload.bottleneck_coach}</h2>
                  <p className="mt-1 text-sm text-rose-100/80">
                    {bottleneckLoad
                      ? `${bottleneckLoad.boarding_count} Boarding | ${bottleneckLoad.senior_citizen_count} Senior Citizens | ${bottleneckLoad.divyangjan_count} Divyangjan`
                      : "Detailed passenger counts are not present in the current Phase 2 WebSocket event."}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-100">
                  Deploy platform crowd marshals to this coach position.
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-bold">Train Composition & Coach Load</h2>
                  <p className="mt-0.5 text-xs text-slate-400">Bottleneck is highlighted from the engine decision.</p>
                </div>
                <span className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-300">Train {selected.plan.train_no}</span>
              </div>
              <CoachLoadStrip
                coachComposition={selected.coachComposition}
                coachLoads={selectedPayload.coach_loads}
                bottleneckCoach={selectedPayload.bottleneck_coach}
              />
            </section>

            <section className="rounded-2xl border border-slate-700 bg-slate-900/80 p-5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-black">Dual-Authority Departure Clearance</h2>
                  <p className="text-xs text-slate-400">Both distinct staff roles must sign off. The UI cannot override controller approval or timetable gates.</p>
                </div>
                {pendingApproval && <span className="w-fit rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-200">SECTION CONTROLLER DECISION REQUIRED</span>}
              </div>

              <div className="mt-5 grid gap-3 md:grid-cols-2">
                <button
                  type="button"
                  aria-pressed={stationMasterGranted}
                  onClick={() => setStationMasterGranted((value) => !value)}
                  className={`rounded-xl border p-4 text-left transition ${stationMasterGranted ? "border-emerald-400 bg-emerald-500/10" : "border-slate-700 bg-slate-950/50 hover:border-slate-500"}`}
                >
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Station Master Starter Signal</span>
                  <span className={`mt-2 block text-lg font-black ${stationMasterGranted ? "text-emerald-300" : "text-slate-300"}`}>{stationMasterGranted ? "GRANTED ✓" : "NOT GRANTED"}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={guardConfirmed}
                  onClick={() => setGuardConfirmed((value) => !value)}
                  className={`rounded-xl border p-4 text-left transition ${guardConfirmed ? "border-emerald-400 bg-emerald-500/10" : "border-slate-700 bg-slate-950/50 hover:border-slate-500"}`}
                >
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Train Guard (Manager) "All Right" Signal</span>
                  <span className={`mt-2 block text-lg font-black ${guardConfirmed ? "text-emerald-300" : "text-slate-300"}`}>{guardConfirmed ? "CONFIRMED ✓" : "NOT CONFIRMED"}</span>
                </button>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs font-semibold text-slate-400">Station Master staff ID
                  <input value={stationMasterStaffId} onChange={(event) => setStationMasterStaffId(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400" />
                </label>
                <label className="space-y-1 text-xs font-semibold text-slate-400">Guard staff ID
                  <input value={guardStaffId} onChange={(event) => setGuardStaffId(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400" />
                </label>
              </div>

              <div className="mt-4 flex flex-col gap-3 rounded-xl bg-slate-950/70 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-sm">
                  <p className="font-bold text-slate-200">Departure time gate</p>
                  <p className="mt-1 text-xs text-slate-400">Scheduled: {formatClockTime(selected.scheduledDeparture)} · Target: {formatClockTime(selectedPayload.actual_target_departure)}</p>
                  <p className={`mt-1 text-xs font-bold ${timeGateOpen ? "text-emerald-300" : "text-amber-300"}`}>{timeGateOpen ? "Time gate open" : `Locked for ${formatDuration(secondsUntil(new Date(earliestDepartureMs || now).toISOString(), now))}`}</p>
                </div>
                <button
                  type="button"
                  disabled={!canConfirm}
                  onClick={onConfirmDeparture}
                  className="rounded-xl bg-emerald-500 px-5 py-3 text-sm font-black text-slate-950 shadow-lg shadow-emerald-950/30 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 disabled:shadow-none"
                  title={!signoffsComplete ? "Both sign-offs are required" : !timeGateOpen ? "Scheduled and target departure time has not arrived" : pendingApproval ? "Await Section Controller decision" : "Record dual-authority confirmation"}
                >
                  {confirmingTrain ? "RECORDING…" : "RECORD DEPARTURE CONFIRMATION"}
                </button>
              </div>
              {!distinctStaff && <p className="mt-3 text-xs font-semibold text-rose-300">Station Master and Guard staff IDs must be different.</p>}
              {!timeGateOpen && <p className="mt-2 text-xs text-amber-300">No early departure: confirmation stays locked until both the scheduled departure and calculated target departure time have been reached.</p>}
              {confirmationMessage && <p role="status" className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">{confirmationMessage}</p>}
              {errorMessage && <p role="alert" className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">{errorMessage}</p>}
              <p className="mt-3 text-[11px] leading-relaxed text-slate-500">This records a confirmation audit event only. It does not operate a starter signal, interlocking, locomotive, or train-control system.</p>
            </section>
          </>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
          <span>Last UI refresh: {new Date(now).toLocaleTimeString()}</span>
          <span>Decision support only · Follow approved railway operating rules</span>
        </footer>
      </div>
    </main>
  );
}
