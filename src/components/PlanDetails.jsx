import { useRef } from "react";
import { Check, X, Lock } from "lucide-react";
import {usePlan} from "./planContext";
import { PLANS,quotePlan } from "../config/pricing";
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS } from "../utils/importExcel";

const features={
 start:["Boutique pequeña o tienda con un encargado.","Dueño y un vendedor básico, sin permisos avanzados",`Hasta ${PLANS.start.variants} variantes de talla y color con SKU automático`,"Inicio, inventario de piso, movimientos e historial","Comprobantes internos en PDF A4, 80 mm y 58 mm","Lector de códigos y Libro de Reclamaciones","Soporte estándar"],
 pro:["Tienda de ropa con vendedores y control de almacén.","Todo lo de Start",`Hasta ${PLANS.pro.variants} variantes de talla y color con SKU automático`,"El mismo SKU en inventario y almacén cuenta una vez","Plantillas de roles y permisos para ocultar costos y métricas o bloquear eliminaciones","Cajas de empleados e historial de turnos","Almacén con mapa de ubicaciones y plan de reposición","Proveedores, compras y devoluciones","Promociones por porcentaje, 2x1, 3x2, segunda unidad, combos y margen mínimo","Reservas con adelantos, importación y exportación de Excel","Impresora térmica directa y modo Equipo compartido","Soporte prioritario por WhatsApp"],
 max:["Tienda establecida con alto volumen y varios trabajadores.","Todo lo de Pro y variantes ilimitadas","Todos los roles y permisos granulares","Carga inicial asistida en Excel","Soporte prioritario directo por WhatsApp"]
};
export function PlanDetails({selected,onSelect}) {
 const {legacy,extra}=usePlan();
 return <div className="grid gap-3 md:grid-cols-3 text-left w-full">
  {Object.entries(PLANS).map(([id,p])=><article key={id} className={'p-4 rounded-2xl border flex flex-col gap-3 '+((selected||"pro")===id?'border-amber-400 bg-amber-500/5':'border-slate-700 bg-slate-800/50')}>
    <div className="flex flex-wrap gap-2 items-center justify-between"><h3 className="text-lg font-bold text-white">{p.name}</h3>{id==="pro"&&<span className="bg-amber-400 text-slate-950 text-xs px-2 py-1 font-bold rounded-full">Más popular</span>}</div>
    <p className="text-slate-300 text-xs min-h-8">{features[id][0]}</p>
    <p className="text-2xl text-white font-bold">S/ {quotePlan(id,false,legacy).price.toFixed(2)}<span className="text-xs text-slate-400"> / mes</span></p>
    {onSelect&&<button type="button" aria-pressed={selected===id} onClick={()=>onSelect(id)} className={'rounded-lg py-2 text-sm font-bold '+(selected===id?'bg-amber-400 text-slate-950':'border border-slate-600 text-white')}>{selected===id?'Seleccionado':'Elegir'} {p.name}</button>}
    <div className="text-xs text-emerald-300 font-semibold space-y-1"><p>Hasta {p.users} usuarios</p><p>SUNAT {id==="max"?"incluida":"opcional +S/ "+extra.toFixed(2)+"/mes"}</p></div>
    <ul className="space-y-2 text-xs leading-relaxed text-slate-300">{features[id].slice(1).map(line=><li key={line} className="flex gap-2"><Check size={14} className="mt-0.5 shrink-0 text-emerald-400"/>{line}</li>)}</ul>
    {id==="start"&&<p className="text-xs leading-relaxed text-slate-400 border-t border-slate-700 pt-3">Requieren Pro o Max el almacén, proveedores, promociones, reservas, Excel, reposición, impresión directa, equipo compartido, cajas de empleados e historial de turnos.</p>}
  </article>)}
 </div>;
}
export function PlanLink(){
 const dialog=useRef(null);
 return <><button type="button" aria-haspopup="dialog" onClick={()=>dialog.current.showModal()} className="font-semibold underline underline-offset-2 hover:text-amber-300">Ver planes y restricciones</button>
 <dialog ref={dialog} aria-label="Planes y restricciones" className="m-auto bg-slate-900 border border-slate-700 rounded-2xl text-left text-slate-100 font-normal w-[min(95vw,68rem)] max-h-[90dvh] overflow-y-auto backdrop:bg-black/70">
 <div className="sticky top-0 z-10 bg-slate-900 border-b border-slate-700 flex justify-between items-center px-5 py-3"><h2 className="font-bold text-lg">Planes y restricciones</h2><button type="button" aria-label="Cerrar" className="p-2" onClick={()=>dialog.current.close()}><X size={20}/></button></div>
 <div className="p-4 sm:p-6 space-y-4"><p className="text-sm text-amber-300">7 días de prueba gratis · Cada pago suma 30 días. Si cambias de plan, conservas el actual hasta que termine tu periodo. Sin prorrateo.</p>
 <PlanDetails/>
 <p className="text-xs text-slate-400">Por operación se admiten hasta {MAX_IMPORT_ROWS} filas y {MAX_IMPORT_BYTES/1048576} MB por Excel, 1,000 prendas por conteo y 200 líneas por venta. Abre un turno para vender.</p>
 <div className="text-right"><button type="button" onClick={()=>dialog.current.close()} className="rounded-lg bg-amber-500 px-4 py-2 font-semibold text-slate-950 text-sm">Entendido</button></div></div></dialog></>;
}
export function Upgrade({children}){
 return <div role="status" className="my-3 rounded-xl border border-amber-400/30 bg-amber-500/5 p-4 text-sm text-amber-200"><Lock size={15} className="inline mr-2"/>{children} <PlanLink/></div>;
}
