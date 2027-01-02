import {linePromotion} from "./historyFilter.js";
const lima = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Lima"});
export const limaDay = time => lima.format(time);
const iso = d=>d.toISOString().slice(0,10);
const utc = (y,m,d)=>new Date(Date.UTC(y,m-1,d));
export function anniversary(date, months){
  const [y,m,d]=date.split("-").map(Number);
  return iso(utc(y,m+months,Math.min(d,utc(y,m+months+1,0).getUTCDate())));
}
// La fecha límite se incluye. El último día del mes cubre todos los vencimientos cortos.
export function firstVisible(today, months){
  const [y,m,d]=today.split("-").map(Number);
  const last=d===utc(y,m+1,0).getUTCDate();
  return iso(last?utc(y,m-months+1,1):utc(y,m-months,Math.min(d+1,utc(y,m-months+1,0).getUTCDate()+1)));
}
export const midnight = date => date+"T00:00:00-05:00";
export function windowDates(today){
  return {from:midnight(firstVisible(today,6)),until:midnight(firstVisible(today,5))};
}
const value = v => {
  const s=String(v??"");
  const safe=typeof v==="string" && /^[\s]*[=+@-]/.test(s) ? "'"+s : s;
  return '"'+safe.replaceAll('"','""')+'"';
};
const clock=new Intl.DateTimeFormat("es-PE",{timeZone:"America/Lima",hourCycle:"h23",hour:"2-digit",minute:"2-digit"});
export function movementTime(row){
  const time=String(row.time??"").trim();
  const stamp=row.createdAt ?? row.created_at;
  // Las devoluciones antiguas podían guardar la hora UTC junto con la fecha de Lima.
  if(row.type==="devolucion_cliente" && stamp && Number.isFinite(Date.parse(stamp))){
    const created=new Date(stamp);
    if(time.slice(0,5)===created.toISOString().slice(11,16) && (!row.date || row.date===limaDay(created))) return clock.format(created);
  }
  if(time) return /^([01]\d|2[0-3]):[0-5]\d(:\d\d(\.\d+)?)?$/.test(time)?time.slice(0,5):time;
  return stamp && Number.isFinite(Date.parse(stamp)) ? clock.format(new Date(stamp)) : "";
}
export function movementLabel(row){
  const stamp=row.createdAt ?? row.created_at;
  const day=row.date || (stamp && Number.isFinite(Date.parse(stamp)) ? limaDay(new Date(stamp)) : "");
  const date=/^\d{4}-\d{2}-\d{2}$/.test(day) ? day.split("-").reverse().join("/") : day;
  return [date,movementTime(row)].filter(Boolean).join(" · ") || "—";
}
export function salesCsv(rows){
  return "\ufeff"+[["Registro","Fecha","Hora","Tipo","SKU","Prenda","Cantidad","Precio unitario","Descuento","Total (S/)","Pago","Promoción","Reserva","Ticket","ID","Estado"],
    ...rows.map(r=>[limaDay(new Date(r.created_at)),r.date,movementTime(r),
      ({venta:"Venta",compra:"Compra",devolucion_cliente:"Devolución",venta_proveedor:"Venta a proveedor"})[r.type]||r.type,
      r.sku,r.product,r.qty,r.unit_price,r.discount_amount,r.total,r.payment_method,linePromotion(r),r.is_reservation?"Sí":"",r.ticket_id,r.id,r.status])
  ].map(line=>line.map(value).join(";")).join("\r\n");
}
export async function readSales(client,company,table,from,until,notice=false){
  const rows=[];
  let expected;
  for(let start=0;;start+=500){
    let q=client.from(table).select(notice?"created_at":"*",notice?{}:{count:"exact"})
      .eq("company_id",company).gte("created_at",from).lt("created_at",until);
    if(table==="vf_read_transactions") q=q.in("type",["venta","compra","devolucion_cliente"]);
    const {data,error,count}=await q.order("created_at").order("id").range(start,notice?0:start+499);
    if(error || !data) throw Error("Lectura incompleta");
    if(notice) return data;
    if(start===0) expected=count;
    if(!Number.isInteger(expected)||expected!==count) throw Error("Cambió el historial");
    rows.push(...data.map(r=>table==="vf_read_supplier_sales"?{...r,type:"venta_proveedor"}:r));
    if(rows.length===expected && new Set(rows.map(r=>r.id)).size===expected) return rows;
    if(data.length<500 || rows.length>=expected) throw Error("Historial incompleto");
  }
}
