import {useState} from "react";
import {money} from "./core";
import {useQuote} from "./useQuote";

export function PromoCheck({company,products,revision}){
  const [rows,setRows]=useState([{id:"",qty:"2"}]);
  const change=(i,patch)=>setRows(list=>list.map((r,j)=>i===j?{...r,...patch}:r));
  const valid=rows.every(r=>r.id && Number.isInteger(+r.qty) && +r.qty>0 && +r.qty<=1000000);
  const cart=valid?rows.map(r=>({id:r.id,qty:+r.qty})):[];
  const {quote,error}=useQuote(company,cart,{revision,simulate:true});
  return <div className="box">
    <h3>Probar promociones</h3>
    <p className="hint mb-3">Combina prendas y cantidades para comprobar el precio actual. La prueba no registra ventas ni consume stock o usos.</p>
    {rows.map((row,i)=><div className="fields mb-3" key={i}>
      <label>Prenda de prueba {i+1}<select value={row.id} onChange={e=>change(i,{id:e.target.value})}>
        <option value="">Elige una variante</option>
        {products.map(p=><option key={p.id} value={p.id} disabled={rows.some((r,j)=>i!==j && r.id===p.id)}>{p.name} · {p.sku}</option>)}
      </select></label>
      <label>Unidades de prueba {i+1}<input type="number" min="1" max="1000000" step="1" value={row.qty} onChange={e=>change(i,{qty:e.target.value})}/></label>
      {rows.length>1 && <button type="button" onClick={()=>setRows(rows.filter((_,j)=>i!==j))}>Quitar prenda {i+1}</button>}
    </div>)}
    <button type="button" disabled={!valid || rows.length>=Math.min(200,products.length)} onClick={()=>setRows([...rows,{id:"",qty:"1"}])}>+ Agregar otra prenda</button>
    {rows.some(r=>r.id) && <p role="status" className="mt-3 text-sm">{!valid?"Elige cada variante e indica cantidades enteras positivas.":error || (quote?
      <><span>Antes {money(quote.gross)} · </span>{quote.discount>0?
        <strong className="text-emerald-300">{quote.promo} · Ahorras {money(quote.discount)}</strong>:
        <span className="text-amber-300">Sin descuento. {quote.hint || "Revisa las fechas, el horario, los filtros y la compra mínima."}</span>}
        <b> · Total {money(quote.total)}</b></>:"Consultando…")}</p>}
  </div>;
}
