import "./history.css";
import {useState} from "react";

const initial = {garment:"",from:"",to:""};

export default function HistorySearch({filters, onApply, datesOnly=false, onClear}) {
  const [draft,setDraft]=useState(()=>({...initial, ...filters}));
  const field=key=>({value:draft[key],onChange:e=>setDraft({...draft,[key]:e.target.value})});
  const garment=draft.garment.trim();
  const invalid=draft.from && draft.to && draft.from>draft.to;
  const ready=!invalid && !garment.includes("*") && (draft.from || draft.to || garment);
  const pending=["garment","from","to"].some(k=>draft[k]!==filters[k]);
  function apply(e){
    e.preventDefault();
    if(!ready) return;
    const values={garment,from:draft.from,to:draft.to};
    setDraft(values);
    onApply(values);
  }
  return <form onSubmit={apply} className="mt-3 space-y-2">
    <div className={datesOnly?"grid grid-cols-2 gap-3":"grid grid-cols-2 sm:grid-cols-3 gap-3"}>
      {!datesOnly && <label className="hh-field col-span-2 sm:col-span-1">Nombre de la prenda
        <input type="search" maxLength={100} placeholder="Ej. Vestido midi" {...field("garment")}/>
      </label>}
      {["from","to"].map(k=><label className="hh-field min-w-0" key={k}>{k==="from"?"Desde":"Hasta"}
        <input type="date" {...field(k)}/></label>)}
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <button type="submit" className="hh-primary" disabled={!ready}>Buscar</button>
      {onClear && <button type="button" className="hh-link" onClick={()=>{setDraft(initial);onClear();}}>Limpiar filtros</button>}
    </div>
    {garment.includes("*") ? <p role="alert" className="text-sm text-rose-300">Escribe el nombre sin asteriscos.</p> : invalid ? <p role="alert" className="text-sm text-rose-300">La fecha inicial debe ser anterior o igual a la final.</p> :
      <p className="text-xs text-slate-300">{pending ? "Pulsa Buscar para aplicar los cambios." :
        !ready ? "Este mes · Elige una fecha para ver un día o dos para consultar un intervalo." :
        filters.from || filters.to ? "Consulta por fecha · Se incluyen los días seleccionados." : "Resultados de todos los meses."}
        {!datesOnly && !ready && " Para buscar en todos los meses escribe solo el nombre de la prenda."}</p>}
  </form>;
}
