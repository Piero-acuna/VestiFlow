// ─────────────────────────────────────────────────────────────────────────────
// src/modules/MovementsModule.jsx
// Módulo 2 — Movimientos: punto de venta (POS) con carrito, escaneo de
// código de barras, emisión de comprobante PDF, e Historial general.
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
// ─────────────────────────────────────────────────────────────────────────────
import { matchesGarmentSearch } from "../utils/apparel";
import { useState, useMemo, useCallback } from "react";
import {
  Search, Plus, ShoppingCart, Package, AlertTriangle, CheckCircle,
  Minus, Trash2, Zap, Clock, BookOpen, Loader2, ScanBarcode,
} from "lucide-react";
import {ops} from "../ops/core";
import {useQuote} from "../ops/useQuote";
import {Checkout} from "../ops/Pos";
import { assignReceiptNumber } from "../services/firestoreService";
import { useRequestKey, isRequestIdConflict } from "../utils/requestId";
import { emitReceiptDocument } from "../utils/emitReceiptDocument";
import { emitElectronicDocument } from "../services/einvoice";
import CustomerFields from "../components/einvoice/CustomerFields";
import PdfButton from "../components/einvoice/PdfButton";
import { EMPTY_CUSTOMER, toApiCustomer, customerError } from "../components/einvoice/helpers";
import { useCollection } from "../hooks/useCollection";
import { StatusBadge, Spinner } from "../components/shared/StatusUI";
import TransactionHistory from "../components/TransactionHistory";
import { BarcodeScanner } from "../components/BarcodeUI";
import { PhotoThumb } from "../components/shared/PhotoViewer";
import { useAuth } from "../contexts/AuthContext";
import { formatMoney } from "../utils/currency";
import { getSellablePresentations, findPresentationByCode } from "../utils/packaging";
import { logError } from "../utils/logger";

