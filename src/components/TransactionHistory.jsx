// ─────────────────────────────────────────────────────────────────────────────
// src/components/TransactionHistory.jsx
// Historial general (ventas, compras, movimientos de almacén y ventas a
// proveedores) con filtros, gráficos y exportación a Excel.
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
// ─────────────────────────────────────────────────────────────────────────────
import { aggregateByPeriod, parseDate } from "../utils/historyPeriods";
import HistoryFilters from "./HistoryFilters";
import { filterHistory, blankFilters, actorOf, methodOf, negativeFlow, dateWindow } from "../utils/historyFilter";
import { useState, useMemo } from "react";
import {
  ArrowUpCircle, ArrowDownCircle, BarChart2, TrendingUp,
  FileDown, Printer, RotateCcw, X, Loader2, AlertTriangle, FileCheck2,
} from "lucide-react";
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import { assignReceiptNumber, recordCustomerReturn } from "../services/firestoreService";
import { PAYMENT_METHODS, extraCostLabel } from "../utils/apparel";
import { newRequestId, isRequestIdConflict } from "../utils/requestId";
import { exportToExcel } from "../utils/exportExcel";
import { emitReceiptDocument } from "../utils/emitReceiptDocument";
import { printThermalReceipt } from "../utils/printThermalReceipt";
import { Spinner } from "./shared/StatusUI";
import { useAuth } from "../contexts/AuthContext";
import { formatMoney } from "../utils/currency";
import { calcGrossProfit, calcGlobalMarginPercent } from "../utils/finance";
import { logError } from "../utils/logger";
import EmitDocumentModal from "./einvoice/EmitDocumentModal";
import EinvoiceBadge from "./einvoice/EinvoiceBadge";

  // ── Tooltip personalizado ─────────────────────────────────────────────────
  const CustomTooltip = ({ active, payload, label, currencySymbol }) => {
    if (!active || !payload?.length) return null;
    return (
      <div className="bg-slate-800 border border-slate-700 rounded-xl p-3 shadow-2xl text-xs">
        <p className="text-slate-400 font-medium mb-2">{label}</p>
        {payload.map((entry, i) => (
          <div key={i} className="flex items-center gap-2 mb-1">
            <div className="w-2 h-2 rounded-full" style={{ background: entry.color }} />
            <span className="text-slate-400">{entry.name}:</span>
            <span className="font-bold font-mono" style={{ color: entry.color }}>
              {entry.name === "Saldo %" ? `${entry.value.toFixed(1)}%` : `${formatMoney(entry.value, currencySymbol)}`}
            </span>
          </div>
        ))}
      </div>
    );
  };

