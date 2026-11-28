import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  type ApprovalRecord,
  MOCK_APPROVALS,
  crmRequest,
  formatClock,
  loadCrmData,
} from "../services/crmApi";

interface Props {
  apiBaseUrl: string;
  crmApiKey: string;
}

function secondsLabel(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes > 0 ? `${minutes}m ${remainder}s` : `${remainder}s`;
}

export default function SectionControllerCRM({ apiBaseUrl, crmApiKey }: Props) {
  const [approvals, setApprovals] = useState<ApprovalRecord[]>(MOCK_APPROVALS);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [capValues, setCapValues] = useState<Record<number, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const result = await loadCrmData<ApprovalRecord[]>(apiBaseUrl, crmApiKey, "/api/crm/pending-approvals", MOCK_APPROVALS);
    setApprovals(result.data);
    setDemo(result.demo);
    setError(result.error || null);
    setLoading(false);
  }, [apiBaseUrl, crmApiKey]);

  useEffect(() => { void refresh(); }, [refresh]);

  const pendingExtra = useMemo(() => approvals.reduce((sum, item) => sum + item.requested_extra_sec, 0), [approvals]);

  const resolveApproval = async (item: ApprovalRecord, approvedExtraSec: number, actionLabel: string, denyExcess = false) => {
    if (busyId !== null) return;
    const capped = Math.max(0, Math.min(Math.floor(approvedExtraSec), item.requested_extra_sec));
    setBusyId(item.id);
    setNotice(null);
    setError(null);
    try {
      await crmRequest(apiBaseUrl, crmApiKey, denyExcess ? `/api/crm/deny-extension/${item.id}` : `/api/crm/approve-extension/${item.id}`, {
        method: "POST",
        body: JSON.stringify(denyExcess
          ? { cap_extra_sec: capped, controller_notes: actionLabel }
          : { approved_extra_sec: capped, controller_notes: actionLabel }),
      });
      setApprovals((current) => current.filter((approval) => approval.id !== item.id));
      setNotice(`Train ${item.train_no}: ${actionLabel.toLowerCase()} submitted. Ops and cab displays are notified by the backend.`);
      setDemo(false);
    } catch (requestError) {
      // Demo mode remains interactive, but its local actions are never represented as backend approvals.
      setApprovals((current) => current.filter((approval) => approval.id !== item.id));
      setDemo(true);
      setNotice(`DEMO ACTION ONLY — Train ${item.train_no}: ${actionLabel}. No backend decision was written.`);
      setError(requestError instanceof Error ? requestError.message : "Backend request failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">Control room / live queue</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl">Section Controller Console</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">Review extensions beyond the automatic limit, assess platform headway, and publish a controlled dwell decision.</p>
        </div>
        <button onClick={() => void refresh()} disabled={loading} className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-bold text-slate-200 transition hover:border-cyan-500 hover:text-cyan-300 disabled:opacity-50">{loading ? "Refreshing…" : "↻ Refresh approvals"}</button>
      </div>

      {demo && <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"><span className="font-black">DEMO DATA</span> · CRM API is unavailable or not authorized. Sample approvals are shown; actions are local simulations only.</div>}
      {error && <div className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-xs text-slate-400">Backend detail: {error}</div>}
      {notice && <div role="status" className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">{notice}</div>}

      <div className="grid gap-3 sm:grid-cols-3">
        <Metric label="Pending approvals" value={String(approvals.length)} detail="Awaiting Section Controller" tone="cyan" />
        <Metric label="Requested extra dwell" value={secondsLabel(pendingExtra)} detail="Across the visible queue" tone="amber" />
        <Metric label="Auto-extension threshold" value="+120 sec" detail="Beyond this requires review" tone="slate" />
      </div>

      <div className="space-y-4">
        {loading && approvals.length === 0 ? <Skeleton /> : approvals.length === 0 ? (
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-8 text-center">
            <div className="text-3xl">✓</div><h2 className="mt-2 text-lg font-bold text-emerald-300">No pending extension approvals</h2><p className="mt-1 text-sm text-slate-400">The controller queue is clear.</p>
          </div>
        ) : approvals.map((item) => (
          <article key={item.id} className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80 shadow-xl shadow-black/10">
            <div className="flex flex-col gap-3 border-b border-slate-800 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2"><span className="text-xl font-black text-white">Train {item.train_no}</span><span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-300">Pending approval</span></div>
                <p className="mt-1 text-sm text-slate-400">{item.station_code} · Platform {item.platform_no ?? "—"} · Decision #{item.id}</p>
              </div>
              <div className="text-left sm:text-right"><p className="text-xs uppercase tracking-widest text-slate-500">Requested extension</p><p className="text-2xl font-black tabular-nums text-amber-300">+{secondsLabel(item.requested_extra_sec)}</p></div>
            </div>
            <div className="grid gap-4 p-5 md:grid-cols-[1fr_1fr]">
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <Info label="Bottleneck coach" value={item.bottleneck_coach} strong />
                  <Info label="Recommended halt" value={secondsLabel(item.recommended_dwell_sec)} />
                  <Info label="Scheduled departure" value={formatClock(item.scheduled_departure)} />
                  <Info label="Target departure" value={formatClock(item.actual_target_departure)} strong />
                </div>
                {item.headway_conflict ? (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3">
                    <div className="flex items-center gap-2 text-sm font-black text-rose-300"><span className="animate-pulse">●</span> Downstream headway / platform conflict</div>
                    <p className="mt-1 text-xs leading-relaxed text-rose-100/80">Train {item.conflict_train_no || "another scheduled service"} is listed on Platform {item.platform_no ?? "—"} at {formatClock(item.conflict_departure)}{item.conflict_minutes != null ? ` — ${item.conflict_minutes} min from target.` : "."} Verify the live block and platform plan before approving.</p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3"><p className="text-sm font-bold text-emerald-300">No scheduled same-platform conflict detected</p><p className="mt-1 text-xs text-slate-400">This is a timetable screen, not a live signalling or route-lock clearance.</p></div>
                )}
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <h3 className="text-sm font-black text-white">Controller action</h3>
                <p className="mt-1 text-xs text-slate-500">Actions update the dwell decision and publish the new status through the backend.</p>
                <div className="mt-4 grid gap-2">
                  <button disabled={busyId !== null} onClick={() => void resolveApproval(item, item.requested_extra_sec, "Approved full requested extension")} className="rounded-lg bg-emerald-500 px-3 py-2.5 text-sm font-black text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50">{busyId === item.id ? "Submitting…" : `Approve full +${item.requested_extra_sec}s`}</button>
                  <div className="rounded-lg border border-slate-700 p-3">
                    <label htmlFor={`cap-${item.id}`} className="text-xs font-bold text-slate-300">Cap extension (seconds)</label>
                    <div className="mt-2 flex gap-2"><input id={`cap-${item.id}`} type="number" min={0} max={item.requested_extra_sec} step={1} value={capValues[item.id] ?? String(Math.min(90, item.requested_extra_sec))} onChange={(event) => setCapValues((current) => ({ ...current, [item.id]: event.target.value }))} className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-bold text-white outline-none focus:border-cyan-400" /><button disabled={busyId !== null} onClick={() => { const raw = Number(capValues[item.id] ?? Math.min(90, item.requested_extra_sec)); if (!Number.isFinite(raw) || raw < 0 || raw > item.requested_extra_sec) { setError(`Cap must be between 0 and ${item.requested_extra_sec} seconds.`); return; } void resolveApproval(item, raw, `Capped extension at +${Math.floor(raw)} seconds`); }} className="rounded-lg border border-cyan-500/50 bg-cyan-500/10 px-3 py-2 text-xs font-black text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50">Apply cap</button></div>
                    <p className="mt-1 text-[10px] text-slate-500">Must be between 0 and the requested +{item.requested_extra_sec}s.</p>
                  </div>
                  <button disabled={busyId !== null} onClick={() => void resolveApproval(item, Math.min(120, item.requested_extra_sec), "Denied extension above +120 second automatic cap", true)} className="rounded-lg border border-rose-500/40 bg-rose-500/5 px-3 py-2.5 text-sm font-bold text-rose-300 transition hover:bg-rose-500/10 disabled:opacity-50">Deny excess — retain +120s cap</button>
                </div>
              </div>
            </div>
          </article>
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-slate-500">Operational boundary: conflict indicators are timetable-based warnings only. They do not verify track occupancy, signalling aspects, route locking, or movement authority.</p>
    </section>
  );
}

function Metric({ label, value, detail, tone }: { label: string; value: string; detail: string; tone: "cyan" | "amber" | "slate" }) {
  const color = tone === "cyan" ? "text-cyan-300" : tone === "amber" ? "text-amber-300" : "text-white";
  return <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">{label}</p><p className={`mt-2 text-2xl font-black tabular-nums ${color}`}>{value}</p><p className="mt-1 text-xs text-slate-500">{detail}</p></div>;
}

function Info({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</p><p className={`mt-1 text-sm ${strong ? "font-black text-cyan-200" : "font-semibold text-slate-200"}`}>{value}</p></div>;
}

function Skeleton() { return <div className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900 p-8 text-sm text-slate-500">Loading controller queue…</div>; }
