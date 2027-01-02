import {useEffect,useState} from "react";
import {supabase} from "../lib/supabaseClient";
import {anniversary,limaDay,windowDates,readSales,salesCsv} from "../utils/historyRetention";
export default function HistoryReminder({company,advanced,showAlways}){
  const [today,update]=useState(()=>limaDay(new Date()));
  const [first,setFirst]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    const tick=()=>update(limaDay(new Date()));
    const interval=setInterval(tick,60000);
    window.addEventListener("focus",tick);
    return ()=>{clearInterval(interval);window.removeEventListener("focus",tick);};
  },[]);
  useEffect(()=>{
    // El panel de inicio conserva el aviso. En Movimientos solo se consulta al descargar.
    if(showAlways) return;
    let active=true;
    const {from,until}=windowDates(today);
    const tables=["vf_read_transactions",...(advanced?["vf_read_supplier_sales"]:[])];
    Promise.all(tables.map(t=>readSales(supabase,company,t,from,until,true))).then(groups=>{
      if(active) setFirst(groups.flat().map(r=>limaDay(new Date(r.created_at))).sort()[0]||"");
    }).catch(()=>{if(active)setFirst("error");});
    return ()=>{active=false;};
  },[company,today,advanced,showAlways]);
  async function download(){
    setBusy(true);
    setError("");
    try{
      const {from}=windowDates(today);
      const until=new Date().toISOString();
      const tables=["vf_read_transactions",...(advanced?["vf_read_supplier_sales"]:[])];
      const rows=(await Promise.all(tables.map(t=>readSales(supabase,company,t,from,until)))).flat();
      if(!rows.length){setError("No hay operaciones en el periodo.");return;}
      rows.sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
      const href=URL.createObjectURL(new Blob([salesCsv(rows)],{type:"text/csv;charset=utf-8"}));
      const a=document.createElement("a");
      a.href=href;a.download="VestiFlow_ventas_compras_"+today+".csv";a.click();
      setTimeout(()=>URL.revokeObjectURL(href),30000);
    }catch{setError("No se pudo completar la descarga. Vuelve a intentarlo.");}
    finally{setBusy(false);}
  }
  if(!first && !showAlways) return null;
  return <aside className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/5 p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-64">
        <strong className="text-amber-300">{first==="error"?"No se pudo comprobar la antigüedad de los movimientos.":first?
          "El CSV de seis meses cambia el "+anniversary(first,6).split("-").reverse().join("/"):"Descarga de los últimos seis meses"}</strong>
        <p className="mt-1 text-slate-300">{first && first!=="error" && "Descarga los movimientos de hace cinco meses antes de que salgan del CSV. "}
          El CSV incluye los últimos seis meses de registros sin filtros. Las operaciones anteriores siguen disponibles en Buscar por fecha o prenda.</p>
      </div>
      <button className="rounded-lg bg-amber-500 px-4 py-2 font-bold text-slate-950 disabled:opacity-60" disabled={busy} onClick={download}>{busy?"Preparando…":"Descargar movimientos CSV"}</button>
    </div>
    {error && <p role="alert" className="mt-2 text-rose-300">{error}</p>}
  </aside>;
}
