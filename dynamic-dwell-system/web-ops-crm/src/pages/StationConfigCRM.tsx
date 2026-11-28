import React, { useCallback, useEffect, useMemo, useState } from "react";
import { MOCK_STATIONS, type StationRecord, crmRequest, loadCrmData } from "../services/crmApi";

interface Props { apiBaseUrl: string; crmApiKey: string; }
type Preset = { label: string; value: number; description: string };
const PRESETS: Preset[] = [
  { label: "Normal", value: 1.2, description: "Baseline" },
  { label: "Weekend Rush", value: 1.5, description: "Elevated demand" },
  { label: "Festival Surge", value: 2.0, description: "Peak crowd estimate" },
];

export default function StationConfigCRM({ apiBaseUrl, crmApiKey }: Props) {
  const [stations, setStations] = useState<StationRecord[]>(MOCK_STATIONS);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<StationRecord | null>(null);
  const [floor, setFloor] = useState("120");
  const [multiplier, setMultiplier] = useState("1.2");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const result = await loadCrmData<StationRecord[]>(apiBaseUrl, crmApiKey, "/api/crm/stations", MOCK_STATIONS);
    setStations(result.data);
    setDemo(result.demo);
    setError(result.error || null);
    setLoading(false);
  }, [apiBaseUrl, crmApiKey]);
  useEffect(() => { void refresh(); }, [refresh]);

  const filtered = useMemo(() => stations.filter((station) => `${station.station_code} ${station.name}`.toLowerCase().includes(query.toLowerCase())), [stations, query]);

  const openEditor = (station: StationRecord) => {
    setSelected(station);
    setFloor(String(station.min_safety_dwell_sec));
    setMultiplier(String(station.unreserved_multiplier));
    setMessage(null);
    setError(null);
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;
    const floorValue = Number(floor);
    const multiplierValue = Number(multiplier);
    if (!Number.isInteger(floorValue) || floorValue < 120 || floorValue > 3600) {
      setError("Safety floor must be a whole number from 120 to 3,600 seconds. The 120-second hard minimum cannot be bypassed.");
      return;
    }
    if (!Number.isFinite(multiplierValue) || multiplierValue < 0.1 || multiplierValue > 10) {
      setError("Crowd multiplier must be between 0.1x and 10.0x.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await crmRequest<StationRecord>(apiBaseUrl, crmApiKey, `/api/crm/stations/${encodeURIComponent(selected.station_code)}`, {
        method: "PATCH",
        body: JSON.stringify({ min_safety_dwell_sec: floorValue, unreserved_multiplier: multiplierValue }),
      });
      setStations((current) => current.map((item) => item.station_code === updated.station_code ? { ...item, ...updated } : item));
      setDemo(false);
      setMessage(`${updated.station_code} rules saved to the backend.`);
      setSelected(null);
    } catch (requestError) {
      setStations((current) => current.map((item) => item.station_code === selected.station_code ? { ...item, min_safety_dwell_sec: floorValue, unreserved_multiplier: multiplierValue } : item));
      setDemo(true);
      setMessage(`DEMO ACTION ONLY — ${selected.station_code} values updated in this browser session; backend was not changed.`);
      setError(requestError instanceof Error ? requestError.message : "Backend request failed");
    } finally { setSaving(false); }
  };

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div><p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">Configuration / safety parameters</p><h1 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl">Station & Rule Tuning</h1><p className="mt-2 max-w-2xl text-sm text-slate-400">Manage station dwell floors and historical unreserved-class crowd multipliers.</p></div>
        <button onClick={() => void refresh()} disabled={loading} className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-bold text-slate-200 hover:border-cyan-500 disabled:opacity-50">{loading ? "Refreshing…" : "↻ Refresh stations"}</button>
      </div>
      {demo && <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"><b>DEMO DATA</b> · Station list is using local fallback records because the CRM API is unavailable.</div>}
      {error && !selected && <div className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-xs text-slate-400">{error}</div>}
      {message && <div role="status" className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">{message}</div>}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-lg font-bold text-white">Station rule directory</h2><p className="text-xs text-slate-500">{filtered.length} stations shown · Minimum dwell floor is enforced in this interface.</p></div><input aria-label="Search stations" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search code or station name…" className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-cyan-400 sm:max-w-xs" /></div>

      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80">
        <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="bg-slate-950/80 text-[10px] uppercase tracking-[0.16em] text-slate-500"><tr><th className="px-5 py-4">Station</th><th className="px-5 py-4">Safety floor</th><th className="px-5 py-4">Unreserved multiplier</th><th className="px-5 py-4">Platforms</th><th className="px-5 py-4 text-right">Action</th></tr></thead><tbody className="divide-y divide-slate-800">{filtered.map((station) => <tr key={station.station_code} className="transition hover:bg-white/[0.02]"><td className="px-5 py-4"><p className="font-black text-white">{station.name}</p><p className="mt-0.5 text-xs font-bold tracking-wider text-cyan-300">{station.station_code}</p></td><td className="px-5 py-4"><span className="font-bold tabular-nums text-emerald-300">{station.min_safety_dwell_sec}s</span><p className="text-[10px] text-slate-500">Hard floor ≥ 120s</p></td><td className="px-5 py-4"><span className="font-bold tabular-nums text-amber-300">{station.unreserved_multiplier.toFixed(2)}x</span></td><td className="px-5 py-4 text-slate-300">{station.platform_count ?? "—"}</td><td className="px-5 py-4 text-right"><button onClick={() => openEditor(station)} className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-black text-cyan-200 hover:bg-cyan-500/20">Edit rules</button></td></tr>)}{!loading && filtered.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-sm text-slate-500">No station matches that search.</td></tr>}</tbody></table></div>
      </div>

      {selected && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="station-edit-title"><form onSubmit={save} className="w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-950 p-5 shadow-2xl sm:p-6"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-widest text-cyan-400">Station configuration</p><h2 id="station-edit-title" className="mt-1 text-xl font-black text-white">{selected.name}</h2><p className="text-xs text-slate-500">{selected.station_code}</p></div><button type="button" onClick={() => setSelected(null)} aria-label="Close editor" className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800">✕</button></div>
        <div className="mt-5 space-y-4"><div><label htmlFor="safety-floor" className="text-sm font-bold text-slate-200">Minimum safety dwell (seconds)</label><input id="safety-floor" type="number" min={120} max={3600} step={1} value={floor} onChange={(event) => setFloor(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-lg font-black tabular-nums text-white outline-none focus:border-cyan-400" /><p className="mt-1 text-xs font-semibold text-emerald-300">Hard guardrail: 120 seconds minimum. Values below this are rejected.</p></div>
          <div><label className="text-sm font-bold text-slate-200" htmlFor="crowd-multiplier">Unreserved crowd multiplier</label><input id="crowd-multiplier" type="number" min={0.1} max={10} step={0.05} value={multiplier} onChange={(event) => setMultiplier(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-lg font-black tabular-nums text-white outline-none focus:border-cyan-400" /><div className="mt-3 grid grid-cols-3 gap-2">{PRESETS.map((preset) => <button key={preset.label} type="button" onClick={() => setMultiplier(preset.value.toFixed(1))} className={`rounded-xl border px-2 py-3 text-left transition ${Number(multiplier) === preset.value ? "border-cyan-400 bg-cyan-500/10" : "border-slate-700 bg-slate-900 hover:border-slate-500"}`}><span className="block text-xs font-black text-white">{preset.label}</span><span className="mt-1 block text-lg font-black text-amber-300">{preset.value.toFixed(1)}x</span><span className="block text-[9px] text-slate-500">{preset.description}</span></button>)}</div></div></div>
        {error && <p role="alert" className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">{error}</p>}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setSelected(null)} className="rounded-xl border border-slate-700 px-4 py-3 text-sm font-bold text-slate-300 hover:bg-slate-900">Cancel</button><button type="submit" disabled={saving} className="rounded-xl bg-cyan-400 px-5 py-3 text-sm font-black text-slate-950 hover:bg-cyan-300 disabled:opacity-50">{saving ? "Saving…" : "Save station rules"}</button></div>
      </form></div>}
    </section>
  );
}
