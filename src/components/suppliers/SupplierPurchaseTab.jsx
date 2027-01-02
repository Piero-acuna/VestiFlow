import {useRequestKey} from "../../utils/requestId";
import PurchasePage from "./PurchasePage";
// ─────────────────────────────────────────────────────────────────────────────
// src/components/suppliers/SupplierPurchaseTab.jsx
// Pestaña "Compra" (tienda de ropa). Dos modos:
//   · Prenda conocida → una variante (talla/color) que ya está en el catálogo,
//     hacia Piso de venta o una ubicación de Almacén.
//   · Lote surtido    → compra a granel sin clasificar: se registra el gasto YA
//     y las unidades se clasifican (a qué prenda/talla/color) a medida que se
//     desempaca. Más abajo, "Lotes por clasificar".
// Componente de presentación: el estado y los handlers viven en SuppliersModule.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useRef, useEffect } from "react";
import {
  X, Package, AlertTriangle, CheckCircle, Loader2, Truck, History, Boxes, Shirt,
  Banknote, Landmark, Smartphone, ChevronDown, ChevronUp, Plus, Trash2,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { formatMoney } from "../../utils/currency";
import { PAYMENT_METHODS, matchesGarmentSearch, EXTRA_COST_TYPES, extraCostLabel } from "../../utils/apparel";

const LABEL = "text-[10px] text-slate-400 uppercase tracking-wider mb-1.5 block";
const INPUT = "w-full px-3 py-2.5 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors";
const PAY_ICON = { Efectivo: Banknote, Transferencia: Landmark, Yape: Smartphone };

function PaymentPicker({ value, onChange }) {
  return (
    <div>
      <label className={LABEL}>Método de pago</label>
      <div className="grid grid-cols-3 gap-2">
        {PAYMENT_METHODS.map(m => {
          const Icon = PAY_ICON[m];
          return (
            <button key={m} type="button" onClick={() => onChange(m)} aria-pressed={value === m}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${value === m ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-700/60 border-slate-600 text-slate-300 hover:border-slate-500"}`}>
              <Icon size={13} />{m}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Buscador de variantes (nombre, SKU, talla o color). */
function VariantPicker({ index, value, onChange, placeholder = "Buscar por nombre, SKU, talla o color…" }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  useEffect(() => {
    const close = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const results = query.trim() ? index.filter(v => matchesGarmentSearch(v, query)).slice(0, 8) : [];

  if (value) {
    return (
      <div className="p-2 bg-amber-500/10 border border-amber-500/30 rounded-lg flex items-center gap-2">
        <Package size={13} className="text-amber-400 flex-shrink-0" />
        <span className="text-sm text-amber-400 font-medium truncate">{value.name}</span>
        <span className="text-[10px] font-mono text-slate-500 flex-shrink-0">{value.sku}</span>
        <button type="button" onClick={() => { onChange(null); setQuery(""); }} aria-label="Quitar prenda seleccionada" className="ml-auto flex-shrink-0"><X size={13} className="text-slate-500" /></button>
      </div>
    );
  }
  return (
    <div className="relative" ref={wrapRef}>
      <input value={query} onChange={e => { setQuery(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} placeholder={placeholder} className={INPUT} />
      {open && results.length > 0 && (
        <div className="absolute z-20 w-full mt-1 bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-y-auto max-h-60">
          {results.map(v => (
            <button key={v.key} type="button" onClick={() => { onChange(v); setOpen(false); }}
              className="w-full text-left px-3 py-2 hover:bg-slate-700 flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-sm text-slate-200 truncate">{v.name}</span>
                <span className="block text-[10px] font-mono text-slate-500">{v.sku}</span>
              </span>
              <span className="text-[10px] font-mono text-amber-400 flex-shrink-0 text-right">
                Piso: {v.floor ? v.floorStock : "—"}<br />Almacén: {v.wh ? v.whStock : "—"}
              </span>
            </button>
          ))}
        </div>
      )}
      {open && query.trim() && results.length === 0 && (
        <p className="text-[11px] text-slate-500 mt-1.5">Sin resultados. Crea la prenda primero en Inventario → «+ Prenda».</p>
      )}
    </div>
  );
}

/**
 * Sección desplegable y OPCIONAL: "+ Agregar viáticos o costo de envío".
 * Viáticos = compra presencial · Envío/Delivery = compra por internet.
 * Al cerrarla se descarta el monto (no queda un costo oculto sumándose).
 */
function ExtraCostSection({ form, setForm, sym }) {
  const [open, setOpen] = useState(() => form.extraAmount !== "" && form.extraAmount != null);
  const toggle = () => {
    if (open) setForm(f => ({ ...f, extraAmount: "" }));
    setOpen(o => !o);
  };
  return (
    <div>
      <button type="button" onClick={toggle} aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-dashed border-slate-600 hover:border-amber-500/60 text-xs font-semibold text-slate-300 hover:text-amber-400 transition-colors">
        <span className="flex items-center gap-1.5">{open ? <Truck size={13} /> : <Plus size={13} />}{open ? "Viáticos o costo de envío" : "Agregar viáticos o costo de envío"}</span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <div className="mt-2 p-3 space-y-3 bg-slate-900/40 border border-slate-700/50 rounded-lg">
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo de costo extra">
            {Object.entries(EXTRA_COST_TYPES).map(([id, t]) => (
              <button key={id} type="button" onClick={() => setForm(f => ({ ...f, extraType: id }))} aria-pressed={form.extraType === id}
                className={`px-2 py-2 rounded-lg text-left border transition-colors ${form.extraType === id ? "bg-amber-500/15 border-amber-500 text-amber-400" : "bg-slate-700/60 border-slate-600 text-slate-300 hover:border-slate-500"}`}>
                <span className="block text-xs font-semibold">{t.label}</span>
                <span className="block text-[10px] opacity-70 leading-tight mt-0.5">{t.hint}</span>
              </button>
            ))}
          </div>
          <div>
            <label htmlFor="extra-amount" className={LABEL}>Monto ({sym})</label>
            <input id="extra-amount" type="number" min="0" step="0.01" inputMode="decimal" value={form.extraAmount}
              onChange={e => setForm(f => ({ ...f, extraAmount: e.target.value }))} placeholder="0.00" className={INPUT} />
            <p className="text-[10px] text-slate-500 mt-1">Se suma al total de esta compra. No cambia el costo unitario de la prenda.</p>
          </div>
        </div>
      )}
    </div>
  );
}

/** Total de la compra: si hay costo extra, muestra el desglose. */
function PurchaseTotal({ subtotal, extra, extraType, sym }) {
  return (
    <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg space-y-1">
      {extra > 0 && (
        <>
          <div className="flex justify-between text-xs text-slate-400"><span>Subtotal prendas</span><span className="font-mono">{formatMoney(subtotal, sym)}</span></div>
          <div className="flex justify-between text-xs text-slate-400"><span>{extraCostLabel(extraType)}</span><span className="font-mono">+ {formatMoney(extra, sym)}</span></div>
        </>
      )}
      <div className="flex justify-between items-center">
        <span className="text-sm text-amber-400 font-semibold">Total</span>
        <span className="text-lg font-bold font-mono text-amber-400">{formatMoney(subtotal + extra, sym)}</span>
      </div>
    </div>
  );
}

function StatusLine({ error, msg }) {
  return (
    <>
      {error && (
        <div role="alert" className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-400">
          <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{error}
        </div>
      )}
      {msg && (
        <div role="status" className={`flex items-start gap-2 p-3 rounded-lg text-xs border ${msg.startsWith("⚠️") ? "bg-amber-500/10 border-amber-500/30 text-amber-300" : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"}`}>
          {msg.startsWith("⚠️") ? <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" /> : <CheckCircle size={13} className="flex-shrink-0 mt-0.5" />}
          {msg}
        </div>
      )}
    </>
  );
}

/** Panel para pasar unidades de un lote a prendas concretas. */
function LotClassifier({ lot, index, locations, onClassify }) {
  const lotReq=useRequestKey();
  const remaining = lot.qtyTotal - lot.qtyClassified;
  const blank = () => ({ id: Math.random().toString(36).slice(2), entry: null, dest: "piso", qty: "" });
  const [rows, setRows] = useState(() => [blank()]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const total = rows.reduce((s, r) => s + (Math.floor(Number(r.qty)) || 0), 0);
  const patch = (id, p) => setRows(rs => rs.map(r => (r.id === id ? { ...r, ...p } : r)));
  const ready = rows.every(r => r.entry && Number(r.qty) > 0 && Number.isInteger(Number(r.qty))) && total > 0 && total <= remaining;

  const submit = async () => {
    setErr(""); setSaving(true);
    try {
      await onClassify(lot, rows.map(r => ({ entry: r.entry, destination: r.dest === "piso" ? "piso" : "almacen", locationId: r.dest === "piso" ? null : r.dest, qty: Number(r.qty) })),lotReq);
      setRows([blank()]);
    } catch (e) { setErr(e.message || "No se pudo clasificar."); }
    setSaving(false);
  };

  return (
    <div className="mt-3 space-y-2.5 border-t border-slate-700/50 pt-3">
      {rows.map(r => (
        <div key={r.id} className="space-y-1.5 p-2.5 bg-slate-900/50 border border-slate-700/40 rounded-lg">
          <VariantPicker index={index} value={r.entry} onChange={entry => patch(r.id, { entry })} />
          <div className="grid grid-cols-[1fr_5.5rem_auto] gap-2 items-center">
            <select value={r.dest} onChange={e => patch(r.id, { dest: e.target.value })} aria-label="Destino" className={`${INPUT} !py-2 text-xs`}>
              <option value="piso">Piso de venta</option>
              {locations.map(l => <option key={l.id} value={l.id}>Almacén · {l.name}</option>)}
            </select>
            <input type="number" min="1" step="1" value={r.qty} onChange={e => patch(r.id, { qty: e.target.value })} placeholder="Cant." aria-label="Cantidad" className={`${INPUT} !py-2 text-xs text-center`} />
            <button type="button" onClick={() => setRows(rs => (rs.length > 1 ? rs.filter(x => x.id !== r.id) : rs))} disabled={rows.length === 1} aria-label="Quitar fila"
              className="p-2 text-slate-500 hover:text-red-400 disabled:opacity-30"><Trash2 size={14} /></button>
          </div>
        </div>
      ))}
      <button type="button" onClick={() => setRows(rs => [...rs, blank()])} className="flex items-center gap-1 text-xs text-amber-400 hover:text-amber-300"><Plus size={12} />Agregar otra prenda</button>
      <div className="flex items-center justify-between gap-3">
        <p className={`text-[11px] ${total > remaining ? "text-red-400" : "text-slate-400"}`}>
          Clasificando <span className="font-mono">{total}</span> de <span className="font-mono">{remaining}</span> por clasificar
        </p>
        <button type="button" onClick={submit} disabled={!ready || saving}
          className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 text-xs font-bold rounded-lg flex items-center gap-1.5">
          {saving && <Loader2 size={13} className="animate-spin" />}Clasificar
        </button>
      </div>
      {err && <p role="alert" className="text-xs text-red-400">{err}</p>}
    </div>
  );
}

/** Anular un lote mal registrado (solo si no se clasificó nada). */
function CancelLot({ lot, onCancelLot, canViewFinance }) {
  const { companyCurrency } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async () => {
    setBusy(true); setErr("");
    try { await onCancelLot(lot, reason); } catch (e) { setErr(e.message); setBusy(false); }
  };
  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="mt-3 text-[11px] text-red-400/80 hover:text-red-400 underline">Anular este lote</button>;
  }
  return (
    <div className="mt-3 p-3 bg-red-500/5 border border-red-500/30 rounded-lg space-y-2">
      <p className="text-[11px] text-red-300">Se borrará el gasto de este lote{canViewFinance && ` (${formatMoney(lot.total, companyCurrency.currencySymbol)})`} del historial. No se puede deshacer.</p>
      <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Motivo (opcional)" aria-label="Motivo de anulación" className={`${INPUT} !py-2 text-xs`} />
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="flex-1 py-1.5 border border-slate-600 text-slate-300 rounded-lg text-xs">Cancelar</button>
        <button type="button" onClick={run} disabled={busy} className="flex-1 py-1.5 bg-red-500 hover:bg-red-400 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1">{busy && <Loader2 size={12} className="animate-spin" />}Confirmar anulación</button>
      </div>
      {err && <p role="alert" className="text-xs text-red-400">{err}</p>}
    </div>
  );
}

export default function SupplierPurchaseTab({
  suppliers, warehouseLocations, variantIndex, purchases, companyId, revision, lots,
  mode, setMode, kForm, setKForm, lForm, setLForm,
  saving, success, error, msg,
  onSubmitKnown, onSubmitLot, onClassify, onCancelLot, canDelete,
  canManageSuppliers, canViewFinance, canPurchase = false,
}) {
  const { companyCurrency } = useAuth();
  const sym = companyCurrency.currencySymbol;
  const [openLot, setOpenLot] = useState(null);

  const kQty = Number(kForm.qty) || 0;
  const kCost = Number(kForm.unitCost) || 0;
  const kExtra = Number(kForm.extraAmount) || 0;
  const kValid = kForm.supplier && kForm.product && kForm.dest && Number.isInteger(kQty) && kQty > 0 && kForm.unitCost !== "" && kCost >= 0 && kExtra >= 0;
  const lQty = Number(lForm.qty) || 0;
  const lCost = Number(lForm.unitCost) || 0;
  const lExtra = Number(lForm.extraAmount) || 0;
  const lValid = lForm.supplier && lForm.what.trim() && Number.isInteger(lQty) && lQty > 0 && lForm.unitCost !== "" && lCost >= 0 && lExtra >= 0;
  const refCost = canViewFinance && kForm.product ? Number(kForm.product.floor?.cost || kForm.product.wh?.cost) || 0 : 0;
  const pendingLots = (lots || []).filter(l => l.status === "pendiente");

  const supplierSelect = (value, onChange) => (
    <div>
      <label className={LABEL}>Proveedor *</label>
      <select value={value} onChange={e => onChange(e.target.value)} className={INPUT}>
        <option value="">Elegir…</option>
        {suppliers.map(s => <option key={s.id} value={s.id}>{s.name} · {s.ruc || s.contact || s.phone || "Proveedor"} · {s.id.slice(-6)}</option>)}
      </select>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
        {canManageSuppliers && canPurchase && (
          <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5">
            <div className="grid grid-cols-2 gap-2 mb-4">
              {[{ id: "known", label: "Prenda conocida", icon: <Shirt size={13} /> }, { id: "lot", label: "Lote surtido", icon: <Boxes size={13} /> }].map(({ id, label, icon }) => (
                <button key={id} type="button" onClick={() => setMode(id)} aria-pressed={mode === id}
                  className={`flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-semibold border transition-colors ${mode === id ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-800 border-slate-600 text-slate-300 hover:border-slate-500"}`}>
                  {icon}{label}
                </button>
              ))}
            </div>

            <div className="space-y-4">
              <StatusLine error={error} msg={msg} />

              {mode === "known" ? (
                <>
                  {supplierSelect(kForm.supplier, v => setKForm(f => ({ ...f, supplier: v })))}
                  <div>
                    <label className={LABEL}>Prenda / variante *</label>
                    <VariantPicker index={variantIndex} value={kForm.product} onChange={product => setKForm(f => ({ ...f, product }))} />
                    {kForm.product && (
                      <p className="text-[11px] text-slate-500 mt-1.5">
                        Stock actual — Piso: <span className="font-mono text-slate-300">{kForm.product.floor ? kForm.product.floorStock : "no existe"}</span> · Almacén: <span className="font-mono text-slate-300">{kForm.product.wh ? kForm.product.whStock : "no existe"}</span>
                        {refCost > 0 && <> · Costo actual <span className="font-mono text-amber-400">{formatMoney(refCost, sym)}</span> (se recalcula como promedio ponderado)</>}
                      </p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={LABEL}>Ubicación destino *</label>
                      <select value={kForm.dest} onChange={e => setKForm(f => ({ ...f, dest: e.target.value }))} className={INPUT}>
                        <option value="">Elegir…</option>
                        <option value="piso">Piso de venta</option>
                        {warehouseLocations.map(l => <option key={l.id} value={l.id}>Almacén · {l.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className={LABEL}>Cantidad *</label>
                      <input type="number" min="1" step="1" value={kForm.qty} onChange={e => setKForm(f => ({ ...f, qty: e.target.value }))} className={INPUT} />
                    </div>
                  </div>
                  <div>
                    <label className={LABEL}>Costo unitario ({sym}) *</label>
                    <input type="number" min="0" step="0.01" value={kForm.unitCost} onChange={e => setKForm(f => ({ ...f, unitCost: e.target.value }))} className={INPUT} />
                  </div>
                  <ExtraCostSection form={kForm} setForm={setKForm} sym={sym} />
                  <PaymentPicker value={kForm.payment} onChange={payment => setKForm(f => ({ ...f, payment }))} />
                  <div>
                    <label className={LABEL}>Nota (opcional)</label>
                    <input value={kForm.note} onChange={e => setKForm(f => ({ ...f, note: e.target.value }))} placeholder="N° de guía, observaciones…" className={INPUT} />
                  </div>
                  {kQty > 0 && kForm.unitCost !== "" && (
                    <PurchaseTotal subtotal={kQty * kCost} extra={kExtra} extraType={kForm.extraType} sym={sym} />
                  )}
                  <button onClick={onSubmitKnown} disabled={!kValid || saving}
                    className="w-full py-3 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-xl transition-colors flex items-center justify-center gap-2">
                    {saving && <Loader2 size={16} className="animate-spin" />}
                    {success ? <><CheckCircle size={16} />¡Guardado!</> : "Registrar Compra"}
                  </button>
                </>
              ) : (
                <>
                  <p className="text-[11px] text-slate-400">Para cuando compras a granel y todavía no sabes qué talla, color o prenda exacta trae — regístrala así, y clasifícala de a poco más abajo a medida que la desempacas.</p>
                  {supplierSelect(lForm.supplier, v => setLForm(f => ({ ...f, supplier: v })))}
                  <div>
                    <label className={LABEL}>¿Qué es? *</label>
                    <input value={lForm.what} onChange={e => setLForm(f => ({ ...f, what: e.target.value }))} placeholder="Ej: Fardo de polos surtido, 3 tallas" className={INPUT} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={LABEL}>Cantidad total *</label>
                      <input type="number" min="1" step="1" value={lForm.qty} onChange={e => setLForm(f => ({ ...f, qty: e.target.value }))} className={INPUT} />
                    </div>
                    <div>
                      <label className={LABEL}>Costo unitario ({sym}) *</label>
                      <input type="number" min="0" step="0.01" value={lForm.unitCost} onChange={e => setLForm(f => ({ ...f, unitCost: e.target.value }))} className={INPUT} />
                    </div>
                  </div>
                  <ExtraCostSection form={lForm} setForm={setLForm} sym={sym} />
                  <PaymentPicker value={lForm.payment} onChange={payment => setLForm(f => ({ ...f, payment }))} />
                  <div>
                    <label className={LABEL}>Nota (opcional)</label>
                    <input value={lForm.note} onChange={e => setLForm(f => ({ ...f, note: e.target.value }))} placeholder="N° de guía, observaciones…" className={INPUT} />
                  </div>
                  {lQty > 0 && lForm.unitCost !== "" && (
                    <PurchaseTotal subtotal={lQty * lCost} extra={lExtra} extraType={lForm.extraType} sym={sym} />
                  )}
                  <button onClick={onSubmitLot} disabled={!lValid || saving}
                    className="w-full py-3 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-xl transition-colors flex items-center justify-center gap-2">
                    {saving && <Loader2 size={16} className="animate-spin" />}
                    {success ? <><CheckCircle size={16} />¡Guardado!</> : "Registrar Lote"}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Últimas compras */}
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5 flex flex-col">
          <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2"><History size={15} className="text-amber-400" />Últimas compras</h3>
          <div className="flex-1 space-y-2 overflow-y-auto max-h-[520px]">
            <PurchasePage key={revision} companyId={companyId} initialRows={purchases}>{rows=>
              rows.length === 0 ? (
              <div className="text-center py-10 text-slate-500">
                <Truck size={28} className="mx-auto mb-2 opacity-30" />
                <p className="text-xs">Sin compras registradas todavía.</p>
              </div>
            ) : rows.map(t => (
              <div key={t.id} className="p-3 bg-slate-900/40 border border-slate-700/40 rounded-xl">
                <div className="flex items-start justify-between gap-2 mb-1">
                  <p className="text-sm font-semibold text-slate-200 truncate">{t.product}</p>
                  {canViewFinance && <span className="font-bold font-mono text-red-400 flex-shrink-0">- {formatMoney(t.total, sym)}</span>}
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span>{t.date}{t.time ? ` · ${t.time}` : ""}</span>
                  <span className="truncate">x{t.qty} · {t.supplier || "—"}</span>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-slate-700/70 text-slate-300">
                    {t.target === "lote" ? "Lote surtido" : t.target === "almacen" ? `Almacén${t.locationName ? ` · ${t.locationName}` : ""}` : "Piso de venta"}
                  </span>
                  {t.paymentMethod && <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-slate-700/70 text-slate-300">{t.paymentMethod}</span>}
                  {canViewFinance && Number(t.extraCost) > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      Incluye {extraCostLabel(t.extraCostType).toLowerCase()} {formatMoney(t.extraCost, sym)}
                    </span>
                  )}
                </div>
                {canViewFinance && t.note && <p className="text-xs text-slate-500 mt-1 italic">{t.note}</p>}
              </div>
            ))}</PurchasePage>
          </div>
        </div>
      </div>

      {/* Lotes por clasificar */}
      {pendingLots.length > 0 && (
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5">
          <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-2"><Boxes size={15} className="text-amber-400" />Lotes por clasificar <span className="text-xs font-normal text-slate-500">({pendingLots.length})</span></h3>
          <div className="space-y-2">
            {pendingLots.map(lot => {
              const done = lot.qtyClassified; const pct = Math.round((done / lot.qtyTotal) * 100);
              const isOpen = openLot === lot.id;
              return (
                <div key={lot.id} className="p-3 bg-slate-900/40 border border-slate-700/40 rounded-xl">
                  <button type="button" onClick={() => setOpenLot(isOpen ? null : lot.id)} className="w-full text-left" aria-expanded={isOpen}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-200 truncate">{lot.description}</p>
                        <p className="text-[11px] text-slate-500">{lot.date} · {lot.supplierName || "—"}{canViewFinance ? ` · ${formatMoney(lot.unitCost, sym)} c/u` : ""}</p>
                      </div>
                      <span className="flex items-center gap-1 text-xs font-mono text-amber-400 flex-shrink-0">{done}/{lot.qtyTotal}{isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</span>
                    </div>
                    <div className="h-1.5 bg-slate-700 rounded-full mt-2 overflow-hidden"><div className="h-full bg-amber-500" style={{ width: `${pct}%` }} /></div>
                  </button>
                  {isOpen && canManageSuppliers && (
                    <>
                      <LotClassifier key={lot.id+"-"+lot.qtyClassified} lot={lot} index={variantIndex} locations={warehouseLocations} onClassify={onClassify} />
                      {canDelete && lot.qtyClassified === 0 && <CancelLot canViewFinance={canViewFinance} lot={lot} onCancelLot={onCancelLot} />}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
