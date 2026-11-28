import React, { useCallback, useEffect, useState } from "react";
import SectionControllerCRM from "../pages/SectionControllerCRM";
import StationConfigCRM from "../pages/StationConfigCRM";
import IncidentLogCRM from "../pages/IncidentLogCRM";
import { type ApprovalRecord, MOCK_APPROVALS, loadCrmData } from "../services/crmApi";

interface Props { apiBaseUrl: string; crmApiKey: string; }
type CrmPage = "approvals" | "stations" | "incidents";
type Health = "checking" | "online" | "offline";

const NAV_ITEMS: { id: CrmPage; label: string; description: string; icon: string }[] = [
  { id: "approvals", label: "Section Controller Console", description: "Track slot & extension approvals", icon: "⇄" },
  { id: "stations", label: "Station & Rule Tuning", description: "Safety floors & crowd multipliers", icon: "⚙" },
  { id: "incidents", label: "Passenger Incident & Telemetry CRM", description: "Chain-pull, crowding & accuracy logs", icon: "▤" },
];

export default function CRMLayout({ apiBaseUrl, crmApiKey }: Props) {
  const [page, setPage] = useState<CrmPage>("approvals");
  const [pendingCount, setPendingCount] = useState(MOCK_APPROVALS.length);
  const [health, setHealth] = useState<Health>("checking");
  const [isDemo, setIsDemo] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const response = await fetch(`${apiBaseUrl.replace(/\/$/, "")}/healthz`, { signal: AbortSignal.timeout(5_000) });
      if (!response.ok) throw new Error("Health check failed");
      setHealth("online");
    } catch { setHealth("offline"); }
    const result = await loadCrmData<ApprovalRecord[]>(apiBaseUrl, crmApiKey, "/api/crm/pending-approvals", MOCK_APPROVALS);
    setPendingCount(result.data.length);
    setIsDemo(result.demo);
    setLastChecked(new Date());
  }, [apiBaseUrl, crmApiKey]);

  useEffect(() => {
    void refreshStatus();
    const timer = window.setInterval(() => void refreshStatus(), 20_000);
    return () => window.clearInterval(timer);
  }, [refreshStatus]);

  const activeItem = NAV_ITEMS.find((item) => item.id === page)!;

  return (
    <div className="min-h-[calc(100vh-57px)] bg-slate-950 text-slate-100">
      <header className="sticky top-[57px] z-30 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div><p className="text-[10px] font-black uppercase tracking-[0.2em] text-cyan-400">Operations CRM / command workspace</p><p className="mt-0.5 text-sm font-bold text-white">{activeItem.label}</p></div>
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-2"><span className="h-2 w-2 animate-pulse rounded-full bg-amber-400"/><span className="text-xs font-bold text-amber-200">{pendingCount} pending</span></div>
            <div className={`flex items-center gap-2 rounded-full border px-3 py-2 ${health === "online" ? "border-emerald-500/30 bg-emerald-500/10" : health === "offline" ? "border-rose-500/30 bg-rose-500/10" : "border-slate-700 bg-slate-900"}`}><span className={`h-2 w-2 rounded-full ${health === "online" ? "bg-emerald-400" : health === "offline" ? "bg-rose-400" : "animate-pulse bg-slate-400"}`}/><span className="text-xs font-bold">{health === "online" ? "Backend online" : health === "offline" ? "Backend offline" : "Checking backend"}</span></div>
            <button onClick={() => void refreshStatus()} aria-label="Refresh CRM status" className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-slate-300 hover:border-cyan-500 hover:text-cyan-200">↻</button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1680px] lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="border-b border-slate-800 bg-slate-950 p-3 sm:p-4 lg:min-h-[calc(100vh-114px)] lg:border-b-0 lg:border-r lg:p-5">
          <div className="hidden px-3 pb-4 lg:block"><p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-600">Workspace navigation</p></div>
          <nav className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-1" aria-label="CRM sections">
            {NAV_ITEMS.map((item) => <button key={item.id} onClick={() => setPage(item.id)} aria-current={page === item.id ? "page" : undefined} className={`group flex items-center gap-3 rounded-xl border p-3 text-left transition ${page === item.id ? "border-cyan-500/40 bg-cyan-500/10 shadow-lg shadow-cyan-950/20" : "border-transparent bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900"}`}><span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-lg ${page === item.id ? "bg-cyan-400 text-slate-950" : "bg-slate-800 text-slate-400 group-hover:text-cyan-200"}`}>{item.icon}</span><span className="min-w-0"><span className={`block text-xs font-black ${page === item.id ? "text-cyan-200" : "text-slate-200"}`}>{item.label}</span><span className="mt-1 hidden text-[10px] leading-relaxed text-slate-500 sm:block">{item.description}</span></span>{item.id === "approvals" && pendingCount > 0 && <span className="ml-auto rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-black text-slate-950">{pendingCount}</span>}</button>)}
          </nav>
          <div className="mt-5 hidden rounded-xl border border-slate-800 bg-slate-900/60 p-3 lg:block"><p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Environment</p><p className="mt-2 flex items-center gap-2 text-xs font-bold text-slate-300"><span className={`h-2 w-2 rounded-full ${isDemo ? "bg-amber-400" : "bg-emerald-400"}`}/>{isDemo ? "Fallback / demo records" : "Live API data"}</p><p className="mt-2 text-[10px] text-slate-600">Last checked: {lastChecked ? lastChecked.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—"}</p></div>
        </aside>

        <main className="min-w-0 p-4 sm:p-6 lg:p-8">
          {page === "approvals" && <SectionControllerCRM apiBaseUrl={apiBaseUrl} crmApiKey={crmApiKey} />}
          {page === "stations" && <StationConfigCRM apiBaseUrl={apiBaseUrl} crmApiKey={crmApiKey} />}
          {page === "incidents" && <IncidentLogCRM apiBaseUrl={apiBaseUrl} crmApiKey={crmApiKey} />}
          <footer className="mt-10 border-t border-slate-800 pt-4 text-[10px] leading-relaxed text-slate-600">Decision-support CRM prototype. Timetable conflict checks are advisory and do not replace verified signalling, block-section, route-setting, or railway operating procedures.</footer>
        </main>
      </div>
    </div>
  );
}
