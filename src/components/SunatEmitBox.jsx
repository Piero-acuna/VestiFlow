import { useAuth } from "../contexts/AuthContext";
// Selector (antes de cobrar) y resultado (después) de la emisión electrónica SUNAT en la venta.
import { FileCheck2, Loader2, AlertTriangle, CheckCircle, FileText, RefreshCw } from "lucide-react";

import { useEffect, useRef, useState } from "react";
import {supabase} from "../lib/supabaseClient";
import { isDni, isRuc, issueDates, issueError } from "../utils/sunatValidation";

const inputCls = "w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-emerald-500/60";

/** Opciones previas a cobrar. `value` = { on, tipoDoc, numDoc, name, address }. */
export function SunatOptions({ value, onChange, retry = false }) {
  const {currentUser,userProfile}=useAuth();
  const companyId=userProfile?.companyId, actorId=currentUser?.uid;
  const [notice,setNotice]=useState("");
  const latest=useRef({value,onChange});
  useEffect(()=>{latest.current={value,onChange};},[value,onChange]);
  const {on,numDoc,tipoDoc,name}=value;
  const {today,min}=issueDates();
  const issueDate=value.issueDate ?? today;
  const error=issueError({...value,issueDate});
  const digits=tipoDoc==="01"?11:8;
  useEffect(()=>{
    setNotice("");
    if(!on || name || !(tipoDoc==="01"?isRuc(numDoc):isDni(numDoc))) return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try {
        setNotice("Consultando documento…");
        const {data}=await supabase.auth.getSession();
        if(!actorId || !companyId || data.session?.user?.id!==actorId) throw new Error("Sesión cambiada. Recarga la página.");
        const res=await fetch("/api/documento",{cache:"no-store",method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+data.session?.access_token},body:JSON.stringify({number:numDoc,companyId,actorId}),signal:controller.signal});
        const answer=await res.json();
        if(!res.ok) throw new Error(answer.error || (res.status===404?"Documento no encontrado.":"Consulta no disponible."));
        const current=latest.current;
        if(!controller.signal.aborted && current.value.numDoc===numDoc && current.value.tipoDoc===tipoDoc && !current.value.name) current.onChange({...current.value,name:answer.name,address:current.value.address || (tipoDoc==="01" ? answer.address : "") || ""});
      } catch(err){if(!controller.signal.aborted)setNotice((err.message || "Consulta no disponible.")+" Puedes ingresar el nombre manualmente.");}
    },350);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[on,numDoc,tipoDoc,name,actorId,companyId]);
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div className="mb-4 p-3 bg-emerald-500/5 border border-emerald-500/30 rounded-xl space-y-2">
      <label className="flex items-center gap-2 text-xs font-semibold text-emerald-300 cursor-pointer">
        <input type="checkbox" disabled={retry} checked={value.on} onChange={(e) => set({ on: e.target.checked })} className="accent-emerald-500" />
        <FileCheck2 size={13} />Emitir comprobante electrónico SUNAT
      </label>
      {value.on && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            {[{ id: "03", label: "Boleta" }, { id: "01", label: "Factura" }].map((o) => (
              <button key={o.id} aria-pressed={value.tipoDoc === o.id} type="button" onClick={() => o.id!==value.tipoDoc && set({ tipoDoc: o.id,numDoc:"",name:"",address:"" })}
                className={`py-1.5 rounded-lg text-[11px] font-semibold border ${value.tipoDoc === o.id ? "bg-emerald-500 border-emerald-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300"}`}>{o.label}</button>
            ))}
          </div>
          <label className="block text-xs text-slate-200">
            <span className="flex justify-between mb-1"><span>{tipoDoc==="01"?"RUC":"DNI"} del cliente (obligatorio)</span><span>{numDoc.length}/{digits}</span></span>
            <input className={inputCls} required inputMode="numeric" pattern={"[0-9]{"+digits+"}"} value={numDoc}
              onChange={e=>set({numDoc:e.target.value.trim(),name:"",address:""})}
              placeholder={digits+" dígitos"} />
          </label>
          <p className="text-xs text-slate-300">El comprobante usará la fecha de venta.</p>
          {(issueDate>today || (tipoDoc==="01" && issueDate<min)) && <p role="alert" className="text-xs text-amber-300">Revisa la fecha antes de cobrar. SUNAT puede rechazar el comprobante y la venta quedará registrada.</p>}
          {notice && <p role="status" className="text-xs text-slate-400">{notice}</p>}
          <input className={inputCls} maxLength={200} aria-label={value.tipoDoc==="01" ? "Razón social del cliente" : "Nombre del cliente"} value={value.name} onChange={(e) => set({ name: e.target.value })}
            placeholder={value.tipoDoc === "01" ? "Razón social del cliente" : "Nombre del cliente (opcional)"} />
          {value.tipoDoc === "01" && (
            <input className={inputCls} maxLength={250} aria-label="Dirección del cliente" value={value.address} onChange={(e) => set({ address: e.target.value })} placeholder="Dirección del cliente (opcional)" />
          )}
          {error && <p aria-live="polite" className="text-xs text-amber-300">{error}</p>}
        </div>
      )}
    </div>
  );
}

