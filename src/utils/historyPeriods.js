import { calcGrossProfit, calcGlobalMarginPercent } from "./finance.js";

function dayKey(d) {
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-");
}

export function parseDate(value) {
  if (value == null || value === "") return null;
  const raw = typeof value.toDate === "function" ? value.toDate() : value;
  const text = String(raw).trim();
  const local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (local || iso) {
    const [, y, m, d] = iso || ["", local[3], local[2], local[1]];
    const date = new Date(+y, +m - 1, +d);
    return dayKey(date) === [+y, +m, +d].join("-") ? date : null;
  }
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Junta `chartHistory` en baldes de tiempo (día / semana / mes) y calcula
 * ingresos, egresos, ganancia y margen de cada balde. `periodsBack` decide
 * cuántos baldes se muestran (ej. últimos 14 días, últimas 8 semanas).
 */
// Lunes de la semana que contiene `d` — d.getDay() da 0=domingo..6=sábado.
// OJO con domingo (getDay()===0): "- getDay() + 1" da +1 día (el lunes de
// la semana SIGUIENTE) en vez de -6 (el lunes de ESTA semana, la que
// termina ese domingo) — por eso el caso 0 se trata aparte.
const mondayOf = (d) => {
  const day = d.getDay();
  const diffToMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(d);
  monday.setDate(d.getDate() - diffToMonday);
  return monday;
};

export function aggregateByPeriod(chartHistory, period, periodsBack, now = new Date()) {
  const buckets = {};

  const orderedKeys = [];

  for (let i = periodsBack - 1; i >= 0; i--) {
    let bucketDate, key, label;
    if (period === "daily") {
      bucketDate = new Date(now); bucketDate.setDate(now.getDate() - i);
      key = dayKey(bucketDate);
      label = bucketDate.toLocaleDateString("es-PE", { day: "2-digit", month: "short" });
    } else if (period === "weekly") {
      bucketDate = new Date(now); bucketDate.setDate(now.getDate() - i * 7);
      bucketDate = mondayOf(bucketDate);
      key = dayKey(bucketDate);
      label = `${bucketDate.getDate()}/${bucketDate.getMonth() + 1}`;
    } else {
      bucketDate = new Date(now.getFullYear(), now.getMonth() - i, 1);
      key = `${bucketDate.getFullYear()}-${String(bucketDate.getMonth() + 1).padStart(2, "0")}`;
      label = bucketDate.toLocaleDateString("es-PE", { month: "short", year: "2-digit" });
    }
    buckets[key] = { label, ingresos: 0, egresos: 0 };
    orderedKeys.push(key);
  }

  chartHistory.forEach(t => {
    if (t.status === "Cancelado" || t.amount == null) return; // movimiento sin valor monetario (entrada/salida/traslado/envío)
    const d = parseDate(t.date);
    if (!d) return;
    let key;
    if (period === "daily") {
      key = dayKey(d);
    } else if (period === "weekly") {
      key = dayKey(mondayOf(d));
    } else {
      key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    }
    if (!buckets[key]) return; // fuera del rango mostrado
    if (t.type === "venta" || t.type === "venta_proveedor") buckets[key].ingresos += t.amount || 0;
    // Una devolución de cliente resta de los ingresos del día en que se hizo.
    if (t.type === "devolucion_cliente") buckets[key].ingresos -= t.amount || 0;
    if (t.type === "compra" || t.type === "ajuste_salida")  buckets[key].egresos  += t.amount || 0;
  });

  return orderedKeys.map(k => {
    const b = buckets[k];
    const ganancia = calcGrossProfit(b.ingresos, b.egresos);
    return { ...b, ganancia, margen: calcGlobalMarginPercent(b.ingresos, ganancia) };
  });
}

