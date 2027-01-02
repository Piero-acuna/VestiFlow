import { parseDate } from "./historyPeriods.js";

export const blankFilters = {period:"Este mes", garment:"", from:"", to:"", source:"", kind:"", method:"", actor:"", search:""};
export const actorOf = row => row.raw?.userName || row.raw?.createdBy || "";
export const methodOf = row => row.paymentMethod || row.raw?.paymentMethod || row.raw?.refundMethod || "";
export const negativeFlow = t => ["compra","ajuste_salida","devolucion_cliente"].includes(t.type);
const normalize = v => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();

export function dateWindow(f, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(today);
  const end = new Date(today);
  switch (f.period) {
    case "Hoy": break;
    case "Ayer": start.setDate(start.getDate()-1); end.setDate(end.getDate()-1); break;
    case "Últimos 7 días": start.setDate(start.getDate()-6); break;
    case "Este mes": start.setDate(1); break;
    case "Personalizado":
      if(!f.from && !f.to && !f.garment?.trim()){start.setDate(1);break;}
      return [parseDate(f.from || f.to),parseDate(f.to || f.from)];
    default: return [null,null];
  }
  return [start,end];
}

export function linePromotion(row){
  const discount=row?.discountAmount ?? row?.discount_amount;
  if(discount!=null && !(Number(discount)>0)) return "";
  return row?.promotionName || row?.promotion_name || "";
}

export function saleLabels(raw){
  if(raw?.type!=="venta") return [];
  const labels=[];
  const name=linePromotion(raw);
  const discounted=raw.discountAmount==null || Number(raw.discountAmount)>0;
  if(discounted && (raw.hasPromotion ?? (name && name!=="Manual"))){
    labels.push("Promoción · "+(name || "Aplicada"));
  }else if(name==="Manual"){
    labels.push("Descuento manual");
  }
  if(raw.isReservation ?? (Number(raw.paymentSplit?.["Saldo aplicado"])>0 || raw.paymentMethod==="Saldo aplicado")) labels.push("Reserva");
  return labels;
}

export function filterHistory(rows, filters, now = new Date()) {
  const f = {...blankFilters,...filters,period:filters.period || "Todo"};
  const [start,end] = dateWindow(f,now);
  const q = normalize(f.search);
  const garment = normalize(f.garment);
  return rows.filter(t => {
    if (garment && !normalize(t.product).includes(garment)) return false;
    if (f.source && f.source !== t.source) return false;
    if (f.kind && (f.kind === "cancel" ? t.status !== "Cancelado" : t.type !== f.kind)) return false;
    if (f.actor && f.actor !== actorOf(t)) return false;
    if (f.method && f.method !== methodOf(t)) return false;
    if (start || end) {
      const d = parseDate(t.date) || parseDate(t.raw?.createdAt);
      if (!d) return false;
      d.setHours(0,0,0,0);
      if ((start && d < start) || (end && d > end)) return false;
    }
    return !q || [t.product,t.sku,t.description,t.party,t.note,actorOf(t),t.raw?.receiptNumber,...saleLabels(t.raw)]
      .some(v => normalize(v).includes(q));
  });
}
