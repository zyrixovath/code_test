import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  type IncidentFilter,
  type IncidentRecord,
  type IncidentType,
  MOCK_INCIDENTS,
  crmRequest,
  formatDateTime,
  loadCrmData,
} from "../services/crmApi";

interface Props { apiBaseUrl: string; crmApiKey: string; }
const TYPES: IncidentType[] = ["CHAIN_PULL", "OVERCROWDING", "MISSED_BOARDING", "TRACK_CONFLICT"];

export default function IncidentLogCRM({ apiBaseUrl, crmApiKey }: Props) {
  const [incidents, setIncidents] = useState<IncidentRecord[]>(MOCK_INCIDENTS);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [issueFilter, setIssueFilter] = useState<IncidentFilter>("ALL");
  const [resolvedFilter, setResolvedFilter] = useState("OPEN");
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ train_no: "12951", station_code: "TST", coach_no: "B3", issue_type: "OVERCROWDING" as IncidentType, notes: "", resolved: false });

  const refresh = useCallback(async () => {
    setLoading(true);
    const result = await loadCrmData<IncidentRecord[]>(apiBaseUrl, crmApiKey, "/api/crm/incidents?limit=300", MOCK_INCIDENTS);
    setIncidents(result.data);
    setDemo(result.demo);
    setError(result.error || null);
    setLoading(false);
  }, [apiBaseUrl, crmApiKey]);
  useEffect(() => { void refresh(); }, [refresh]);

  const filtered = useMemo(() => incidents.filter((incident) => {
    const matchesType = issueFilter === "ALL" || incident.issue_type === issueFilter;
    const matchesResolved = resolvedFilter === "ALL" || (resolvedFilter === "OPEN" ? !incident.resolved : incident.resolved);
    const haystack = `${incident.train_no} ${incident.station_code} ${incident.coach_no} ${incident.notes}`.toLowerCase();
    return matchesType && matchesResolved && haystack.includes(search.toLowerCase());
  }), [incidents, issueFilter, resolvedFilter, search]);

  const openPriorityTickets = incidents.filter((incident) => !incident.resolved && (incident.issue_type === "CHAIN_PULL" || incident.issue_type === "OVERCROWDING")).length;
  const createIncident = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form.train_no.trim() || !form.station_code.trim() || !form.coach_no.trim()) {
      setError("Train number, station code and coach number are required.");
      return;
    }
    setSaving(true); setError(null); setMessage(null);
    const payload = { ...form, train_no: form.train_no.trim(), station_code: form.station_code.trim().toUpperCase(), coach_no: form.coach_no.trim().toUpperCase() };
    try {
      const created = await crmRequest<IncidentRecord>(apiBaseUrl, crmApiKey, "/api/crm/incidents", { method: "POST", body: JSON.stringify(payload) });
      setIncidents((current) => [created, ...current]);
      setDemo(false);
      setMessage(`Incident #${created.id} logged successfully.`);
    } catch (requestError) {
      const local: IncidentRecord = { ...payload, id: Math.max(9000, ...incidents.map((incident) => incident.id + 1)), created_at: new Date().toISOString() };
      setIncidents((current) => [local, ...current]);
      setDemo(true);
      setMessage(`DEMO ACTION ONLY — incident ${local.id} was added to this browser session; backend was not changed.`);
      setError(requestError instanceof Error ? requestError.message : "Backend request failed");
    } finally { setSaving(false); setShowForm(false); }
  };

  const markResolved = async (incident: IncidentRecord) => {
    if (busyId !== null || incident.resolved) return;
    setBusyId(incident.id); setError(null); setMessage(null);
    try {
      const updated = await crmRequest<IncidentRecord>(apiBaseUrl, crmApiKey, `/api/crm/incidents/${incident.id}`, { method: "PATCH", body: JSON.stringify({ resolved: true }) });
      setIncidents((current) => current.map((item) => item.id === incident.id ? updated : item));
      setDemo(false);
      setMessage(`Incident #${incident.id} marked resolved.`);
    } catch (requestError) {
      setIncidents((current) => current.map((item) => item.id === incident.id ? { ...item, resolved: true } : item));
      setDemo(true);
      setMessage(`DEMO ACTION ONLY — incident #${incident.id} marked resolved locally.`);
      setError(requestError instanceof Error ? requestError.message : "Backend request failed");
    } finally { setBusyId(null); }
  };

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">Passenger support / incident desk</p><h1 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl">Passenger Incident & Telemetry CRM</h1><p className="mt-2 max-w-2xl text-sm text-slate-400">Capture chain-pull, crowding, missed-boarding and track-conflict reports with traceable resolution status.</p></div><div className="flex gap-2"><button onClick={() => void refresh()} disabled={loading} className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-bold text-slate-200 hover:border-cyan-500 disabled:opacity-50">↻ Refresh</button><button onClick={() => { setShowForm(true); setError(null); }} className="rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-black text-slate-950 hover:bg-cyan-300">＋ Log incident</button></div></div>
      {demo && <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"><b>DEMO DATA</b> · Incident records are using local fallback data or local-only updates.</div>}
      {error && !showForm && <div className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-xs text-slate-400">Backend detail: {error}</div>}
      {message && <div role="status" className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">{message}</div>}

      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi title="Average delay recovered" value={demo ? "4.6 min" : "—"} note={demo ? "Illustrative demo metric" : "Outcome telemetry not stored by current API"} tone="cyan" />
        <Kpi title="Bottleneck incidents prevented" value={demo ? "12" : "—"} note={demo ? "Illustrative demo metric" : "Requires validated prevention events"} tone="emerald" />
        <Kpi title="Open chain-pull / overcrowding" value={String(openPriorityTickets)} note="Open tickets requiring follow-up" tone="amber" />
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-5"><div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between"><div><h2 className="text-lg font-bold text-white">Incident ticket register</h2><p className="text-xs text-slate-500">Filter by issue type, status, station, train or coach.</p></div><div className="grid gap-2 sm:grid-cols-3"><select aria-label="Filter issue type" value={issueFilter} onChange={(event) => setIssueFilter(event.target.value as IncidentFilter)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs font-bold text-slate-200"><option value="ALL">All issue types</option>{TYPES.map((type) => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}</select><select aria-label="Filter resolution status" value={resolvedFilter} onChange={(event) => setResolvedFilter(event.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs font-bold text-slate-200"><option value="OPEN">Open only</option><option value="RESOLVED">Resolved only</option><option value="ALL">All statuses</option></select><input aria-label="Search incidents" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Train / station / coach…" className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs text-white outline-none placeholder:text-slate-600 focus:border-cyan-400" /></div></div>
        <div className="mt-4 overflow-x-auto"><table className="min-w-[850px] w-full text-left text-sm"><thead className="border-y border-slate-800 text-[10px] uppercase tracking-[0.14em] text-slate-500"><tr><th className="px-3 py-3">Ticket / time</th><th className="px-3 py-3">Train / location</th><th className="px-3 py-3">Issue</th><th className="px-3 py-3">Notes</th><th className="px-3 py-3">Status</th><th className="px-3 py-3 text-right">Action</th></tr></thead><tbody className="divide-y divide-slate-800">{filtered.map((incident) => <tr key={incident.id} className="hover:bg-white/[0.02]"><td className="px-3 py-4"><p className="font-black text-white">#{incident.id}</p><p className="mt-1 text-[10px] text-slate-500">{formatDateTime(incident.created_at)}</p></td><td className="px-3 py-4"><p className="font-bold text-slate-200">{incident.train_no} · {incident.station_code}</p><p className="mt-1 text-xs text-cyan-300">Coach {incident.coach_no}</p></td><td className="px-3 py-4"><IssuePill type={incident.issue_type} /></td><td className="max-w-sm px-3 py-4 text-xs leading-relaxed text-slate-400">{incident.notes || "No notes supplied"}</td><td className="px-3 py-4"><span className={`rounded-full px-2.5 py-1 text-[10px] font-black uppercase ${incident.resolved ? "bg-emerald-500/10 text-emerald-300" : "bg-amber-500/10 text-amber-300"}`}>{incident.resolved ? "Resolved" : "Open"}</span></td><td className="px-3 py-4 text-right">{!incident.resolved && <button disabled={busyId !== null} onClick={() => void markResolved(incident)} className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-2.5 py-2 text-[10px] font-black text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50">{busyId === incident.id ? "Saving…" : "Mark resolved"}</button>}</td></tr>)}{!loading && filtered.length === 0 && <tr><td colSpan={6} className="px-3 py-10 text-center text-sm text-slate-500">No incidents match the selected filters.</td></tr>}</tbody></table></div>
        <div className="mt-3 flex items-center justify-between text-[10px] text-slate-500"><span>{filtered.length} of {incidents.length} tickets</span><span>{loading ? "Refreshing records…" : "Latest records first"}</span></div></div>

      {showForm && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="incident-form-title"><form onSubmit={createIncident} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-950 p-5 shadow-2xl sm:p-6"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-widest text-cyan-400">New support record</p><h2 id="incident-form-title" className="mt-1 text-xl font-black text-white">Log passenger / operations incident</h2></div><button type="button" onClick={() => setShowForm(false)} aria-label="Close form" className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800">✕</button></div>
        <div className="mt-5 grid gap-4 sm:grid-cols-3"><Field label="Train number"><input required maxLength={16} value={form.train_no} onChange={(event) => setForm({ ...form, train_no: event.target.value })} className="form-field" /></Field><Field label="Station code"><input required maxLength={16} value={form.station_code} onChange={(event) => setForm({ ...form, station_code: event.target.value })} className="form-field" /></Field><Field label="Coach number"><input required maxLength={16} value={form.coach_no} onChange={(event) => setForm({ ...form, coach_no: event.target.value })} placeholder="e.g. B3" className="form-field" /></Field><Field label="Issue type" wide><select value={form.issue_type} onChange={(event) => setForm({ ...form, issue_type: event.target.value as IncidentType })} className="form-field">{TYPES.map((type) => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}</select></Field><Field label="Resolution / incident notes" wide><textarea rows={4} maxLength={5000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="Record the reported issue, response, and relevant context…" className="form-field resize-y" /></Field></div>
        <label className="mt-4 flex cursor-pointer items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 p-3"><input type="checkbox" checked={form.resolved} onChange={(event) => setForm({ ...form, resolved: event.target.checked })} className="h-4 w-4 accent-cyan-400" /><span><span className="block text-sm font-bold text-slate-200">Mark resolved</span><span className="block text-xs text-slate-500">Use only when the issue has been verified as resolved.</span></span></label>
        {error && <p role="alert" className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">{error}</p>}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setShowForm(false)} className="rounded-xl border border-slate-700 px-4 py-3 text-sm font-bold text-slate-300 hover:bg-slate-900">Cancel</button><button type="submit" disabled={saving} className="rounded-xl bg-cyan-400 px-5 py-3 text-sm font-black text-slate-950 hover:bg-cyan-300 disabled:opacity-50">{saving ? "Submitting…" : "Create incident ticket"}</button></div>
      </form></div>}
    </section>
  );
}

function Kpi({ title, value, note, tone }: { title: string; value: string; note: string; tone: "cyan" | "emerald" | "amber" }) {
  const color = tone === "cyan" ? "text-cyan-300" : tone === "emerald" ? "text-emerald-300" : "text-amber-300";
  return <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4"><p className="text-[10px] font-bold uppercase tracking-[0.15em] text-slate-500">{title}</p><p className={`mt-2 text-2xl font-black tabular-nums ${color}`}>{value}</p><p className="mt-1 text-[10px] leading-relaxed text-slate-500">{note}</p></div>;
}
function IssuePill({ type }: { type: IncidentType }) {
  const color = type === "CHAIN_PULL" ? "border-rose-500/30 bg-rose-500/10 text-rose-300" : type === "OVERCROWDING" ? "border-amber-500/30 bg-amber-500/10 text-amber-300" : type === "TRACK_CONFLICT" ? "border-violet-500/30 bg-violet-500/10 text-violet-300" : "border-cyan-500/30 bg-cyan-500/10 text-cyan-300";
  return <span className={`rounded-full border px-2.5 py-1 text-[9px] font-black ${color}`}>{type.replaceAll("_", " ")}</span>;
}
function Field({ label, wide = false, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return <label className={wide ? "sm:col-span-3" : "sm:col-span-1"}><span className="text-xs font-bold text-slate-300">{label}</span><div className="mt-2">{children}</div></label>;
}
