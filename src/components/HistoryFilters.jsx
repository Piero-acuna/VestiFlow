import {usePlan} from "./planContext";
import {Upgrade} from "./PlanDetails";
import { History, Download, RotateCcw, Search } from "lucide-react";
import { actorOf, methodOf, blankFilters } from "../utils/historyFilter";
import "./history.css";

export default function HistoryFilters({rows, filters, onChange, labels, onExport, count}) {
  const plan=usePlan();
  const set = (key,value) => onChange({...filters,[key]:value});
  const options = fn => [...new Set(rows.map(fn).filter(Boolean))].sort();
  const select = (key,title,items) => (
    <label className="hh-field">{title}
      <select aria-label={title} value={filters[key]} onChange={e=>set(key,e.target.value)}>
        <option value="">Todos</option>
        {[...new Set([...items,filters[key]].filter(Boolean))].map(x=><option key={x} value={x}>{key==="kind" ? (x==="cancel" ? "Anuladas" : labels[x] || x) : x}</option>)}
      </select>
    </label>
  );
  return <section className="hh">
    <header className="hh-row">
      <div className="flex gap-3 items-center"><span className="hh-icon"><History size={20}/></span>
        <div><h2>Historial general</h2><p className="text-xs text-slate-400">{plan.advanced?"Inventario · Almacén · Proveedores":"Inventario"}</p></div></div>
      {plan.advanced ? <button className="hh-primary" disabled={!count} onClick={onExport}><Download size={16}/>Descargar Excel</button> : <Upgrade>Exportar Excel requiere Pro o Max.</Upgrade>}
    </header>
    <div className="hh-panel hh-filters">
      <div className="hh-row">
        <div className="hh-period">{["Este mes","Hoy","Ayer","Últimos 7 días","Personalizado"].map(x=>
          <button key={x} aria-pressed={filters.period===x} onClick={()=>onChange({...filters,period:x,from:"",to:"",garment:""})}>{x==="Personalizado"?"Buscar por fecha o prenda":x}</button>)}</div>
        <button className="hh-link" onClick={()=>onChange(blankFilters)}><RotateCcw size={14}/>Limpiar filtros</button>
      </div>
      <p className="hh-note mt-2">{filters.period==="Personalizado"
        ? "Escribe una prenda para buscar en todos los meses. Elige una fecha para ver un día o dos para acotar el intervalo."
        : "Al iniciar cada mes se ocultan los movimientos anteriores. Puedes recuperarlos por fecha o nombre de la prenda."}</p>
      {filters.period==="Personalizado" && <>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-3">
          <label className="hh-field col-span-2 sm:col-span-1">Nombre de la prenda
            <input type="search" maxLength={100} placeholder="Ej. Vestido midi" value={filters.garment} onChange={e=>set("garment",e.target.value)}/>
          </label>
          {["from","to"].map(key=><label className="hh-field" key={key}>{key==="from"?"Desde":"Hasta"}
            <input type="date" value={filters[key]} onChange={e=>set(key,e.target.value)}/></label>)}
        </div>
        {filters.from && filters.to && filters.from > filters.to && <p role="alert" className="hh-note mt-2">La fecha inicial debe ser anterior o igual a la final.</p>}
      </>}
      <div className="hh-controls">
        <label className="hh-field col-span-2 lg:col-span-1">Filtrar resultados
          <span className="relative block"><Search size={16} className="absolute left-3 top-3 text-slate-400"/>
          <input type="search" style={{paddingLeft:36}} placeholder="Prenda, SKU, cliente, reserva o promoción" value={filters.search} onChange={e=>set("search",e.target.value)}/></span>
        </label>
        {select("source","Fuente", plan.advanced ? ["Inventario","Almacén","Proveedores"] : ["Inventario"])}
        {select("kind","Operación",[...options(t=>t.type),"venta","compra","devolucion_cliente","cancel"])}
        {select("method","Pago",options(methodOf))}
        {select("actor","Responsable",options(actorOf))}
      </div>
      <p role="status" className="text-xs text-slate-400 mt-3">{count} de {rows.length} registros cargados</p>
    </div>
  </section>;
}
