import {useState} from "react";
import {money} from "./core";
import {useQuote} from "./useQuote";
export function PromoCheck({company,products,revision,now}){
  const [id,select]=useState("");
  const [qty,count]=useState("2");
  const valid=id && Number.isInteger(+qty) && +qty>0 && +qty<=1000000;
  const {quote,error}=useQuote(company,valid?[{id,qty:+qty}]:[],{revision:[revision,Math.floor(now.getTime()/60000)]});
  return <div className="box">
    <h3>Probar promociones</h3>
    <p className="hint mb-3">Consulta el precio de una variante en este momento. No registra ventas ni consume stock o usos.</p>
    <div className="fields">
      <label>Prenda de prueba<select value={id} onChange={e=>select(e.target.value)}>
        <option value="">Elige una variante</option>
        {products.map(p=><option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}
      </select></label>
      <label>Unidades de prueba<input type="number" min="1" max="1000000" step="1" value={qty} onChange={e=>count(e.target.value)} /></label>
    </div>
    {id && <p role="status" className="mt-3 text-sm">{!valid?"Ingresa una cantidad entera válida.":error || (quote?
      <><span>Antes {money(quote.gross)} · </span>{quote.discount>0?
        <strong className="text-emerald-300">{quote.promo} · Ahorras {money(quote.discount)}</strong>:
        <span className="text-amber-300">Sin descuento. Revisa la cantidad, el horario, los filtros, el margen y el límite de usos.</span>}
        <b> · Total {money(quote.total)}</b></>:"Consultando…")}</p>}
  </div>;
}
