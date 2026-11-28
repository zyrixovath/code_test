import React, { useState } from "react";
import StationMasterView from "./pages/StationMasterView";
import LocoPilotCabView from "./pages/LocoPilotCabView";
import CRMLayout from "./components/CRMLayout";

type View = "station" | "cab" | "crm";

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";
const opsKey = import.meta.env.VITE_OPS_API_KEY || "";
const cabKey = import.meta.env.VITE_CAB_API_KEY || "";
const crmKey = import.meta.env.VITE_CRM_API_KEY || "";
const stationMasterKey = import.meta.env.VITE_STATION_MASTER_API_KEY || "";
const guardKey = import.meta.env.VITE_GUARD_API_KEY || "";
const stationCode = import.meta.env.VITE_STATION_CODE || "TST";
const trainNo = import.meta.env.VITE_TRAIN_NO || "TEST12951";

export default function App() {
  const [view, setView] = useState<View>("station");
  return (
    <div className="min-h-screen bg-slate-950">
      <nav className="sticky top-0 z-40 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/95 px-4 py-3 backdrop-blur sm:px-6">
        <span className="text-xs font-black uppercase tracking-[0.16em] text-slate-300">Integrated Dynamic Dwell System</span>
        <div className="flex flex-wrap rounded-lg border border-slate-700 bg-slate-900 p-1">
          <button onClick={() => setView("station")} className={`rounded-md px-3 py-2 text-xs font-bold transition ${view === "station" ? "bg-cyan-400 text-slate-950" : "text-slate-300 hover:text-white"}`}>Station Master</button>
          <button onClick={() => setView("cab")} className={`rounded-md px-3 py-2 text-xs font-bold transition ${view === "cab" ? "bg-cyan-400 text-slate-950" : "text-slate-300 hover:text-white"}`}>Loco Pilot Cab</button>
          <button onClick={() => setView("crm")} className={`rounded-md px-3 py-2 text-xs font-bold transition ${view === "crm" ? "bg-cyan-400 text-slate-950" : "text-slate-300 hover:text-white"}`}>Operations CRM</button>
        </div>
      </nav>
      {view === "station" ? (
        <StationMasterView
          stationCode={stationCode}
          stationName="Demo Test Station"
          apiBaseUrl={apiBaseUrl}
          wsBaseUrl={apiBaseUrl}
          wsToken={opsKey}
          opsApiKey={opsKey}
          stationMasterApiKey={stationMasterKey}
          guardApiKey={guardKey}
        />
      ) : view === "cab" ? (
        <LocoPilotCabView
          trainNo={trainNo}
          apiBaseUrl={apiBaseUrl}
          wsBaseUrl={apiBaseUrl}
          cabToken={cabKey}
        />
      ) : (
        <CRMLayout apiBaseUrl={apiBaseUrl} crmApiKey={crmKey} />
      )}
    </div>
  );
}
