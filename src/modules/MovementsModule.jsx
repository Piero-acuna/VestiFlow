import {usePlan} from "../components/planContext";
import HistoryReminder from "../components/HistoryReminder";
import {temporarySession} from "../lib/cashSession";
import { sellableProducts, lineLimit } from "../utils/availability";
import { issueError, issueDates, lineAmounts } from "../utils/sunatValidation";
import { SunatOptions, SunatResult } from "../components/SunatEmitBox";
import { emitEinvoice, openEinvoicePdf, getEinvoiceStatus } from "../services/sunat";
import { assignReceiptNumber } from "../services/firestoreService";
import { emitReceiptDocument } from "../utils/emitReceiptDocument";
import { logAndGetErrorMessage } from "../utils/errors";
import { loadDeviceSettings } from "../lib/deviceSettings";
import CajaTurno from "../components/CajaTurno";
// ─────────────────────────────────────────────────────────────────────────────
// src/modules/MovementsModule.jsx
// Módulo 2 — Movimientos: punto de venta (POS) con carrito, escaneo de
// código de barras, e Historial general.
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
// ─────────────────────────────────────────────────────────────────────────────
import { matchesGarmentSearch } from "../utils/apparel";
import { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from "react";
import {
  ChevronDown, ArrowUp, Search, Plus, ShoppingCart, Package, AlertTriangle, CheckCircle,
  Minus, Trash2, Zap, Clock, BookOpen, Loader2, ScanBarcode,
} from "lucide-react";
import {ops} from "../ops/core";
import {useQuote} from "../ops/useQuote";
import {Checkout} from "../ops/Pos";
import {cartStore,rebuildCart} from "../ops/recovery";
import {useConnection} from "../ops/useConnection";
import { useHistoryPages } from "../hooks/useHistoryPages";
import { blankFilters } from "../utils/historyFilter";
import { StatusBadge, Spinner } from "../components/shared/StatusUI";

import { BarcodeScanner } from "../components/BarcodeUI";
import { PhotoThumb } from "../components/shared/PhotoViewer";
import { useAuth } from "../contexts/AuthContext";
import { formatMoney } from "../utils/currency";
import { getSellablePresentations, findPresentationByCode } from "../utils/packaging";

// ══════════════════════════════════════════════════════════════════════════════
// MODULE 2 — MOVEMENTS
// ══════════════════════════════════════════════════════════════════════════════
const TransactionHistory = lazy(() => import("../components/TransactionHistory"));

function HistoryView({ companyId, products, ...props }) {
  const [filters,setFilters]=useState(blankFilters);
  const {from,to,transactions, product_history:productHistory, warehouse_movements:warehouseMovements, loading, more, error, loadMore}
    = useHistoryPages(companyId,filters,props.canWarehouse,props.canViewFinance,products);
  // La colección compartida también alimenta alertas. Acotar antes de ordenar el historial.
  const supplierRows=useMemo(()=> (props.supplierSales || []).filter(row=>
    (!from || row.date>=from) && (!to || row.date<=to)),[props.supplierSales,from,to]);
  const productAdjustments = useMemo(() => {
    const byId = {};
    products.forEach(p => { byId[p.id] = p; });
    return productHistory
      .filter(h => h.action === "Ajuste +" || h.action === "Ajuste -")
      .map(h => {
        const prod = byId[h.productId];
        return {
          ...h,
          productName: prod?.name || "Producto eliminado",
          sku: prod?.sku || "",
          // Costo ACTUAL del producto × cantidad — es una aproximación (no
          // se guarda el costo histórico exacto de cada ajuste), pero es lo
          // más cercano disponible para reflejar el valor de la merma.
          amount: props.canViewFinance && h.action === "Ajuste -" ? Number(h.qty || 0) * Number(prod?.cost || 0) : null,
        };
      });
  }, [productHistory, products, props.canViewFinance]);

  return <Suspense fallback={<p role="status">Cargando historial…</p>}>
    <TransactionHistory {...props} supplierSales={supplierRows} companyId={companyId} transactions={transactions}
      productAdjustments={productAdjustments} warehouseMovements={warehouseMovements} loading={loading}
      onFilterChange={setFilters} more={more} pageError={error} loadMore={loadMore} />
  </Suspense>;
}

const MovementsModule = ({ ctx, initialHoldId,
  companyId, userName, billing, canPurchase, canSell, canViewFinance, canRefund = false,
  products: physicalProducts, loadingProducts: loadingP, canWarehouse, supplierSales,
}) => {
  const plan=usePlan();
  const [options,setOptions]=useState(() => initialHoldId ? {id:initialHoldId} : {});
  const selectedHold = ctx.list("hold").find(r=>r.id===options.id && r.state==="active");
  const linked = selectedHold?.data;
  const products = useMemo(() => sellableProducts(physicalProducts, ctx.held, linked),
    [physicalProducts, ctx.held, linked]);
  const { companyCurrency, userProfile, currentUser } = useAuth();
  const reader=useMemo(()=>userProfile?.companyId===companyId
    ? loadDeviceSettings(companyId,userProfile?.id).scanner : null,[companyId,userProfile]);
  const currencySymbol = companyCurrency.currencySymbol;
  const innerTabs = [
    canSell     && { id: "sale",     label: "Registrar Venta", icon: <ShoppingCart size={15}/> },
    (canPurchase || canSell) && { id: "history", label: "Historial", icon: <BookOpen size={15}/> },
  ].filter(Boolean);
  const [requestedTab, setMvTab] = useState(innerTabs[0]?.id || "history");
  const mvTab = innerTabs.some(t => t.id === requestedTab) ? requestedTab : innerTabs[0]?.id;

  // ── SALE / POS ─────────────────────────────────────────────────────────────
  const [turno,setTurno] = useState(undefined);
  const [sSearch,      setSSearch]      = useState("");
  const [cart, setCart] = useState(() => {
    if (!initialHoldId) return [];
    const hold = ctx.list("hold").find(r => r.id === initialHoldId && r.state === "active");
    const item = products.find(p => p.id === hold?.data.product);
    if (!item || !hold || item.stock < Number(hold.data.qty)) return [];
    const unit = getSellablePresentations(item).find(p => Number(p.multiplier) === 1);
    if (!unit) return [];
    return [{ id: item.id, name: item.name, sku: item.sku, description: item.description,
      photos: item.photos || [], stock: item.stock, unitType: item.unitType || "unidad",
      presentationId: unit.id, presentationName: unit.name, multiplier: 1,
      price: Number(unit.price), qty: Number(hold.data.qty) }];
  });
  const [sSaving,      setSSaving]      = useState(false);
  const [sSuccess,     setSSuccess]     = useState(false);

  // BUG QUE ESTO CORRIGE: el carrito guarda una "foto" de cada producto al
  // agregarlo (precio, nombre, stock). Si alguien cambia el precio de ese
  // producto (otro empleado, otra pestaña) MIENTRAS sigue en el carrito de
  // una venta que todavía no se cobra, el carrito se quedaba mostrando el
  // precio VIEJO — el cobro real nunca corría riesgo (record_sale siempre
  // recalcula el precio actual server-side, nunca confía en lo que manda
  // el carrito), pero el cajero podía ver un total distinto al que
  // finalmente se registraba. `products` es una prop en vivo (suscripción
  // en tiempo real desde InventorySystem.jsx), así que acá se mantiene
  // cada ítem del carrito sincronizado con los datos actuales mientras
  // siga en él — y si un producto se agotó o se borró mientras tanto, se
  // ajusta la cantidad o se lo saca del carrito en vez de dejarlo con
  // datos que ya no existen.
  const [previousProducts, setPreviousProducts] = useState(products);
  if (previousProducts !== products) {
    setPreviousProducts(products);
    const byId = new Map(products.map(p => [p.id, p]));
    setCart(prev => {
      let changed = false;
      const next = prev
        .filter(item => {
          const stillExists = byId.has(item.id);
          if (!stillExists) changed = true;
          return stillExists;
        })
        .map(item => {
          const live = byId.get(item.id);
          const liveStock = live.stock || 0;
          const liveUnitType = live.unitType || "unidad";
          // La presentación vendida puede haber cambiado de precio, o
          // incluso haber sido borrada (se editó el producto mientras
          // seguía en el carrito) — se re-resuelve contra las
          // presentaciones vendibles ACTUALES; si ya no existe, se cae a
          // la presentación base ("Unidad"/"Kg") en vez de dejar el ítem
          // con datos que ya no corresponden a nada.
          const livePresentations = getSellablePresentations(live);
          const livePres = livePresentations.find(p => p.id === item.presentationId) || livePresentations[0];
          const liveMultiplier = Number(livePres?.multiplier) || 1;
          const livePrice = Number(livePres?.price) || 0;
          const rawMaxQty = liveStock / liveMultiplier;
          const maxQty = liveUnitType === "peso" ? rawMaxQty : Math.floor(rawMaxQty);
          const cappedQty = Math.min(item.qty, maxQty);
          if (
            liveStock !== item.stock || livePrice !== item.price || liveMultiplier !== item.multiplier || livePres?.id !== item.presentationId ||
            live.name !== item.name || live.description !== item.description || (live.photos?.[0] || "") !== (item.photos?.[0] || "") || cappedQty !== item.qty || liveUnitType !== item.unitType
          ) {
            changed = true;
            return {
              ...item, price: livePrice, multiplier: liveMultiplier, presentationId: livePres?.id,
              presentationName: livePres?.name, name: live.name, description: live.description, photos: live.photos || [],
              stock: liveStock, qty: cappedQty, unitType: liveUnitType,
            };
          }
          return item;
        })
        .filter(item => item.qty > 0);
      return changed ? next : prev;
    });
  }
  const [paymentMethod, setPaymentMethod] = useState("Efectivo");
  const NO_SUNAT = { on: false, tipoDoc: "03", numDoc: "", name: "", address: "" };
  const [sunatStatus, setSunatStatus] = useState(null);
  const sunatEnabled = sunatStatus?.enabled === true;
  const [checkAttempt, setCheckAttempt] = useState(0);
  const emitting = useRef(false);
  const [sunatOpts,    setSunatOpts]    = useState(NO_SUNAT);
  const [sunatState,   setSunatState]   = useState(null); // { status, result, ids, busy }
  useEffect(() => {
    let alive = true;
    let sequence = 0;
    const check = async () => {
      if (!canSell) return;
      const request = ++sequence;
      try {
        const status = await getEinvoiceStatus(companyId);
        if (alive && request === sequence) setSunatStatus(status);
      } catch {
        if (alive && request === sequence) setSunatStatus({ error: true });
      }
    };
    check();
    // Si el Dueño activa la facturación electrónica en el Panel, se refleja al volver a esta pestaña (sin recargar).
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    return () => { alive = false; document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", check); };
  }, [companyId, canSell, checkAttempt]);

  const runSunat = async (ids, opts) => {
    if (emitting.current) return;
    const problem = issueError(opts);
    if (problem) {
      setSunatState({ status: "done", ids, opts, result: { ok: false, error: problem } });
      return;
    }
    emitting.current = true;
    setSunatState({ status: "emitting", ids, result: null });
    let result;
    try {
      result = await emitEinvoice(companyId, {
        fromCheckout: true, transactionIds: ids, tipoDoc: opts.tipoDoc,
        client: { numDoc: opts.numDoc, name: opts.name, address: opts.address },
      });
    } catch (err) {
      result = { ok: false, retryable: true, error: logAndGetErrorMessage(err, "Error al emitir comprobante electrónico:", "No se pudo emitir el comprobante electrónico.") };
    }
    emitting.current = false;
    if (typeof result?.ok !== "boolean" || result.document?.status === "pending" ||
        (result.ok && (!result.document?.number || result.document.status !== "accepted"))) {
      result = { ok: false, pending: true, error: "Confirma el estado en Panel → Facturación antes de continuar." };
    }
    setSunatState({ status: "done", ids, opts, result, busy: false });
  };
  const retrySunat = () => sunatState?.ids && runSunat(sunatState.ids, sunatState.opts);
  const viewSunatPdf = async () => {
    const id = sunatState?.result?.document?.id;
    if (!id) return;
    setSunatState(s => ({ ...s, result: { ...s.result, pdfError: null }, busy: true }));
    try { await openEinvoicePdf(companyId, id); }
    catch (err) { setSunatState(s => s?.result?.document?.id !== id ? s : ({ ...s, result: { ...s.result, pdfError: logAndGetErrorMessage(err, "Error al abrir el PDF:", "No se pudo abrir el PDF.") } })); }
    setSunatState(s => (s ? { ...s, busy: false } : s));
  };
  const [receiptNotice,setReceiptNotice]=useState("");
  const saleOptions={...sunatOpts,issueDate:issueDates().today};
  const [saleError,    setSaleError]    = useState("");
  const online=useConnection();
  const operator=currentUser?.uid || userProfile?.id;
  const store=useMemo(()=>cartStore(companyId,operator),[companyId,operator]);
  const [recovery,setRecovery]=useState(()=>canSell ? store.read() : null);
  const [feedback,setFeedback]=useState("");
  const [checking,setChecking]=useState(false);
  const submitting=useRef(false);
  const lastCart=useRef(false);
  useEffect(()=>{
    if (!canSell || sSaving || sSuccess || recovery || submitting.current || loadingP) return;
    if (!cart.length && !lastCart.current) return;
    if (!cart.length && !physicalProducts.length && lastCart.current) {
      setRecovery(store.read());
      return;
    }
    try {
      store.save(cart,options.id);
      lastCart.current=!!cart.length;
    } catch {
      setRecovery(store.read() || {blocked:true});
    }
  },[store,cart,options.id,sSaving,sSuccess,recovery,canSell,loadingP,physicalProducts.length]);
  useEffect(()=>{
    function sync(e) {
      if (e.key!==store.key || submitting.current) return;
      const record=store.read();
      if (record?.request || recovery?.request) {
        setRecovery(record);
        setCart([]);
        setOptions({});
        lastCart.current=false;
        setFeedback("El estado de la venta cambió en otra pestaña. Revisa Historial.");
      }
    }
    window.addEventListener("storage",sync);
    return ()=>window.removeEventListener("storage",sync);
  },[store,recovery]);

  function restoreDraft() {
    const record=store.read();
    if (!record || record.blocked || record.request) {setRecovery(record);return;}
    const hold=record.hold && ctx.list("hold").find(h=>h.id===record.hold && h.state==="active");
    if (record.hold && !hold) {
      setFeedback("La reserva no está disponible. Revisa Reservas antes de continuar.");
      return;
    }
    const rows=rebuildCart(record.lines,sellableProducts(physicalProducts,ctx.held,hold?.data));
    if (!rows.length) {setFeedback("Las prendas ya no están disponibles. Actualiza el inventario o descarta el borrador.");return;}
    setOptions(hold ? {id:hold.id} : {});
    setCart(rows);
    setPaymentMethod("Efectivo");
    setRecovery(null);
    setFeedback("Carrito recuperado con el stock y los precios actuales. Revisa cantidades, descuentos, pago y facturación antes de cobrar.");
  }
  async function resolvePending() {
    if (checking || !online) return;
    setChecking(true);
    try {
      const status=await store.resolve(recovery.request);
      lastCart.current=false;
      setCart([]);setOptions({});setSaleError("");setPaymentMethod("Efectivo");
      setRecovery(store.read());
      setFeedback(status==="confirmed"
        ? "Venta registrada. No vuelvas a cobrar. Revisa Historial y el estado del comprobante."
        : "Venta sin registrar. El intento anterior quedó cerrado. Verifica el pago recibido antes de continuar.");
      ctx.reload();
    } catch (err) { setFeedback(err.message); }
    finally { setChecking(false); }
  }
  const [showScanner,  setShowScanner]  = useState(false);
  const [scanFeedback, setScanFeedback] = useState(""); // mensaje tras escanear

  const recentProducts = useMemo(() => products.filter(p => p.stock > 0).slice(0, 9), [products]);
  const sFiltered = useMemo(() => {
    const rows = [];
    if (sSearch) for (const p of products) {
      if (p.stock > 0 && matchesGarmentSearch(p,sSearch)) rows.push(p);
      if (rows.length === 6) break;
    }
    return rows;
  }, [products,sSearch]);

  const price=useQuote(companyId,cart,{...options,online,checkout:true,
    revision:JSON.stringify([options.revision,ctx.revision,cart.map(i=>[i.price,i.stock,i.multiplier])])});

  const missingItem = selectedHold && !cart.some(i => i.id===selectedHold.data.product && Number(i.qty)*i.multiplier>=Number(selectedHold.data.qty));
  const unavailableHold = !!options.id && (!selectedHold || missingItem || (price.quote && Number(selectedHold.data.paid) > Number(price.quote.total)));
  const cartTotal=price.quote?.total ?? cart.reduce((s,i)=>s+i.price*i.qty,0);


  // Agrega una PRESENTACIÓN de un producto al carrito (no el producto
  // "pelado") — cada combinación producto+presentación es su propia línea,
  // así "Galleta — Unidad" y "Galleta — Pack" pueden convivir en el mismo
  // carrito. `qty` en el carrito es "cuántas de esa presentación" (ej. 2
  // Packs); el tope real es en unidades base (maxQty = stock / multiplier).
  // Productos por Peso (unitType="peso"): el tope NO se redondea hacia
  // abajo (Math.floor) — con stock 10.5 kg se puede vender exactamente
  // 10.5, no solo 10 — y el cajero escribe el peso exacto en vez de tocar
  // "+1" (ver el input decimal en el render del carrito, más abajo).
  const addToCart = useCallback((product, presentation) => {
    setSSearch("");
    const multiplier = Number(presentation.multiplier) || 1;
    const unitType = product.unitType || "unidad";
    setCart(prev => {
      const maxQty = lineLimit(prev, product.id, presentation.id, product.stock, multiplier, unitType);
      if (maxQty <= 0) return prev;
      const ex = prev.find(i => i.id === product.id && i.presentationId === presentation.id);
      return ex
        ? prev.map(i => (i === ex ? { ...i, qty: Math.min(i.qty + 1, maxQty) } : i))
        : [...prev, {
            id: product.id, name: product.name, sku: product.sku, description: product.description, photos: product.photos || [],
            stock: product.stock || 0, unitType,
            presentationId: presentation.id, presentationName: presentation.name, multiplier,
            price: Number(presentation.price) || 0, qty: Math.min(1, maxQty),
          }];
    });
  }, []);

  const handleBarcodeScan = useCallback((code) => {
    setShowScanner(false);
    const found = findPresentationByCode(products, code);
    if (found) {
      const { product, presentation } = found;
      const reserved = cart.reduce((units, line) => line.id === product.id
        ? units + Number(line.qty || 0) * Number(line.multiplier || 1) : units, 0);
      if (reserved > 0 && reserved + Number(presentation.multiplier || 1) > Number(product.stock) + 1e-9) {
        setScanFeedback("⚠️ No hay stock suficiente para añadir otra unidad de esta presentación.");
      } else if (product.stock <= 0 || Number(presentation.multiplier) > product.stock) {
        setScanFeedback(`⚠️ "${product.name}" ${presentation.name !== "Unidad" ? `(${presentation.name}) ` : ""}está agotado`);
      } else {
        addToCart(product, presentation);
        setScanFeedback(`✅ "${product.name}"${presentation.name !== "Unidad" ? ` — ${presentation.name}` : ""} agregado al carrito`);
      }
    } else {
      setScanFeedback(`❌ No se encontró producto con código: ${code}`);
    }
    setTimeout(() => setScanFeedback(""), 3500);
  }, [products, cart, addToCart]);

  const handleSale = async () => {
    if (!online || recovery || submitting.current || !price.quote || unavailableHold || !turno || sSaving || sSuccess || cart.length === 0) return;
    if (emitting.current || (saleOptions.on && (!sunatEnabled || sunatStatus.igvIncluded === false))) return;
    const electronic=sunatEnabled && saleOptions.on;
    if(electronic && issueError(saleOptions))return setSaleError(issueError(saleOptions));
    setFeedback("");
    setReceiptNotice("");
    // El input decimal de los ítems por Peso permite quedar momentáneamente
    // vacío mientras se escribe (para poder borrar el "0" y tecliar "0.35")
    // — se corrige recién al perder el foco (onBlur). Si el cajero le da a
    // "Cobrar" ANTES de eso (ej. tocó Enter o el botón sin salir del
    // campo), acá se bloquea en vez de mandar una cantidad vacía/0 al RPC.
    if (cart.some(i => !i.qty || Number(i.qty) <= 0)) {
      setSaleError("Hay un producto con cantidad vacía o en 0 en el carrito. Corrígela antes de cobrar.");
      return;
    }
    submitting.current=true;
    let pending;
    setSSaving(true);
    setSaleError("");
    try {
      // Clave de idempotencia: si el envío se repite (corte de red, doble toque) el servidor
      // devuelve la venta ya registrada en vez de cobrar dos veces.
      const hold=selectedHold;
      const due=Number(Math.max(0,cartTotal-Number(hold?.data.paid||0)).toFixed(2));
      if(paymentMethod==="Efectivo"&&options.received&&Number(options.received)<due)throw new Error("Efectivo insuficiente");
      const split=paymentMethod==="Mixto"
        ? Object.fromEntries(Object.entries(options.split||{}).filter(([,n])=>Number(n)>0).map(([m,n])=>[m,Number(n)]))
        : due>0 ? {[paymentMethod]:due} : {};
      pending=await store.begin(cart,options.id);
      const result=await ops(companyId,"sale",{...JSON.parse(price.key),turno,
        id:options.id||"",split,quote:price.quote},pending.request);
      store.finish(pending.request);
      lastCart.current=false;
      pending=null;
      ctx.reload();
      setSSuccess(true);
      const saleIds=result.ids;
      setSunatOpts({ ...NO_SUNAT, on: saleOptions.on, tipoDoc: saleOptions.tipoDoc });
      if(electronic) {
        void runSunat(saleIds,saleOptions);
      } else if (billing?.razonSocial) {
        try {
          const { number: invoiceNumber } = await assignReceiptNumber(companyId, "transaction", saleIds, userName);
          await emitReceiptDocument({
            billing,
            docType: "VENTA",
            partyLabel: "Cliente",
            partyName: result.client,
            items: cart.map((i,index) => ({
              name: i.presentationName && i.presentationName !== "Unidad" ? `${i.name} — ${i.presentationName}` : i.name,
              description: [i.description,price.quote.lines[index].discount ? "Descuento S/ "+price.quote.lines[index].discount : ""].filter(Boolean).join(" · "),
              qty:i.qty,unitPrice:price.quote.lines[index].total/i.qty,total:price.quote.lines[index].total,
            })),
            total: cartTotal,
            invoiceNumber,
            paymentMethod: Object.entries(result.split).map(([m,n])=>m+" "+n).join(" + "),
            currencySymbol,
          });

        } catch {
          setReceiptNotice("Venta registrada. No se pudo generar el comprobante interno. Reimprime desde Historial.");
        }
      }
      setTimeout(()=>{submitting.current=false;setSSuccess(false); setOptions({}); setCart([]); setPaymentMethod("Efectivo");}, 1800);

    } catch (err) {
      submitting.current=false;
      if (err.message?.includes("Abre un turno")) setTurno(null);
      ctx.reload();
      // Un rechazo explícito de la transacción permite corregir el carrito.
      // Ante una respuesta incierta, resolver la clave antes de volver a vender.
      if (pending && err.code==="P0001" && !/otros datos/i.test(err.message)) {
        try {store.finish(pending.request,true);pending=null;} catch { /* mantener el bloqueo */ }
      }
      const stored=store.read();
      if (pending || stored?.request || stored?.blocked) {
        setRecovery(stored?.request || stored?.blocked ? stored : pending);
        setFeedback("Confirma el estado del intento anterior antes de volver a cobrar.");
      } else setSaleError(err.message || "Revisa la operación antes de reintentar.");
    }
    setSSaving(false);
  };

  return (
    <div className="vf-sales space-y-5">
      {canSell && mvTab==="sale" && <CajaTurno key={companyId} companyId={companyId} isOwner={ctx.owner} turno={turno} setTurno={setTurno}/>}
      {/* Tabs internos */}
      <div className="vf-sales-tabs flex flex-wrap gap-1 bg-slate-800/60 p-1 rounded-xl border border-slate-700/50 w-full sm:w-fit">
        {innerTabs.map(t => (
          <button key={t.id} aria-pressed={mvTab === t.id} onClick={() => setMvTab(t.id)}
            className={`flex items-center justify-center gap-2 flex-1 sm:flex-none px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all whitespace-nowrap ${mvTab === t.id ? "bg-amber-500 text-slate-900" : "text-slate-400 hover:text-slate-200"}`}>
            {t.icon}{t.label}
          </button>
        ))}
      </div>

      {/* ── SALE / POS ── */}
      {mvTab==="sale" && !online && <p role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-300">Sin conexión. Puedes preparar el carrito. La venta requiere conexión y confirmación manual.</p>}
      {mvTab==="sale" && feedback && <p role="status" className="rounded-xl bg-slate-800 p-3 text-sm text-slate-100">{feedback}</p>}
      {mvTab==="sale" && recovery && <section className="space-y-3 rounded-xl border border-amber-500/40 bg-slate-800 p-5">
        <h3 className="font-semibold text-white">{recovery.blocked ? "Almacenamiento no disponible" : recovery.request ? "Venta pendiente de verificación" : "Carrito sin finalizar"}</h3>
        {recovery.blocked ? <p>Habilita el almacenamiento del navegador y recarga la página. Verifica las ventas recientes antes de cobrar.</p>
          : recovery.request ? <>
            <p>Verifica si se registró la venta. Si no se registró, se cerrará el intento para evitar duplicados.</p>
            <button className="rounded-lg bg-amber-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50" disabled={!online || checking} onClick={resolvePending}>{checking ? "Consultando…" : "Verificar venta"}</button>
          </> : <>
            <p>{recovery.lines.length} líneas guardadas en este navegador. Se volverán a consultar los precios y las existencias.</p>
            <div className="flex flex-wrap gap-3">
              <button className="rounded-lg bg-amber-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50" disabled={loadingP || !online} onClick={restoreDraft}>Recuperar carrito</button>
              <button className="rounded-lg border border-slate-500 px-4 py-2" onClick={()=>{try {store.save([]);if(!initialHoldId){setCart([]);setOptions({});}setRecovery(null);setFeedback("");setSaleError("");} catch {setRecovery(store.read());}}}>Descartar borrador</button>
            </div>
          </>}
      </section>}
      {mvTab==="sale" && !recovery && !sSuccess && cart.length>0 && <button className="vf-cart-jump" disabled={sSaving}
        onClick={()=>{const el=document.getElementById("vf-cart");el?.focus({preventScroll:true});el?.scrollIntoView({block:"start"});}}>
        <ShoppingCart size={18} className="text-amber-400"/> Ver carrito ({cart.length})
        <strong aria-live="polite">{price.quote ? formatMoney(cartTotal,currencySymbol) : !online ? "Sin conexión" : price.error ? "Revisar" : "Calculando…"}</strong>
        <ChevronDown size={16}/>
      </button>}
      {mvTab === "sale" && !recovery && (
        <div inert={sSaving || sSuccess ? true : undefined} className="vf-pos grid md:grid-cols-5 gap-5">
          <div className="md:col-span-2 space-y-4">
            <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-bold text-white flex items-center gap-2"><Search size={16} className="text-amber-400" />Buscar Producto</h3>
                {/* Botón escanear */}
                <button onClick={() => setShowScanner(true)}
                  className="flex items-center gap-2 px-3 py-2 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/40 text-amber-400 rounded-lg text-xs font-semibold transition-colors">
                  <ScanBarcode size={14} /> Escanear
                </button>
              </div>

              {/* Feedback de escaneo */}
              {scanFeedback && (
                <div role="status" className={`mb-3 px-3 py-2 rounded-lg text-xs font-medium border ${scanFeedback.startsWith("✅") ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : scanFeedback.startsWith("⚠️") ? "bg-amber-500/10 border-amber-500/30 text-amber-400" : "bg-red-500/10 border-red-500/30 text-red-400"}`}>
                  {scanFeedback}
                </div>
              )}

              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input id="vf-search" value={sSearch} aria-label="Buscar producto o escanear código" onKeyDown={e=>{
                  if (!reader?.enabled || reader.connection==="wifi" || e.key!=="Enter" || e.nativeEvent.isComposing || e.repeat || sSaving || sSuccess) return;
                  const code=e.currentTarget.value.trim();
                  if(!code)return;
                  e.preventDefault();
                  setSSearch("");
                  handleBarcodeScan(code);
                }} onChange={e => setSSearch(e.target.value)} placeholder="Nombre, SKU o código de barras…"
                  className="w-full pl-9 pr-4 py-3 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 placeholder-slate-400 focus:outline-none focus:border-amber-500 transition-colors" />
              </div>

              {sSearch ? (
                <div className="mt-3 space-y-2">
                  {sFiltered.length === 0 && <p className="text-slate-500 text-sm text-center py-4">Sin resultados</p>}
                  {sFiltered.slice(0, 6).map(p => {
                    const presentations = getSellablePresentations(p);
                    const single = presentations.length === 1 ? presentations[0] : null;
                    return (
                      <div key={p.id}
                        className={`w-full text-left p-3 bg-slate-700/50 border border-slate-600/50 rounded-xl transition-all ${single ? "hover:bg-slate-700 hover:border-amber-500/40 cursor-pointer" : ""}`}
                        {...(single ? { onClick: () => addToCart(p, single) } : {})}>
                        <div className="flex items-center gap-3 group">
                          <PhotoThumb photos={p.photos} title={p.name} />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-medium text-slate-200 group-hover:text-amber-400 transition-colors">{p.name}</p>
                              <StatusBadge status={p.status} />
                            </div>
                            <p className="text-xs text-slate-500 font-mono">{p.sku} · Disponible: {p.stock}</p>
                            {p.description && <p className="text-xs text-slate-500 truncate mt-0.5">{p.description}</p>}
                          </div>
                          {single && (
                            <>
                              <p className="text-sm font-bold font-mono text-amber-400 mr-2">{formatMoney(single.price, currencySymbol)}</p>
                              <button type="button" className="vf-add" aria-label={"Añadir "+p.name} onClick={e=>{e.stopPropagation();addToCart(p,single);}}><Plus size={16}/></button>
                            </>
                          )}
                        </div>
                        {!single && (
                          <div className="flex flex-wrap gap-1.5 mt-2.5">
                            {presentations.map(pres => {
                              const maxQty = lineLimit(cart, p.id, pres.id, p.stock, pres.multiplier, p.unitType);
                              return (
                                <button key={pres.id} type="button" disabled={maxQty < 1} onClick={() => addToCart(p, pres)}
                                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-amber-500/10 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-600 hover:border-amber-500/40 rounded-lg text-xs font-semibold text-slate-300 hover:text-amber-400 transition-colors flex items-center gap-1.5">
                                  {pres.name} <span className="font-mono text-amber-400">{formatMoney(pres.price, currencySymbol)}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-4">
                  <p className="text-xs text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                    <Clock size={11} className="text-amber-400" />Disponibles · Toca para añadir
                  </p>
                  {loadingP ? <Spinner /> : (
                    <div className="vf-shelf grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {recentProducts.map(p => {
                        const presentations = getSellablePresentations(p);
                        const single = presentations.length === 1 ? presentations[0] : null;
                        // Mismos umbrales visuales que StatusBadge (En Stock /
                        // Stock Bajo / Agotado), pero como color de texto simple
                        // acá — así el cajero ve de un vistazo qué le queda
                        // justo, sin tener que abrir el producto en Inventario.
                        const stockColor = p.stock <= (p.minStock ?? 0) ? "text-amber-400" : "text-emerald-400";
                        return (
                          <div key={p.id}
                            className={`p-3 bg-slate-700/40 border border-slate-600/40 rounded-xl transition-all text-left group ${single ? "hover:bg-slate-700 hover:border-amber-500/40 cursor-pointer" : ""}`}
                            {...(single ? { onClick: () => addToCart(p, single) } : {})}>
                            {p.photos?.[0]
                              ? <PhotoThumb photos={p.photos} title={p.name} className="w-full aspect-[4/5] mb-2" />
                              : (
                                <div className="w-8 h-8 bg-slate-600 rounded-lg flex items-center justify-center mb-2">
                                  <Package size={14} className="text-slate-400 group-hover:text-amber-400 transition-colors" />
                                </div>
                              )}
                            <p className="text-xs font-semibold text-slate-200 leading-tight line-clamp-2 group-hover:text-amber-400 transition-colors">{p.name}</p>
                            {p.sku && <p className="text-[10px] text-slate-500 font-mono truncate">{p.sku}</p>}
                            {p.description && <p className="text-[11px] text-slate-500 leading-tight line-clamp-1 mt-0.5">{p.description}</p>}
                            {single ? (
                              <>
                                <p className="text-xs font-bold font-mono text-amber-400 mt-1.5">{formatMoney(single.price, currencySymbol)}</p>
                                <div className="flex items-center justify-between mt-1">
                                  <span className={`text-xs font-mono ${stockColor}`}>Disponible: {p.stock}</span>
                                  <button type="button" className="vf-add" aria-label={"Añadir "+p.name} onClick={e=>{e.stopPropagation();addToCart(p,single);}}><Plus size={16}/></button>
                                </div>
                              </>
                            ) : (
                              <>
                                <span className={`text-[10px] font-mono block mt-1.5 ${stockColor}`}>Disponible: {p.stock}</span>
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {presentations.map(pres => {
                                    const maxQty = lineLimit(cart, p.id, pres.id, p.stock, pres.multiplier, p.unitType);
                                    return (
                                      <button key={pres.id} type="button" disabled={maxQty < 1} onClick={() => addToCart(p, pres)}
                                        className="px-1.5 py-1 bg-slate-800 hover:bg-amber-500/10 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-600 hover:border-amber-500/40 rounded text-[10px] font-semibold text-slate-300 hover:text-amber-400 transition-colors">
                                        {pres.name} <span className="font-mono text-amber-400">{formatMoney(pres.price, currencySymbol)}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Cart */}
          <div id="vf-cart" tabIndex={-1} className="md:col-span-3 bg-slate-800/60 border border-slate-700/50 rounded-xl p-5 flex flex-col">
            <h3 className="text-base font-bold text-white mb-4 flex items-center gap-2">
              <ShoppingCart size={16} className="text-amber-400" />Carrito de venta
              {cart.length > 0 && <button className="md:hidden flex items-center gap-1 text-amber-300 text-xs ml-auto" onClick={()=>document.getElementById("vf-search")?.focus()}><ArrowUp size={14}/> Añadir</button>}
              {cart.length > 0 && <span className="ml-auto text-xs bg-amber-500 text-slate-900 font-bold px-2 py-0.5 rounded-full">{cart.length}</span>}
            </h3>
            <div className="flex-1 space-y-2 overflow-y-auto max-h-[30rem]">
              {cart.length === 0 && (
                <div className="flex flex-col items-center justify-center h-full py-8 text-slate-600">
                  <ShoppingCart size={28} className="mb-2 opacity-30" />
                  <p className="text-xs text-center">Busca, toca o escanea productos</p>
                </div>
              )}
              {cart.map(item => {

                const isPeso = item.unitType === "peso";
                const maxQty = lineLimit(cart, item.id, item.presentationId, item.stock, item.multiplier, item.unitType);
                // Cuánto queda de ESTA presentación después de lo que ya está
                // en el carrito — para que el cajero vea el límite real antes
                // de chocar contra el tope silencioso de los botones +/-.
                const remaining = Math.max(0, maxQty - (Number(item.qty) || 0));
                const isSameLine = i => i.id === item.id && i.presentationId === item.presentationId;
                return (
                  <div key={`${item.id}:${item.presentationId}`} className="vf-line flex items-start gap-2 p-3 bg-slate-700/50 rounded-lg border border-slate-600/40">
                    {item.photos?.[0] && <PhotoThumb photos={item.photos} title={item.name} className="w-10 h-[3.25rem]" iconSize={14} />}
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-slate-200 truncate">
                        {item.name}
                        {item.presentationName && item.presentationName !== "Unidad" && item.presentationName !== "Kg" && (
                          <span className="ml-1.5 px-1.5 py-0.5 bg-amber-500/10 border border-amber-500/30 text-amber-400 rounded text-[10px] font-semibold align-middle">{item.presentationName}</span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500 font-mono">
                        {item.sku && <span className="mr-1.5">{item.sku}</span>}
                        {formatMoney(item.price, currencySymbol)} {isPeso ? "/kg" : "c/u"}
                      </p>
                      <p className={`text-[10px] font-mono ${remaining <= 2 ? "text-red-400" : remaining <= 5 ? "text-amber-400" : "text-slate-600"}`}>
                        Disponible: {isPeso ? remaining.toFixed(3) : remaining}{isPeso ? " kg" : " más"}
                      </p>
                      {item.description && <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">{item.description}</p>}
                    </div>
                    {/* Productos por Peso: el cajero teclea el peso exacto
                        (ej. de la balanza) en vez de tocar "+1" trescientas
                        veces para llegar a 0.350 kg. Se acota al stock
                        disponible (maxQty, sin redondear) al perder el foco
                        — mientras escribe se deja el valor libre, si no no
                        se podría borrar el "0" para escribir "0.35". */}
                    {isPeso ? (
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <input
                          type="number" min="0.001" step="0.001" value={item.qty}
                          onChange={e => {
                            const v = e.target.value;
                            setCart(prev => prev.map(i => isSameLine(i) ? { ...i, qty: v === "" ? "" : Number(v) } : i));
                          }}
                          onBlur={() => setCart(prev => prev.map(i => {
                            if (!isSameLine(i)) return i;
                            const n = Number(i.qty);
                            const clamped = !n || n <= 0 ? 0.001 : Math.min(n, maxQty);
                            return { ...i, qty: clamped };
                          }))}
                          className="w-16 px-1.5 py-1 bg-slate-800 border border-slate-600 rounded text-sm font-mono font-bold text-white text-center focus:outline-none focus:border-amber-500"
                        />
                        <span className="text-[10px] text-slate-500">kg</span>
                        <button onClick={() => setCart(prev => prev.filter(i => !isSameLine(i)))} aria-label="Quitar del carrito" className="w-6 h-6 text-red-500 hover:bg-red-500/20 rounded flex items-center justify-center transition-colors ml-1"><Trash2 size={10} /></button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button onClick={() => setCart(prev => prev.map(i => isSameLine(i) ? { ...i, qty: Math.max(1, i.qty - 1) } : i))} aria-label="Restar cantidad" className="w-6 h-6 bg-slate-600 hover:bg-slate-500 rounded flex items-center justify-center transition-colors"><Minus size={10} className="text-slate-300" /></button>
                        <span className="text-sm font-mono font-bold text-white w-5 text-center">{item.qty}</span>
                        <button onClick={() => setCart(prev => prev.map(i => isSameLine(i) && i.qty < maxQty ? { ...i, qty: i.qty + 1 } : i))} aria-label="Sumar cantidad" className="w-6 h-6 bg-slate-600 hover:bg-slate-500 rounded flex items-center justify-center transition-colors"><Plus size={10} className="text-slate-300" /></button>
                        <button onClick={() => setCart(prev => prev.filter(i => !isSameLine(i)))} aria-label="Quitar del carrito" className="w-6 h-6 text-red-500 hover:bg-red-500/20 rounded flex items-center justify-center transition-colors ml-1"><Trash2 size={10} /></button>
                      </div>
                    )}
                    <span className="text-xs font-mono text-amber-400 w-16 text-right flex-shrink-0">{formatMoney((item.price || 0) * (Number(item.qty) || 0), currencySymbol)}</span>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 pt-4 border-t border-slate-700">
              {receiptNotice && <p role="alert" className="text-amber-300 text-sm">{receiptNotice}</p>}
              {sunatState && <div className="mb-3"><SunatResult state={sunatState} onRetry={retrySunat} onPdf={viewSunatPdf} onClose={()=>setSunatState(null)}/>
                {sunatState.status==="done" && !sunatState.result?.ok && !sunatState.result?.pending && !sunatState.result?.locked && <SunatOptions retry value={{...sunatState.opts,on:true}} onChange={o=>setSunatState(st=>({...st,opts:o}))}/>}
              </div>}
              {(sunatStatus?.error || (sunatOpts.on && !sunatEnabled)) && <div role="alert" className="mb-3 rounded-lg p-3 bg-amber-500/10 text-amber-200">
                {sunatStatus?.error ? "No se pudo consultar la facturación electrónica." : "La emisión electrónica no está disponible."}
                <button className="ml-2 underline" onClick={()=>setCheckAttempt(n=>n+1)}>Reintentar</button>
                {sunatOpts.on && <button className="block underline" onClick={()=>setSunatOpts(NO_SUNAT)}>Continuar sin emisión electrónica</button>}
              </div>}
              {sunatEnabled && sunatOpts.on && sunatStatus.igvIncluded === false && price.quote && <p role="alert" className="text-amber-300">
                La configuración suma IGV al precio de caja. El comprobante sería de {formatMoney(price.quote.lines.reduce((sum,line)=>sum+lineAmounts({qty:1,total:line.total,igvIncluded:false}).total,0),currencySymbol)}.
                Revisa los precios y activa IGV incluido en Facturación antes de emitir desde caja.
              </p>}
              {sunatEnabled && !sSuccess && !sunatState && <SunatOptions value={saleOptions} onChange={setSunatOpts}/>}
              {!sSuccess && options.id && (
                <div className="mb-3 text-sm">
                  {missingItem && <p role="alert" className="text-amber-300">Falta la prenda o la cantidad reservada.</p>}
                  <button type="button" disabled={sSaving} className="text-slate-300 underline" onClick={() => {
                    setOptions({}); setCart([]); setPaymentMethod("Efectivo"); setSaleError("");
                  }}>Volver a venta normal</button>
                </div>
              )}
              {!sSuccess && <Checkout ctx={ctx} options={options} setOptions={setOptions} price={price} payment={paymentMethod} setPayment={setPaymentMethod}/>}
              <div className="flex justify-between items-center mb-4">
                <span className="text-slate-400 text-sm">Total</span>
                <span className="text-2xl font-bold font-mono text-amber-400">{formatMoney(cartTotal, currencySymbol)}</span>
              </div>
              {sSuccess ? (
                <div className="space-y-2">
                  <div role="status" className="py-3 px-4 bg-emerald-500/20 border border-emerald-500/40 rounded-xl text-center text-emerald-400 font-semibold flex items-center justify-center gap-2"><CheckCircle size={16} />¡Venta guardada!</div>
                </div>
              ) : (
                <div className="space-y-2">
                  {saleError && (
                    <div role="alert" className="py-2 px-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-400 flex items-start gap-2">
                      <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{saleError}
                    </div>
                  )}
                  <button onClick={handleSale} disabled={!online || !!recovery || !!sunatState || (sunatOpts.on && (!sunatEnabled || sunatStatus.igvIncluded === false)) || !turno || !price.quote || unavailableHold || cart.length === 0 || sSaving}
                    className="w-full py-3.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-xl transition-colors flex items-center justify-center gap-2">
                    {sSaving && <Loader2 size={16} className="animate-spin" />}<Zap size={16} />{sSaving ? "Guardando venta…" : sunatState ? "Cierra el resultado de la venta anterior" : sunatEnabled && sunatOpts.on ? "Confirmar venta y emitir "+(sunatOpts.tipoDoc==="01"?"factura":"boleta") : "Confirmar Venta"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── HISTORY ── */}
      {mvTab === "history" && (
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5">
          <h3 className="text-base font-bold text-white mb-5 flex items-center gap-2">
            <BookOpen size={16} className="text-amber-400" />Historial General
            <span className="ml-auto text-xs bg-slate-700 text-slate-400 px-2 py-0.5 rounded-full font-mono">Inventario · Almacén · Proveedores</span>
          </h3>
          {ctx.owner && !temporarySession && <HistoryReminder key={companyId} company={companyId} advanced={plan.advanced} showAlways />}
          <HistoryView billing={billing} products={physicalProducts} canWarehouse={canWarehouse} supplierSales={supplierSales} canViewFinance={canViewFinance} canPurchase={canPurchase} canSell={canSell} companyId={companyId} canRefund={canRefund} userName={userName} />
        </div>
      )}

      {/* Barcode Scanner Modal */}
      {showScanner && <BarcodeScanner onDetected={handleBarcodeScan} onClose={() => setShowScanner(false)} />}
    </div>
  );
};

export default MovementsModule;