// ─── HISTORY TABLE ────────────────────────────────────────────────────────────
const TransactionHistory = ({ transactions: rawTransactions, warehouseMovements = [], supplierSales = [], productAdjustments = [], loading, canViewFinance, canPurchase, canSell, billing, companyId, canRefund = false, userName = "", einvoice }) => {
  const { companyCurrency } = useAuth();
  const currencySymbol = companyCurrency.currencySymbol;
  const [showCharts, setShowCharts] = useState(false);
  const [filters, setFilters] = useState(blankFilters);
  const [exportError, setExportError] = useState("");
  // ── Comprobantes electrónicos SUNAT: qué ventas ya tienen el suyo, y la ventana para emitirlo ──
  const [emitSale, setEmitSale] = useState(null);
  const [emitBusyId, setEmitBusyId] = useState(null);
  const docByTx = useMemo(() => {
    const m = new Map();
    for (const d of einvoice?.docs || []) for (const id of d.sourceIds || []) m.set(id, d);
    return m;
  }, [einvoice?.docs]);
  const canEmitSunat = Boolean(einvoice?.settings?.enabled) && canSell;
  const [chartPeriod, setChartPeriod] = useState("monthly");

  // ── Historial unificado: Inventario + Almacén + Proveedores ──────────────
  // Se arma a partir de 3 colecciones distintas, evitando mostrar el mismo
  // evento dos veces: una compra a proveedor ya aparece en "transactions"
  // (con su costo), así que no se repite el movimiento de almacén que generó;
  // lo mismo con una venta a proveedor y su salida de almacén asociada.
  const SOURCE_LABEL = { Inventario: "📦 Inventario", "Almacén": "🏬 Almacén", Proveedores: "🚚 Proveedores" };
  const TYPE_LABEL = {
    venta: "Venta", compra: "Compra", venta_proveedor: "Venta a Proveedor",
    entrada: "Entrada", salida: "Salida", traslado: "Traslado", envio_inventario: "Envío a Tienda",
    ajuste_entrada: "Ajuste (+)", ajuste_salida: "Merma / Ajuste (-)",
    devolucion_cliente: "Devolución de cliente",
  };
  // ── Devolución de cliente (ver 0036_customer_returns.sql) ─────────────────
  const RETURN_REASONS = ["Talla no le quedó", "No le gustó", "Defecto de fábrica", "Error de cobro", "Otro"];
  const [ret, setRet] = useState(null); // { t, qty, reason, restock, method }
  const [retBusy, setRetBusy] = useState(false);
  const [retErr, setRetErr] = useState("");
  const [retNotice, setRetNotice] = useState("");
  const openReturn = (t) => {
    setRetErr("");
    // reqId: clave de idempotencia (0039) — vale para ESTE diálogo; un reintento no duplica la devolución.
    setRet({ t, qty: "1", reason: RETURN_REASONS[0], restock: true, method: [...PAYMENT_METHODS,"Plin","Tarjeta"].includes(t.paymentMethod)?t.paymentMethod:"Vale", reqId: newRequestId() });
  };
  const submitReturn = async () => {
    const remaining = ret.t.qty - ret.t.returnedQty;
    const qty = Number(ret.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > remaining) { setRetErr(`Indica un entero entre 1 y ${remaining}.`); return; }
    setRetBusy(true); setRetErr("");
    try {
      const res = await recordCustomerReturn(companyId, {
        transactionId: ret.t.raw.id, qty, restock: ret.restock, refundMethod: ret.method, reason: ret.reason, userName, requestId: ret.reqId,
      });
      setRetNotice(res.voucher ? `Vale de cambio por ${formatMoney(res.refund,currencySymbol)} · Copia el código y úsalo en la venta de reemplazo: ${res.voucher}` : `Devolución registrada: ${qty} × ${ret.t.product} — reembolso ${formatMoney(res.refund, currencySymbol)} (${ret.method})${res.restocked ? "" : ". El stock no se repuso."}`);
      setRet(null);
      if (!res.voucher) setTimeout(() => setRetNotice(""), 8000);
    } catch (err) {
      logError("Error al registrar devolución:", err);
      if (isRequestIdConflict(err)) setRet(r => (r ? { ...r, reqId: newRequestId() } : r));
      setRetErr(err?.message || "No se pudo registrar la devolución.");
    }
    setRetBusy(false);
  };

  const unifiedHistory = useMemo(() => {
    const items = [];

    // BUG QUE ESTO EVITA: registrar_ventas/registrar_compras controlan
    // quién puede REGISTRAR ventas/compras nuevas — no deberían decidir si
    // esos eventos entran en los TOTALES de rentabilidad de alguien que sí
    // tiene ver_metricas_financieras (ej. un rol de "solo ver reportes",
    // sin permiso para registrar nada). Antes, ese usuario veía Ingresos,
    // Egresos, Ganancia Bruta y Margen en cero — no porque no hubiera
    // datos, sino porque este filtro los descartaba antes de sumarlos.
    const canSeeSalesHistory    = canSell     || canViewFinance;
    const canSeePurchaseHistory = canPurchase || canViewFinance;

    rawTransactions.forEach(t => {
      if ((t.type === "venta" || t.type === "devolucion_cliente") && !canSeeSalesHistory) return;
      if (t.type === "compra" && !canSeePurchaseHistory) return;
      // BUG QUE ESTO EVITA: t.qty en una venta SIEMPRE está en unidades
      // base (ver record_sale() SQL) — incluso cuando se vendió por Pack.
      // Mostrar ese número pegado a t.packName ("12 Pack") se lee como "12
      // Packs" cuando en realidad fueron 2 Packs de 6 unidades cada uno.
      // presCount es la cantidad REAL de esa presentación vendida
      // (qty ÷ packQty); si no es una venta por presentación, queda null y
      // se sigue mostrando la unidad simple de siempre.
      const isPackSale = t.type === "venta" && t.packMode && Number(t.packQty) > 1;
      const presCount = isPackSale ? Math.round(Number(t.qty) / Number(t.packQty)) : null;
      items.push({
        id: `tx-${t.id}`,
        source: t.type === "compra" && (t.target === "almacen" || t.target === "lote") ? "Proveedores" : "Inventario",
        type: t.type,
        date: t.date, time: t.time || "",
        product: t.product, sku: t.sku, description: t.description || "", qty: t.qty, unit: t.packName || "", presCount,
        amount: t.total == null ? null : Number(t.total), status: t.status,
        extraCost: t.type === "compra" ? (Number(t.extraCost) || 0) : 0,   // viáticos/envío incluido en amount
        extraCostType: t.extraCostType || null,
        party: t.supplier || t.client || "—",
        note: t.note || "",
        paymentMethod: t.paymentMethod || null,
        returnedQty: Number(t.returnedQty) || 0,
        raw: t,
      });
    });

    if (canPurchase || canSell || canViewFinance) {
      supplierSales.forEach(s => {
        items.push({
          id: `ss-${s.id}`,
          source: "Proveedores",
          type: "venta_proveedor",
          date: s.date, time: s.time || "",
          product: s.product, sku: s.sku, description: s.description || "", qty: s.qty, unit: s.packName || "",
          amount: s.total == null ? null : Number(s.total),
          party: s.supplier || "—",
          note: s.status === "Cancelado" ? `Cancelada${s.note ? " · " + s.note : ""}` : (s.note || ""),
          status: s.status,
          raw: s,
        });
      });

      warehouseMovements.forEach(m => {
        const reason = m.reason || "";
        if (m.type === "entrada" && reason.startsWith("Compra a proveedor")) return; // ya está como "compra"
        if (m.type === "salida"  && reason.startsWith("Venta a proveedor"))  return; // ya está como "venta_proveedor"
        items.push({
          id: `wm-${m.id}`,
          source: "Almacén",
          type: m.type,
          date: m.date, time: m.time || "",
          product: m.productName, sku: m.sku, qty: m.qty, unit: m.packName || "",
          amount: null,
          party: m.type === "traslado" ? `${m.fromLocationName || "?"} → ${m.toLocationName || "?"}`
               : m.type === "envio_inventario" ? `🏪 ${m.storeProductName || "Tienda"}`
               : (m.toLocationName || m.fromLocationName || "—"),
          note: m.reason || "",
          raw: m,
        });
      });
    }

    // BUG QUE ESTO CORRIGE: los ajustes MANUALES de stock de Inventario
    // (botón "+/-" en la ficha de un producto, ej. mercadería dañada,
    // vencida o perdida, o una corrección de conteo) se guardan en
    // `product_history` — nunca aparecían acá, así que el Historial general
    // (y "Total Egresos" más abajo) subestimaba las salidas reales de
    // mercadería: solo contaba compras, nunca lo que se perdía después de
    // comprado. `product_history` no guarda el nombre del producto (solo su
    // id), así que MovementsModule.jsx ya lo resuelve contra `products`
    // antes de pasarlo acá — y también calcula `amount` (qty × costo ACTUAL
    // del producto; es una aproximación, no el costo histórico exacto de
    // ese día, porque no se guarda por ajuste).
    productAdjustments.forEach(h => {
      const isLoss = h.action === "Ajuste -";
      items.push({
        id: `ph-${h.id}`,
        source: "Inventario",
        type: isLoss ? "ajuste_salida" : "ajuste_entrada",
        date: h.date, time: "",
        product: h.productName || "Producto eliminado", sku: h.sku || "", description: "", qty: h.qty, unit: "",
        // Solo la MERMA (Ajuste -) se cuenta como egreso real de dinero —
        // encontrar stock de más (Ajuste +) es una corrección de conteo,
        // no un ingreso, así que no se le pone monto.
        amount: isLoss ? h.amount : null,
        party: h.userName || "—",
        note: h.note || "",
        raw: h,
      });
    });

    const timestamp = t => (parseDate(t.raw?.createdAt) || parseDate(t.date))?.getTime() ?? 0;
    return items.sort((a, b) => timestamp(b) - timestamp(a));
  }, [rawTransactions, warehouseMovements, supplierSales, productAdjustments, canPurchase, canSell, canViewFinance]);

  const today = new Date().toDateString();
  const filtered = useMemo(() => filterHistory(unifiedHistory, filters, new Date(today)),
    [unifiedHistory, filters, today]);
  const chartData = useMemo(() => {
    const [, end] = dateWindow(filters, new Date(today));
    const length = chartPeriod === "daily" ? 14 : chartPeriod === "weekly" ? 8 : 6;
    return aggregateByPeriod(filtered, chartPeriod, length, end || new Date(today));
  }, [filtered, chartPeriod, filters, today]);

  const valid = filtered.filter(t => t.status !== "Cancelado");
  const totalCompras = valid.reduce((sum,t) =>
    ["compra","ajuste_salida"].includes(t.type) ? sum + Number(t.amount || 0) : sum, 0);
  const totalVentas = valid.reduce((sum,t) => sum + (
    ["venta","venta_proveedor"].includes(t.type) ? Number(t.amount || 0)
      : t.type === "devolucion_cliente" ? -Number(t.amount || 0) : 0), 0);
  const gananciaBruta = calcGrossProfit(totalVentas, totalCompras);
  const margenGlobal  = calcGlobalMarginPercent(totalVentas, gananciaBruta);

  // ── Exportar a Excel (.xlsx) lo que el usuario ve en pantalla ─────────────
  // Respeta la búsqueda y el filtro de tipo activos, y solo incluye columnas
  // de dinero si el usuario tiene permiso para ver métricas financieras.
  async function handleExport() {
    setExportError("");
    const rows = filtered.map(t => {
      const base = {
        "Fuente":             t.source,
        "Promoción": t.raw?.promotionName || "", "Responsable": actorOf(t), "Pago": methodOf(t), "Estado": t.status || "",
        "Tipo":               TYPE_LABEL[t.type] || t.type,
        "Fecha":              t.date || "",
        "Hora":               t.time || "",
        "Producto":           t.product || "",
        "Descripción":        t.description || "",
        "SKU":                t.sku || "",
        "Cantidad (unidades)": t.qty ?? "",
        "Presentación":       t.presCount != null ? `${t.presCount} ${t.unit}` : (t.unit || ""),
      };
      if (canViewFinance && t.amount != null) {
        base["Descuento"] = Number(t.raw?.discountAmount || 0);
        base[`Total (${currencySymbol})`] = Number(Number(t.amount).toFixed(2));
      }
      base["Proveedor / Cliente / Detalle"] = t.party || "—";
      base["Nota"] = t.note || "";
      return base;
    });
    try {
      await exportToExcel(rows, "Vestiflow_Historial_Movimientos", "Movimientos");
    } catch (err) {
      logError("Error al exportar el historial", err);
      setExportError("No se pudo descargar el archivo. Vuelve a intentarlo.");
    }
  }

  // Arma los parámetros del comprobante de una transacción (compartido por
  // el reimpreso "por defecto" y el botón explícito de impresión térmica,
  // para no duplicar la lógica de reconstrucción de ítems).
  // Abre la ventana de emisión SUNAT para TODA la venta (todas las líneas del carrito), no solo la fila tocada.
  async function openEmit(t) {
    const raw = t.raw || t;
    setEmitBusyId(raw.id);
    try {
      const rec = await assignReceiptNumber(companyId, "transaction", [raw.id], userName);
      const ids = rec.source_ids || [raw.id];
      const lines = unifiedHistory.filter(x => x.type === "venta" && ids.includes((x.raw || x).id));
      setEmitSale({
        ids, total: lines.reduce((s, x) => s + (Number(x.amount) || 0), 0) || Number(t.amount) || 0,
        label: lines.length > 1 ? `Venta de ${lines.length} prendas` : (t.product || "Venta"), clientName: raw.client || "",
      });
    } catch (err) {
      logError("No se pudo preparar el comprobante electrónico:", err);
    }
    setEmitBusyId(null);
  }

  async function buildReceiptParams(t) {
    const raw = t.raw || t;
    const isVenta = t.type === "venta";
    const isVentaProveedor = t.type === "venta_proveedor";
    // Número GUARDADO (0038_receipt_numbers.sql): reimprimir devuelve el MISMO número
    // del comprobante original y nunca consume otro del contador. Las ventas
    // anteriores a esa migración no tenían número: la primera vez se les asigna uno.
    const rec = await assignReceiptNumber(companyId, isVentaProveedor ? "supplier_sale" : "transaction", [raw.id], userName);
    // Un carrito de varias prendas son varias filas con el MISMO número: se reimprime
    // el recibo COMPLETO (todas sus líneas), no una línea suelta.
    const groupIds = new Set(rec.source_ids || [raw.id]);
    const lines = (!isVentaProveedor && groupIds.size > 1)
      ? unifiedHistory.filter(x => x.type === t.type && groupIds.has((x.raw || x).id))
      : [t];
    // Una transacción puede tener múltiples ítems (carrito) o uno solo.
    // Si se vendió por presentación (Pack/Caja…), se reconstruye la línea
    // con la cantidad y precio REALES de esa presentación (ej. "2 Pack ×
    // S/25.00"), no como "12 und" a un precio unitario derivado — mismo
    // criterio que el comprobante original (ver handleSale en
    // MovementsModule.jsx), para que un reimpreso se vea igual al que
    // recibió el cliente la primera vez.
    const lineItems = (l) => {
      const r = l.raw || l;
      return r.items?.length
        ? r.items.map(i => ({ name: i.name, description: i.description || "", qty: i.qty, unitPrice: i.price ?? i.unitPrice, total: (i.price ?? i.unitPrice) * i.qty }))
        : l.presCount != null
          ? [{
              name: l.unit ? `${l.product || "—"} — ${l.unit}` : (l.product || "—"),
              description: l.description || "", qty: l.presCount,
              unitPrice: l.presCount > 0 ? (l.amount ?? 0) / l.presCount : 0, total: l.amount ?? 0,
            }]
          : [{ name: l.product || "—", description: l.description || "", qty: l.qty, unitPrice: l.type==="venta" ? l.amount/l.qty : r.unitCost ?? r.unitPrice ?? 0, total: (l.amount ?? 0) - (l.extraCost || 0) }];
    };
    // Compras con viáticos/envío: el comprobante lo lista como una línea aparte (la suma cuadra con el total).
    const extraLines = (l) => (l.extraCost > 0
      ? [{ name: extraCostLabel(l.extraCostType), description: "", qty: 1, unitPrice: l.extraCost, total: l.extraCost }]
      : []);
    return {
      billing,
      docType:     isVenta ? "VENTA" : "PROVEEDOR",
      operationType: (isVenta || isVentaProveedor) ? "venta" : "compra",
      date:        raw.date || t.date,
      partyLabel:  isVenta ? "Cliente" : "Proveedor",
      partyName:   t.party || "—",
      items:       lines.flatMap(l => [...lineItems(l), ...extraLines(l)]),
      total:       lines.reduce((sum, l) => sum + (l.amount ?? 0), 0),
      invoiceNumber: rec.number,
      isCopy:      true,   // desde el historial siempre es una COPIA del comprobante entregado
      note:        t.note || "",
      paymentMethod: isVenta ? (raw.paymentSplit ? Object.entries(raw.paymentSplit).map(([m,v])=>m+" "+v).join(" + ") : t.paymentMethod) : undefined,
      currencySymbol,
    };
  }

  // Genera (o re-imprime) el comprobante de una transacción individual, en
  // el formato configurado por el Dueño en Panel → Facturación (PDF A4 o
  // térmica — ver emitReceiptDocument.js). Solo disponible si el usuario
  // tiene ver_metricas_financieras (necesitamos montos) y si el Dueño
  // completó sus Datos de Facturación.
  async function handleReprint(t) {
    if (!billing?.razonSocial) {
      alert("Para generar comprobantes, el Dueño debe completar los Datos de Facturación en el Panel → Facturación.");
      return;
    }
    try {
      const params = await buildReceiptParams(t);
      emitReceiptDocument(params);
    } catch (err) {
      logError("Error al generar comprobante:", err);
    }
  }

  // Fuerza el formato térmico para este reimpreso puntual, sin importar
  // cuál sea el formato por defecto guardado en Panel → Facturación — útil
  // para imprimir en el rollo una venta puntual aunque el default de la
  // empresa sea PDF A4 (o al revés).
  async function handleReprintThermal(t) {
    if (!billing?.razonSocial) {
      alert("Para generar comprobantes, el Dueño debe completar los Datos de Facturación en el Panel → Facturación.");
      return;
    }
    try {
      const params = await buildReceiptParams(t);
      printThermalReceipt({ ...params, width: billing?.printFormat === "termica_58" ? "58mm" : "80mm" });
    } catch (err) {
      logError("Error al imprimir comprobante térmico:", err);
    }
  }

  if (loading) return <Spinner />;

  return (
    <div className="space-y-6">
      {retNotice && (
        <div role="status" className="flex items-start gap-2 p-3 rounded-xl text-sm border bg-emerald-500/10 border-emerald-500/30 text-emerald-300">
          <span className="flex-1">{retNotice}</span>
          <button onClick={() => setRetNotice("")} aria-label="Cerrar aviso"><X size={14} /></button>
        </div>
      )}

      {/* ── Modal: devolver prendas ── */}
      {ret && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={retBusy ? undefined : () => setRet(null)} />
          <div className="relative z-10 w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl" role="dialog" aria-label="Devolución de cliente">
            <div className="flex items-center justify-between p-5 border-b border-slate-700">
              <h3 className="font-bold text-white flex items-center gap-2"><RotateCcw size={16} className="text-orange-300" />Devolver prendas</h3>
              <button onClick={() => setRet(null)} disabled={retBusy} aria-label="Cerrar" className="p-2 hover:bg-slate-800 rounded-lg text-slate-400"><X size={18} /></button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-3 bg-slate-800/60 border border-slate-700/50 rounded-lg text-sm">
                <p className="text-slate-200 font-medium">{ret.t.product}</p>
                <p className="text-xs text-slate-500">{ret.t.date} · {ret.t.party} · vendidas {ret.t.qty}, ya devueltas {ret.t.returnedQty}</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-400 mb-1 block">Cantidad a devolver</label>
                  <input type="number" min="1" max={ret.t.qty - ret.t.returnedQty} step="1" value={ret.qty}
                    onChange={e => setRet(r => ({ ...r, qty: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500" />
                </div>
                <div>
                  <label className="text-xs text-slate-400 mb-1 block">Devolver el dinero por</label>
                  <select value={ret.method} onChange={e => setRet(r => ({ ...r, method: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500">
                    {[...PAYMENT_METHODS,"Plin","Tarjeta","Vale"].map(m => <option key={m}>{m}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs text-slate-400 mb-1 block">Motivo</label>
                <select value={ret.reason} onChange={e => setRet(r => ({ ...r, reason: e.target.value, restock: e.target.value !== "Defecto de fábrica" }))}
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500">
                  {RETURN_REASONS.map(m => <option key={m}>{m}</option>)}
                </select>
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-400 cursor-pointer">
                <input type="checkbox" checked={ret.restock} onChange={e => setRet(r => ({ ...r, restock: e.target.checked }))} className="mt-0.5 accent-amber-500" />
                <span>La prenda vuelve al piso de venta (suma al stock). Desmárcalo si está defectuosa o no se puede revender.</span>
              </label>
              {ret.t.amount != null && Number(ret.qty) > 0 && (
                <p className="text-xs text-slate-400">Reembolso aproximado: <span className="font-mono text-orange-300">{formatMoney(ret.t.amount * (Number(ret.qty) || 0) / ret.t.qty, currencySymbol)}</span></p>
              )}
              <p className="text-[11px] text-slate-500">¿Es un cambio? Registra esta devolución y luego la nueva venta en Movimientos.</p>
              {retErr && (
                <div role="alert" className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-400">
                  <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{retErr}
                </div>
              )}
            </div>
            <div className="flex gap-3 p-5 border-t border-slate-700">
              <button onClick={() => setRet(null)} disabled={retBusy} className="flex-1 py-2.5 border border-slate-600 text-slate-300 hover:bg-slate-800 rounded-xl text-sm font-semibold disabled:opacity-40">Cancelar</button>
              <button onClick={submitReturn} disabled={retBusy} className="flex-1 py-2.5 bg-orange-500 hover:bg-orange-400 disabled:bg-slate-700 text-slate-900 rounded-xl text-sm font-bold flex items-center justify-center gap-2">
                {retBusy && <Loader2 size={15} className="animate-spin" />}Confirmar devolución
              </button>
            </div>
          </div>
        </div>
      )}

      <HistoryFilters rows={unifiedHistory} filters={filters} onChange={setFilters} labels={TYPE_LABEL}
        onExport={handleExport} count={filtered.length}/>
      {exportError && <p role="alert" className="hh-note">{exportError}</p>}
      {canViewFinance && <div className="hh">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            ["Ventas netas", totalVentas, <ArrowDownCircle size={17}/>, "Incluye devoluciones"],
            ["Egresos", -totalCompras, <ArrowUpCircle size={17}/>, "Compras y mermas"],
            ["Saldo", gananciaBruta, <TrendingUp size={17}/>, "Ventas menos egresos"],
            ["Saldo sobre ventas", totalVentas > 0 ? margenGlobal : null, <BarChart2 size={17}/>, "Sobre ventas netas"],
          ].map(([label,amount,icon,caption],i) => <article key={label} className="hh-panel hh-card">
            <div className="flex gap-2 justify-between items-center"><h3>{label}</h3><span className="text-amber-400">{icon}</span></div>
            <span className={`hh-number ${amount < 0 ? "hh-loss" : amount > 0 ? "hh-gain" : "hh-flat"}`}>
              {amount == null ? "—" : i === 3 ? `${amount.toFixed(1)}%` : formatMoney(amount || 0,currencySymbol)}
            </span><small>{caption}</small></article>)}
        </div>
      </div>}

      {/* ── Gráficos ── */}
      {canViewFinance && (
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5">
          <button type="button" aria-expanded={showCharts} onClick={()=>setShowCharts(x=>!x)}
            className="flex items-center gap-2 w-full text-sm font-semibold text-white">
            <TrendingUp size={17} className="text-amber-400"/>Evolución del saldo
            <span className="ml-auto text-amber-300 text-xs">{showCharts ? "Ocultar gráficos" : "Ver gráficos"}</span>
          </button>
          {showCharts && <>
          <div className="flex items-center justify-end my-3 flex-wrap gap-3">
            <div className="flex gap-1 bg-slate-900 p-1 rounded-lg border border-slate-700">
              {[{ id: "daily", label: "Diario" }, { id: "weekly", label: "Semanal" }, { id: "monthly", label: "Mensual" }].map(p => (
                <button key={p.id} onClick={() => setChartPeriod(p.id)}
                  className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors ${chartPeriod === p.id ? "bg-amber-500 text-slate-900" : "text-slate-400 hover:text-slate-200"}`}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <p className="text-xs text-slate-400 mb-4">
            {chartPeriod === "daily" ? "14 días" : chartPeriod === "weekly" ? "8 semanas" : "6 meses"} hasta el final del período seleccionado.
            El saldo descuenta las compras y mermas registradas. Las anulaciones se excluyen.
          </p>

          {/* Gráfico 1: Ingresos vs Egresos vs Ganancia (barras) */}
          <div className="mb-6">
            <p className="text-xs text-slate-500 uppercase tracking-wider mb-3">Ventas · Egresos · Saldo</p>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={chartData} barGap={4} barCategoryGap="30%">
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: "#64748b", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false}
                  tickFormatter={v => `${currencySymbol}${v >= 1000 ? (v/1000).toFixed(1)+"k" : v}`} width={52} />
                <Tooltip content={<CustomTooltip currencySymbol={currencySymbol} />} cursor={{ fill: "rgba(255,255,255,0.03)" }} />
                <Legend wrapperStyle={{ fontSize: 11, color: "#94a3b8", paddingTop: 12 }} />
                <Bar dataKey="ingresos" name="Ingresos"  fill="#34d399" radius={[4,4,0,0]} />
                <Bar dataKey="egresos"  name="Egresos"   fill="#60a5fa" radius={[4,4,0,0]} />
                <Bar dataKey="ganancia" name="Saldo"  fill="#fbbf24" radius={[4,4,0,0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Gráfico 2: Saldo % (área) */}
          <div>
            <p className="text-xs text-slate-500 uppercase tracking-wider mb-3">Saldo sobre ventas (%)</p>
            <ResponsiveContainer width="100%" height={140}>
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="margenGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="#fbbf24" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#fbbf24" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: "#64748b", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "#64748b", fontSize: 10 }} axisLine={false} tickLine={false}
                  tickFormatter={v => `${v.toFixed(0)}%`} width={40} />
                <Tooltip content={<CustomTooltip currencySymbol={currencySymbol} />} cursor={{ stroke: "#fbbf24", strokeWidth: 1, strokeDasharray: "4 4" }} />
                <Area type="monotone" dataKey="margen" name="Saldo %"
                  stroke="#fbbf24" strokeWidth={2.5} fill="url(#margenGrad)" dot={{ fill: "#fbbf24", r: 3, strokeWidth: 0 }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          </>}
        </div>
      )}

      <div className="flex gap-2 items-center"><h3 className="font-semibold">Movimientos</h3>
        <span className="hh-count">{filtered.length} registros</span></div>
      {/* ── Tabla ── */}
      {filtered.length === 0 ? (
        <div className="text-center py-10 text-slate-600 text-sm">Sin registros</div>
      ) : (
        <div className="hh-results rounded-xl border border-slate-700/50 overflow-hidden">
          {/* max-h + overflow-y-auto: con el historial completo (ventas +
              compras + almacén) esto puede crecer mucho — scrollea adentro
              de su recuadro en vez de amontonarse con el resto de la
              pantalla. thead sticky para no perder las columnas. */}
          <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-800 border-b border-slate-700">
                  {(canViewFinance
                    ? ["Fuente","Tipo","Fecha","Producto / SKU","Cant.","Total","Detalle",""]
                    : ["Fuente","Tipo","Fecha","Producto / SKU","Cant.","Detalle",""]
                  ).map((h,i,arr) => (
                    <th key={i} className={`py-2.5 px-3 text-slate-400 font-medium uppercase tracking-wider ${i === arr.length-1 ? "w-8" : i > 3 ? "text-right" : "text-left"} ${h==="Detalle" ? "hidden md:table-cell" : ""}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((t, i) => {
                  const TYPE_STYLE = {
                    venta:             "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
                    compra:            "bg-blue-500/15 text-blue-400 border-blue-500/30",
                    venta_proveedor:   "bg-amber-500/15 text-amber-400 border-amber-500/30",
                    entrada:           "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
                    salida:            "bg-red-500/15 text-red-400 border-red-500/30",
                    traslado:          "bg-sky-500/15 text-sky-400 border-sky-500/30",
                    envio_inventario:  "bg-amber-500/15 text-amber-400 border-amber-500/30",
                    ajuste_entrada:    "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
                    ajuste_salida:     "bg-red-500/15 text-red-400 border-red-500/30",
                    devolucion_cliente: "bg-orange-500/15 text-orange-300 border-orange-500/30",
                  };
                  const canReprint = t.status !== "Cancelado" && (t.type === "venta" || t.type === "compra" || t.type === "venta_proveedor") && t.amount != null && canViewFinance;
                  return (
                    <tr key={t.id} className={`border-b border-slate-700/30 hover:bg-slate-800/40 transition-colors ${i%2===0 ? "" : "bg-slate-800/10"}`}>
                      <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">{SOURCE_LABEL[t.source]}</td>
                      <td className="py-2.5 px-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border whitespace-nowrap ${TYPE_STYLE[t.type] || "bg-slate-700 text-slate-300 border-slate-600"}`}>
                          {TYPE_LABEL[t.type] || t.type}
                        </span>
                        {t.status === "Cancelado" && <span className="ml-1.5 text-[10px] text-red-400">(Cancelada)</span>}
                        {t.type === "venta" && t.returnedQty > 0 && (
                          <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-orange-500/15 text-orange-300 border border-orange-500/30">
                            devuelto {t.returnedQty}/{t.qty}
                          </span>
                        )}
                        {t.type === "venta" && t.paymentMethod && (
                          <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-700/60 text-slate-300 border border-slate-600 whitespace-nowrap">
                            {t.paymentMethod}
                          </span>
                        )}
                        {t.type === "venta" && docByTx.get((t.raw || t).id) && (
                          <span className="ml-1.5 inline-block align-middle"><EinvoiceBadge doc={docByTx.get((t.raw || t).id)} /></span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-400 font-mono whitespace-nowrap">{t.date}{t.time ? <span className="text-slate-600"> · {t.time}</span> : ""}</td>
                      <td className="py-2.5 px-3">
                        <div className="text-slate-200 font-medium">{t.product}</div>
                        <div className="text-slate-500 font-mono">{t.sku}</div>
                        {canViewFinance && t.raw?.discountAmount>0 && <p className="text-emerald-300">{t.raw.promotionName} · −{formatMoney(t.raw.discountAmount,currencySymbol)}</p>}
                        {t.description && <div className="text-slate-500 text-[11px] max-w-xs truncate">{t.description}</div>}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-300">
                        {t.presCount != null ? (
                          <>{t.presCount}<span className="text-slate-500 font-normal"> {t.unit}</span> <span className="text-slate-600 font-normal text-[10px]">({t.qty} und)</span></>
                        ) : (
                          <>{t.qty}{t.unit ? <span className="text-slate-500 font-normal"> {t.unit}</span> : ""}</>
                        )}
                      </td>
                      {canViewFinance && (
                        <td className={`py-2.5 px-3 text-right font-mono font-bold ${t.amount == null || t.status === "Cancelado" ? "text-slate-400" : negativeFlow(t) ? "text-red-400" : "text-emerald-400"}`}>
                          {t.status === "Cancelado" ? "Anulada" : t.amount != null ? `${negativeFlow(t) ? "-" : "+"} ${formatMoney(t.amount, currencySymbol)}` : "—"}
                          {t.extraCost > 0 && (
                            <div className="text-[10px] font-normal text-amber-300/80 whitespace-nowrap">
                              incl. {extraCostLabel(t.extraCostType).toLowerCase()} {formatMoney(t.extraCost, currencySymbol)}
                            </div>
                          )}
                        </td>
                      )}
                      <td className="py-2.5 px-3 hidden md:table-cell text-slate-400">{t.party}{actorOf(t) && <span className="block text-xs text-slate-400">{actorOf(t)}</span>}</td>
                      <td className="py-2.5 px-3 text-center">
                        {canEmitSunat && t.type === "venta" && t.status !== "Cancelado" && !(t.returnedQty > 0) && docByTx.get((t.raw || t).id)?.status !== "issued" && (
                          <button onClick={() => openEmit(t)} disabled={emitBusyId === (t.raw || t).id}
                            title="Emitir boleta o factura electrónica (SUNAT)" aria-label="Emitir comprobante electrónico SUNAT"
                            className="p-1.5 text-slate-500 hover:text-emerald-300 hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-50">
                            {emitBusyId === (t.raw || t).id ? <Loader2 size={13} className="animate-spin" /> : <FileCheck2 size={13} />}
                          </button>
                        )}
                        {canRefund && t.type === "venta" && (t.qty - t.returnedQty) > 0 && (
                          <button onClick={() => openReturn(t)} title="Devolver prendas de esta venta" aria-label="Devolver prendas de esta venta"
                            className="p-1.5 text-slate-500 hover:text-orange-300 hover:bg-slate-700 rounded-lg transition-colors">
                            <RotateCcw size={13} />
                          </button>
                        )}
                        {canReprint && (
                          <div className="flex items-center justify-center gap-1">
                            <button
                              onClick={() => handleReprint(t)}
                              title={billing?.printFormat?.startsWith("termica") ? "Imprimir comprobante (formato configurado)" : "Descargar comprobante PDF"}
                              aria-label={billing?.printFormat?.startsWith("termica") ? "Imprimir comprobante" : "Descargar comprobante PDF"}
                              className="p-1.5 text-slate-500 hover:text-amber-400 hover:bg-slate-700 rounded-lg transition-colors"
                            >
                              <FileDown size={13} />
                            </button>
                            <button
                              onClick={() => handleReprintThermal(t)}
                              title="Imprimir en térmica"
                              aria-label="Imprimir en térmica"
                              className="p-1.5 text-slate-500 hover:text-amber-400 hover:bg-slate-700 rounded-lg transition-colors"
                            >
                              <Printer size={13} />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {emitSale && (
        <EmitDocumentModal companyId={companyId} sale={emitSale} settings={einvoice?.settings} getIdToken={einvoice?.getIdToken}
          currencySymbol={currencySymbol} onClose={() => setEmitSale(null)} />
      )}
    </div>
  );
};

export default TransactionHistory;