/** Resultado de la emisión (persiste hasta cerrarse; permite reintentar sin volver a vender). */
export function SunatResult({ state, onRetry, onPdf, onClose }) {
  if (!state) return null;
  const { status, result, busy } = state;
  if (status === "emitting") {
    return <div className="py-2 px-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-xs text-emerald-300 flex items-center gap-2"><Loader2 size={13} className="animate-spin" />Emitiendo comprobante a SUNAT…</div>;
  }
  const ok = result?.ok && result.document?.status === "accepted" && !!result.document.number;
  const doc = result?.document;
  if(result?.pending || doc?.status === "pending" || (result?.ok && !ok))return (
    <div role="status" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
      <b>Venta guardada · {doc?.number} Pendiente de confirmación. No vuelvas a cobrar.</b>
      <p>{result.error}</p>
      <button className="underline" onClick={onClose}>Cerrar</button>
    </div>
  );
  return (
    <div className={`py-2 px-3 rounded-lg text-xs border space-y-1.5 ${ok ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300" : "bg-red-500/10 border-red-500/30 text-red-300"}`}>
      <div className="flex items-start gap-2">
        {ok ? <CheckCircle size={13} className="flex-shrink-0 mt-0.5" /> : <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />}
        <div>
          {ok ? <b>{doc.number} aceptado por SUNAT</b> : <b>Venta guardada. No vuelvas a cobrar. No se pudo emitir el comprobante{doc?.number ? ` (${doc.number})` : ""}</b>}
          {!ok && <div>{result?.error || "Error desconocido."}</div>}
          {!ok && !result?.locked && !result?.retryable && <div className="opacity-80">Corrige los datos del cliente y reintenta.</div>}
          {ok && doc?.message && <div className="opacity-80">{doc.message}</div>}
          {ok && result.pdfError && <div className="text-amber-300">{result.pdfError} Vuelve a abrir el PDF sin repetir la venta.</div>}
        </div>
      </div>
      <div className="flex gap-2">
        {ok && <button onClick={onPdf} disabled={busy} className="flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-500 text-slate-900 font-semibold disabled:opacity-60"><FileText size={11} />Ver PDF</button>}
        {!ok && !result?.locked && <button onClick={onRetry} disabled={busy} className="flex items-center gap-1 px-2 py-1 rounded-md bg-red-500 text-white font-semibold disabled:opacity-60"><RefreshCw size={11} className={busy ? "animate-spin" : ""} />Reintentar</button>}
        <button onClick={onClose} className="px-2 py-1 rounded-md border border-slate-600 text-slate-300">Cerrar</button>
      </div>
    </div>
  );
}