// ══════════════════════════════════════════════════════════════════════════════
// MODULE 2 — MOVEMENTS
// ══════════════════════════════════════════════════════════════════════════════
const MovementsModule = ({ ctx,go,
  companyId, userName, canPurchase, canSell, canViewFinance, canRefund = false, billing,
  products, loadingProducts: loadingP, warehouseMovements, supplierSales, einvoice,
}) => {
  const { companyCurrency } = useAuth();
  const currencySymbol = companyCurrency.currencySymbol;
  // "products", "warehouseMovements" y "supplierSales" YA NO se suscriben
  // acá — llegan como prop desde InventorySystem.jsx (compartidas también
  // con Dashboard/Inventario/Almacén/Proveedores), en vez de que este
  // módulo abra 3 suscripciones independientes a exactamente los mismos
  // datos.
  // "transactions" sí se queda con su propia suscripción acá, aparte —
  // limit=500 porque solo alimenta la lista/gráfico de "reciente" del
  // Historial (TransactionHistory.jsx agrupa por período — últimos N días/
  // semanas), nunca un total histórico completo, así que no hace falta
  // descargar la tabla entera cada vez.
  // OJO: DashboardModule.jsx SÍ necesita el histórico COMPLETO de
  // "transactions" para su ranking de "más vendidos" (histórico, todas las
  // ventas) — por eso su propio useCollection("transactions") se dejó
  // deliberadamente SIN límite y por separado; no se puede compartir una
  // sola copia entre los dos sin romper a uno de los dos.
  const [transactions, loadingT] = useCollection(companyId, "transactions", "createdAt", 500);

  // BUG QUE ESTO CORRIGE: los ajustes MANUALES de stock (botón "+/-" en la
  // ficha de un producto en Inventario — mercadería dañada/vencida/perdida,
  // o una corrección de conteo) se guardan en `product_history`, no en
  // `transactions` — así que nunca aparecían en "Historial general" ni se
  // contaban en "Total Egresos" (ver TransactionHistory.jsx). `product_history`
  // solo guarda `product_id` (no el nombre ni el costo del producto), así
  // que acá se resuelve contra `products` (ya cargado arriba) antes de
  // pasarlo al Historial.
  const [productHistory, loadingPH] = useCollection(companyId, "productHistory", "createdAt", 500);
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
          amount: h.action === "Ajuste -" ? Number(h.qty || 0) * Number(prod?.cost || 0) : null,
        };
      });
  }, [productHistory, products]);

  const innerTabs = [
    canSell     && { id: "sale",     label: "Registrar venta", icon: <ShoppingCart size={15}/> },
    (canPurchase || canSell) && { id: "history", label: "Historial", icon: <BookOpen size={15}/> },
  ].filter(Boolean);
  const [requestedTab, setMvTab] = useState(innerTabs[0]?.id || "history");
  const mvTab = innerTabs.some(t => t.id === requestedTab) ? requestedTab : innerTabs[0]?.id;

  // ── SALE / POS ─────────────────────────────────────────────────────────────
  const [sSearch,      setSSearch]      = useState("");
  const [cart,         setCart]         = useState([]);
  const [sSaving,      setSSaving]      = useState(false);
  const [sSuccess,     setSSuccess]     = useState(false);
  const [clientName,   setClientName]   = useState("");
  // Comprobante electrónico SUNAT al cobrar: "none" (comprobante interno de siempre) | "boleta" | "factura".
  const [sunatType,     setSunatType]     = useState("none");
  const [sunatCustomer, setSunatCustomer] = useState(EMPTY_CUSTOMER);
  const [sunatDoc,      setSunatDoc]      = useState(null);   // comprobante emitido en la última venta
  const sunatEnabled = Boolean(einvoice?.settings?.enabled);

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
  const [invoiceMsg,   setInvoiceMsg]   = useState("");
  const [saleError,    setSaleError]    = useState("");
  const saleReq = useRequestKey();   // idempotencia de la venta (0039)
  const [showScanner,  setShowScanner]  = useState(false);
  const [scanFeedback, setScanFeedback] = useState(""); // mensaje tras escanear

  const recentProducts = useMemo(() => products.filter(p => p.stock > 0).slice(0, 9), [products]);
  const sFiltered = sSearch ? products.filter(p =>
    (matchesGarmentSearch(p, sSearch) || p.barcode?.includes(sSearch)) && p.stock > 0
  ) : [];
  const [options,setOptions]=useState({});
  const price=useQuote(companyId,cart,options);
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
    const rawMaxQty = (product.stock || 0) / multiplier;
    const maxQty = unitType === "peso" ? rawMaxQty : Math.floor(rawMaxQty);
    setCart(prev => {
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
      if (product.stock <= 0 || Number(presentation.multiplier) > product.stock) {
        setScanFeedback(`⚠️ "${product.name}" ${presentation.name !== "Unidad" ? `(${presentation.name}) ` : ""}está agotado`);
      } else {
        addToCart(product, presentation);
        setScanFeedback(`✅ "${product.name}"${presentation.name !== "Unidad" ? ` — ${presentation.name}` : ""} agregado al carrito`);
      }
    } else {
      setScanFeedback(`❌ No se encontró producto con código: ${code}`);
    }
    setTimeout(() => setScanFeedback(""), 3500);
  }, [products, addToCart]);

  const handleSale = async () => {
    if (cart.length === 0) return;
    // El input decimal de los ítems por Peso permite quedar momentáneamente
    // vacío mientras se escribe (para poder borrar el "0" y tecliar "0.35")
    // — se corrige recién al perder el foco (onBlur). Si el cajero le da a
    // "Cobrar" ANTES de eso (ej. tocó Enter o el botón sin salir del
    // campo), acá se bloquea en vez de mandar una cantidad vacía/0 al RPC.
    if (cart.some(i => !i.qty || Number(i.qty) <= 0)) {
      setSaleError("Hay un producto con cantidad vacía o en 0 en el carrito. Corrígela antes de cobrar.");
      return;
    }
    // Comprobante SUNAT: se valida ANTES de cobrar para no registrar una venta que luego no se pueda facturar.
    if (sunatType !== "none") {
      const err = customerError(sunatType, sunatCustomer, cartTotal);
      if (err) { setSaleError(err); return; }
    }
    setSSaving(true);
    setInvoiceMsg("");
    setSaleError("");
    setSunatDoc(null);
    try {
      // Clave de idempotencia: si el envío se repite (corte de red, doble toque) el servidor
      // devuelve la venta ya registrada en vez de cobrar dos veces.
      const hold=ctx.list("hold").find(r=>r.id===options.id);
      const due=Number(Math.max(0,cartTotal-Number(hold?.data.paid||0)-(options.redeem?10:0)-(options.voucherBalance||0)).toFixed(2));
      if(paymentMethod==="Efectivo"&&options.received&&Number(options.received)<due)throw new Error("Efectivo insuficiente");
      const split=paymentMethod==="Mixto"
        ? Object.fromEntries(Object.entries(options.split||{}).filter(([,n])=>Number(n)>0).map(([m,n])=>[m,Number(n)]))
        : due>0 ? {[paymentMethod]:due} : {};
      const result=await ops(companyId,"sale",{...JSON.parse(price.key),client:clientName,customer:options.customer||"",
        voucher:options.voucher||"",voucherBalance:options.voucherBalance||0,redeem:!!options.redeem,id:options.id||"",split,quote:price.quote},saleReq.get());
      const saleIds=result.ids;
      ctx.reload();
      saleReq.reset();
      setSSuccess(true);

      // ── Comprobante ELECTRÓNICO SUNAT (boleta / factura) ──
      // La venta ya está guardada: si la emisión falla NO se pierde nada, se reintenta desde Historial.
      if (sunatType !== "none") {
        const r = await emitElectronicDocument(einvoice.getIdToken, {
          companyId, sourceIds: saleIds, docType: sunatType, customer: toApiCustomer(sunatType, { ...sunatCustomer, name: sunatCustomer.name || result.client }),
        });
        if (r.ok) setSunatDoc(r.document);
        else setInvoiceMsg(`Venta guardada, pero NO se emitió la ${sunatType} electrónica: ${r.error} Puedes reintentarla desde Historial.`);
      }

      // ── Emitir comprobante de venta en PDF (sin terceros) ──
      if (sunatType !== "none") {
        // con SUNAT el comprobante válido es el electrónico: no se imprime además un recibo interno
      } else if (!billing?.razonSocial) {
        setInvoiceMsg("Venta guardada, pero no se generó comprobante: completa tus Datos de Facturación en el Panel.");
      } else {
        try {
          // UN número para todo el carrito (todas sus líneas), guardado en la base.
          const { number: invoiceNumber } = await assignReceiptNumber(companyId, "transaction", saleIds, userName);
          emitReceiptDocument({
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
        } catch (invErr) {
          logError("Error generando comprobante:", invErr);
          setInvoiceMsg("Venta guardada, pero hubo un error al generar el comprobante PDF.");
        }
      }

      // Con comprobante SUNAT el cajero necesita tiempo para abrir el PDF: la pantalla de éxito dura más.
      setTimeout(() => { setSSuccess(false); setOptions({}); setCart([]); setClientName(""); setPaymentMethod("Efectivo"); setInvoiceMsg(""); setSunatDoc(null);
        setSunatType("none"); setSunatCustomer(EMPTY_CUSTOMER); }, sunatType !== "none" ? 12000 : 3500);
    } catch (err) {
      // recordSale ahora valida el stock real del servidor dentro de la
      // transacción y lanza un Error con un mensaje legible cuando no
      // alcanza el stock o el producto ya no existe — se lo mostramos
      // directamente al cajero en vez de dejarlo solo en consola.
      if (isRequestIdConflict(err)) saleReq.reset();   // esa clave ya se usó con OTROS datos: la próxima será nueva
      setSaleError(err.message || "Revisa la operación antes de reintentar.");
    }
    setSSaving(false);
  };

  return (
    <div className="space-y-5">
      {/* Tabs internos */}
      <div className="flex flex-wrap gap-1 bg-slate-800/60 p-1 rounded-xl border border-slate-700/50 w-full sm:w-fit">
        {innerTabs.map(t => (
          <button key={t.id} aria-pressed={mvTab === t.id} onClick={() => setMvTab(t.id)}
            className={`flex items-center justify-center gap-2 flex-1 sm:flex-none px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all whitespace-nowrap ${mvTab === t.id ? "bg-amber-500 text-slate-900" : "text-slate-400 hover:text-slate-200"}`}>
            {t.icon}{t.label}
          </button>
        ))}
      </div>

      {/* ── SALE / POS ── */}
      {mvTab === "sale" && (
        <div className="grid md:grid-cols-5 gap-5">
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
                <div className={`mb-3 px-3 py-2 rounded-lg text-xs font-medium border ${scanFeedback.startsWith("✅") ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : scanFeedback.startsWith("⚠️") ? "bg-amber-500/10 border-amber-500/30 text-amber-400" : "bg-red-500/10 border-red-500/30 text-red-400"}`}>
                  {scanFeedback}
                </div>
              )}

              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={sSearch} onChange={e => setSSearch(e.target.value)} placeholder="Nombre, SKU o código de barras…"
                  className="w-full pl-9 pr-4 py-3 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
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
                            <p className="text-xs text-slate-500 font-mono">{p.sku} · Stock: {p.stock}</p>
                            {p.description && <p className="text-xs text-slate-500 truncate mt-0.5">{p.description}</p>}
                          </div>
                          {single && (
                            <>
                              <p className="text-sm font-bold font-mono text-amber-400 mr-2">{formatMoney(single.price, currencySymbol)}</p>
                              <Plus size={16} className="text-slate-500 group-hover:text-amber-400 flex-shrink-0 transition-colors" />
                            </>
                          )}
                        </div>
                        {!single && (
                          <div className="flex flex-wrap gap-1.5 mt-2.5">
                            {presentations.map(pres => {
                              const maxQty = Math.floor((p.stock || 0) / (Number(pres.multiplier) || 1));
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
                    <Clock size={11} className="text-amber-400" />Productos disponibles ({recentProducts.length}) — toca para agregar
                  </p>
                  {loadingP ? <Spinner /> : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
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
                                  <span className={`text-xs font-mono ${stockColor}`}>Stock: {p.stock}</span>
                                  <Plus size={12} className="text-slate-500 group-hover:text-amber-400 transition-colors" />
                                </div>
                              </>
                            ) : (
                              <>
                                <span className={`text-[10px] font-mono block mt-1.5 ${stockColor}`}>Stock: {p.stock}</span>
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {presentations.map(pres => {
                                    const maxQty = Math.floor((p.stock || 0) / (Number(pres.multiplier) || 1));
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
          <div className="md:col-span-3 bg-slate-800/60 border border-slate-700/50 rounded-xl p-5 flex flex-col">
            <h3 className="text-base font-bold text-white mb-4 flex items-center gap-2">
              <ShoppingCart size={16} className="text-amber-400" />Lista de Venta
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
                const rawMaxQty = (item.stock || 0) / (Number(item.multiplier) || 1);
                const isPeso = item.unitType === "peso";
                const maxQty = isPeso ? rawMaxQty : Math.floor(rawMaxQty);
                // Cuánto queda de ESTA presentación después de lo que ya está
                // en el carrito — para que el cajero vea el límite real antes
                // de chocar contra el tope silencioso de los botones +/-.
                const remaining = Math.max(0, maxQty - (Number(item.qty) || 0));
                const isSameLine = i => i.id === item.id && i.presentationId === item.presentationId;
                return (
                  <div key={`${item.id}:${item.presentationId}`} className="flex items-start gap-2 p-3 bg-slate-700/50 rounded-lg border border-slate-600/40">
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
              <div className="mb-3">
                <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">Cliente (opcional)</label>
                <input value={clientName} onChange={e => setClientName(e.target.value)} placeholder="Cliente varios"
                  className="w-full px-3 py-2 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
              </div>
              {sunatEnabled && (
                <div className="mb-3">
                  <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">Comprobante</label>
                  <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Tipo de comprobante">
                    {[["none", "Interno"], ["boleta", "Boleta SUNAT"], ["factura", "Factura SUNAT"]].map(([id, label]) => (
                      <button key={id} type="button" aria-pressed={sunatType === id}
                        onClick={() => { setSunatType(id); setSunatCustomer(c => ({ ...c, idType: id === "factura" ? "6" : (cartTotal > 700 ? "1" : "-"), idNumber: "" })); }}
                        className={`px-2 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold border transition-colors ${sunatType === id ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-700/60 border-slate-600 text-slate-300 hover:border-slate-500"}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {sunatType !== "none" && (
                    <div className="mt-3 p-3 bg-slate-900/40 border border-slate-700/60 rounded-lg">
                      <CustomerFields docType={sunatType} total={cartTotal} value={sunatCustomer} onChange={setSunatCustomer} />
                    </div>
                  )}
                </div>
              )}
              {!sSuccess && <Checkout ctx={ctx} options={options} setOptions={setOptions} price={price} payment={paymentMethod} setPayment={setPaymentMethod} products={products} go={go}/>}
              <div className="flex justify-between items-center mb-4">
                <span className="text-slate-400 text-sm">Total</span>
                <span className="text-2xl font-bold font-mono text-amber-400">{formatMoney(cartTotal, currencySymbol)}</span>
              </div>
              {sSuccess ? (
                <div className="space-y-2">
                  <div className="py-3 px-4 bg-emerald-500/20 border border-emerald-500/40 rounded-xl text-center text-emerald-400 font-semibold flex items-center justify-center gap-2"><CheckCircle size={16} />¡Venta guardada!</div>
                  {sunatDoc && (
                    <PdfButton docId={sunatDoc.id}
                      className="w-full py-2.5 px-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-xs text-emerald-300 text-center font-semibold hover:bg-emerald-500/20">
                      {sunatDoc.doc_type === "factura" ? "Factura" : "Boleta"} {sunatDoc.serie}-{sunatDoc.numero} emitida{sunatDoc.environment === "beta" ? " (PRUEBA)" : ""} · Ver / imprimir PDF
                    </PdfButton>
                  )}
                  {invoiceMsg && (
                    <div className="py-2 px-3 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-300 flex items-start gap-2">
                      <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{invoiceMsg}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {saleError && (
                    <div className="py-2 px-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-400 flex items-start gap-2">
                      <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{saleError}
                    </div>
                  )}
                  <button onClick={handleSale} disabled={!ctx.shift || !price.quote || (options.voucher&&!options.voucherBalance) || cart.length === 0 || sSaving}
                    className="w-full py-3.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-xl transition-colors flex items-center justify-center gap-2">
                    {sSaving && <Loader2 size={16} className="animate-spin" />}<Zap size={16} />Confirmar Venta y Emitir Comprobante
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
          <TransactionHistory transactions={transactions} warehouseMovements={warehouseMovements} supplierSales={supplierSales} productAdjustments={productAdjustments} loading={loadingT || loadingPH} canViewFinance={canViewFinance} canPurchase={canPurchase} canSell={canSell} billing={billing} companyId={companyId} canRefund={canRefund} userName={userName} einvoice={einvoice} />
        </div>
      )}

      {/* Barcode Scanner Modal */}
      {showScanner && <BarcodeScanner onDetected={handleBarcodeScan} onClose={() => setShowScanner(false)} />}
    </div>
  );
};

export default MovementsModule;
