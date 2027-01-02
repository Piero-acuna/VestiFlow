// ─────────────────────────────────────────────────────────────────────────────
// src/modules/SuppliersModule.jsx
// Módulo 3 — Proveedores: catálogo de proveedores, compras a proveedor con
// destino a almacén, ventas de almacén a proveedor y su cancelación.
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
//
// Este archivo es el "contenedor": todo el estado y los handlers viven acá;
// las 4 vistas (lista, venta, compra, detalle, formulario) son componentes
// de presentación bajo src/components/suppliers/ que solo reciben props.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useMemo } from "react";
import { requireAdvanced } from "../services/advanced";
import { Plus } from "lucide-react";
import {
  addSupplier, updateSupplier, deleteSupplier,
  returnFloorToSupplier, recordGarmentPurchase, recordAssortedPurchase, classifyAssortedLot, ensureVariantInCatalog, cancelAssortedLot,
  updateSupplierSaleStatus, sellWarehouseToSupplier, cancelSupplierSale,
  assignReceiptNumber,
} from "../services/firestoreService";
import { exportToExcel } from "../utils/exportExcel";
import { emitReceiptDocument } from "../utils/emitReceiptDocument";
import { logAndGetErrorMessage } from "../utils/errors";
import { buildVariantIndex, matchesGarmentSearch, extraCostLabel } from "../utils/apparel";
import { useRequestKey, isRequestIdConflict } from "../utils/requestId";
import {compatible} from "../utils/variantMatch";
import SupplierListTab from "../components/suppliers/SupplierListTab";
import SupplierSaleTab from "../components/suppliers/SupplierSaleTab";
import SupplierPurchaseTab from "../components/suppliers/SupplierPurchaseTab";
import SupplierDetailModal from "../components/suppliers/SupplierDetailModal";
import SupplierFormModal from "../components/suppliers/SupplierFormModal";
import ConfirmDialog from "../components/shared/ConfirmDialog";
import { useAuth } from "../contexts/AuthContext";
import { formatMoney } from "../utils/currency";
import { sumTotals } from "../utils/finance";

// ══════════════════════════════════════════════════════════════════════════════
// MODULE 3 — SUPPLIERS
// ══════════════════════════════════════════════════════════════════════════════
import {usePlan} from "../components/planContext";
const SuppliersModule = ({
  companyId, userName, canManageSuppliers, canDelete, canViewFinance, canPurchase = false, billing,
  suppliers, loadingSuppliers: loadingSup,
  supplierSales, loadingSupplierSales: loadingSS,
  warehouseProducts, warehouseStock, warehouseLocations,
  products = [], assortedLots = [],
}) => {
  const {restockBlock}=usePlan();
  const { companyCurrency } = useAuth();
  const currencySymbol = companyCurrency.currencySymbol;
  // "suppliers", "supplierSales" y los 3 catálogos de almacén YA NO se
  // suscriben acá — llegan como prop desde InventorySystem.jsx (los de
  // almacén se comparten también con WarehouseModule.jsx y
  // MovementsModule.jsx), en vez de que este módulo abra 5 suscripciones
  // independientes a exactamente los mismos datos.
  const stockByProduct = useMemo(() => {
    const map = {};
    warehouseStock.forEach(s => {
      if (!map[s.productId]) map[s.productId] = [];
      map[s.productId].push(s);
    });
    return map;
  }, [warehouseStock]);

  const [supTab,       setSupTab]      = useState("list");
  const [showModal,    setShowModal]   = useState(false);
  const [editSupplier, setEditSupplier] = useState(null);
  const [selSupplier,  setSelSupplier] = useState(null);
  const [detailTab,    setDetailTab]   = useState("ventas");
  const EMPTY_FORM = { name: "", ruc: "", contact: "", phone: "", address: "", productIds: [], status: "Activo" };
  const [form,         setForm]        = useState(EMPTY_FORM);
  const [saving,       setSaving]      = useState(false);
  const [saveError,    setSaveError]   = useState("");

  const [ssForm,    setSsForm]    = useState({ supplier: "", product: null, productSearch: "", locationId: "", qty: "", unitPrice: "", note: "", status: "Entregado" });
  const [ssSaving,  setSsSaving]  = useState(false);
  const [ssSuccess, setSsSuccess] = useState(false);
  const [ssError,   setSsError]   = useState("");
  const variantIndex = useMemo(
    () => buildVariantIndex(products, warehouseProducts, warehouseStock),
    [products, warehouseProducts, warehouseStock]
  );
  const linkedSuppliers=useMemo(()=>new Set([...supplierSales,...assortedLots].map(row=>row.supplierId)),[supplierSales,assortedLots]);
  const activeSuppliers=useMemo(()=>suppliers.filter(s=>s.status!=="Inactivo"),[suppliers]);
  const [purchaseRevision,refreshPurchases]=useState(0);
  function resolveSupplier(id){
    const supplier=activeSuppliers.find(s=>s.id===id);
    if(!supplier) throw new Error("Elige un proveedor activo.");
    return supplier;
  }
  async function resolveVariant(entry,destination){
    const src=entry.floor || entry.wh;
    const catalog=destination==="piso"?products:warehouseProducts;
    const matches=catalog.filter(p=>compatible(destination==="piso"?src:p,destination==="piso"?p:src));
    if(matches.length===1) return {row:matches[0]};
    const norm=v=>String(v||"").trim().toLowerCase();
    if(matches.length || catalog.some(p=>(norm(src.sku)&&norm(src.sku)===norm(p.sku)) ||
        (src.barcode && src.barcode===p.barcode) || norm(src.name)===norm(p.name)))
      throw new Error("Revisa la prenda de destino. Hay una coincidencia de nombre o código que requiere verificación.");
    return ensureVariantInCatalog(companyId,entry,destination);
  }
  // Devolución: se busca en AMBOS catálogos (variantIndex) y solo entre prendas
  // con stock en algún lado. `ssForm.locationId` es el ORIGEN: "piso" o el id
  // de una ubicación de almacén.
  const ssFiltered = ssForm.productSearch && !ssForm.product
    ? variantIndex.filter(v => (v.floorStock > 0 || v.whStock > 0) && matchesGarmentSearch(v, ssForm.productSearch))
    : [];
  const ssFromStock = ssForm.product && ssForm.locationId
    ? (ssForm.locationId === "piso"
        ? { qty: ssForm.product.floorStock }
        : ssForm.product.wh ? (stockByProduct[ssForm.product.wh.id] || []).find(s => s.locationId === ssForm.locationId) : null)
    : null;

  // ── Compra (tienda de ropa) ───────────────────────────────────────────────
  // Dos modos: "known" (una variante ya en el catálogo → Piso de venta o
  // Almacén) y "lot" (lote surtido sin clasificar). Los lotes pendientes se
  // clasifican de a poco (ver SupplierPurchaseTab → LotClassifier).
  // extraType/extraAmount = viáticos o envío (opcional; extraAmount "" = sin costo extra).
  const EMPTY_KNOWN = { supplier: "", product: null, dest: "", qty: "", unitCost: "", payment: "Efectivo", note: "", extraType: "viaticos", extraAmount: "" };
  const EMPTY_LOT   = { supplier: "", what: "", qty: "", unitCost: "", payment: "Efectivo", note: "", extraType: "viaticos", extraAmount: "" };
  const [pMode,   setPMode]   = useState("known");
  const [kForm,   setKForm]   = useState(EMPTY_KNOWN);
  const [lForm,   setLForm]   = useState(EMPTY_LOT);
  const [pSaving, setPSaving] = useState(false);
  // Claves de idempotencia (0039): un reintento de la misma compra/devolución no la duplica.
  const kReq = useRequestKey();
  const lReq = useRequestKey();
  const rReq = useRequestKey();
  const [pSuccess, setPSuccess] = useState(false);
  const [pError,  setPError]  = useState("");
  const [pMsg,    setPMsg]    = useState("");

  const flashPurchase = (message) => {
    refreshPurchases(v=>v+1);
    setPSuccess(true); setPMsg(message);
    setTimeout(() => { setPSuccess(false); setPMsg(""); }, 6000);
  };

  const handleKnownPurchase = async () => {
    setPError(""); setPMsg("");
    if(restockBlock) return setPError(restockBlock);
    const f = kForm;
    if (!f.supplier || !f.product || !f.dest) return;
    const qty = Number(f.qty); const cost = Number(f.unitCost);
    if (!Number.isInteger(qty) || qty <= 0) { setPError("La cantidad debe ser un número entero mayor que cero."); return; }
    if (!(cost >= 0)) { setPError("El costo unitario no es válido."); return; }
    const extra = Number(f.extraAmount) || 0;
    if (!(extra >= 0)) { setPError("El monto de viáticos o envío no es válido."); return; }
    setPSaving(true);
    try {
      const sup = resolveSupplier(f.supplier);
      const destination = f.dest === "piso" ? "piso" : "almacen";
      const loc = destination === "almacen" ? warehouseLocations.find(l => l.id === f.dest) : null;
      let row = destination === "piso" ? f.product.floor : f.product.wh;
      let warning = "";
      if (!row) {
        // La prenda existe en el otro catálogo: se crea la contraparte (stock 0).
        const created = await resolveVariant(f.product,destination);
        row = created.row;
        if (created.needsPrice) warning = " ⚠️ Se creó la prenda en el piso de venta con precio 0: ponle su precio en Inventario antes de venderla.";
      }
      const res = await recordGarmentPurchase(companyId, {
        supplierId: sup.id, supplierName: sup.name, destination,
        productId: row.id, locationId: loc?.id || null, locationName: loc?.name || "",
        qty, unitCost: cost, paymentMethod: f.payment, note: f.note, userName, requestId: kReq.get(),
        extraCost: extra, extraType: f.extraType,
      });
      kReq.reset();
      const total = Number(res.total) || qty * cost + extra;
      const extraMsg = extra > 0 ? ` + ${extraCostLabel(f.extraType).toLowerCase()} ${formatMoney(extra, currencySymbol)} (total ${formatMoney(total, currencySymbol)})` : "";
      flashPurchase(`${warning ? "⚠️ " : ""}Compra registrada: ${qty} × "${f.product.name}" a ${formatMoney(cost, currencySymbol)} c/u${extraMsg} (${destination === "piso" ? "piso de venta" : `almacén · ${loc?.name}`}).${warning.replace("⚠️", "")}`);
      setKForm(prev => ({ ...EMPTY_KNOWN, supplier: prev.supplier, dest: prev.dest, payment: prev.payment }));
      await emitInvoice({
        partyName: sup.name,
        items: [
          { name: f.product.name, description: "", qty, unitPrice: cost, total: qty * cost },
          ...(extra > 0 ? [{ name: extraCostLabel(f.extraType), description: "", qty: 1, unitPrice: extra, total: extra }] : []),
        ],
        total, note: f.note, operationType: "compra",
        source: { type: "transaction", ids: [res.transaction_id] },
      });
    } catch (err) {
      if (isRequestIdConflict(err)) kReq.reset();
      setPError(logAndGetErrorMessage(err, "Error al registrar compra a proveedor:", "Error al registrar la compra."));
    }
    setPSaving(false);
  };

  const handleAssortedPurchase = async () => {
    setPError(""); setPMsg("");
    if(restockBlock) return setPError(restockBlock);
    const f = lForm;
    if (!f.supplier || !f.what.trim()) return;
    const qty = Number(f.qty); const cost = Number(f.unitCost);
    if (!Number.isInteger(qty) || qty <= 0) { setPError("La cantidad total debe ser un número entero mayor que cero."); return; }
    if (!(cost >= 0)) { setPError("El costo unitario no es válido."); return; }
    const extra = Number(f.extraAmount) || 0;
    if (!(extra >= 0)) { setPError("El monto de viáticos o envío no es válido."); return; }
    setPSaving(true);
    try {
      const sup = resolveSupplier(f.supplier);
      const res = await recordAssortedPurchase(companyId, {
        supplierId: sup.id, supplierName: sup.name, description: f.what.trim(),
        qty, unitCost: cost, paymentMethod: f.payment, note: f.note, userName, requestId: lReq.get(),
        extraCost: extra, extraType: f.extraType,
      });
      lReq.reset();
      const total = Number(res.total) || qty * cost + extra;
      const extraMsg = extra > 0 ? ` + ${extraCostLabel(f.extraType).toLowerCase()} ${formatMoney(extra, currencySymbol)} (total ${formatMoney(total, currencySymbol)})` : "";
      flashPurchase(`Lote registrado: ${qty} prendas a ${formatMoney(cost, currencySymbol)} c/u${extraMsg}. El gasto ya está contado; clasifícalo más abajo a medida que lo desempaques.`);
      setLForm(prev => ({ ...EMPTY_LOT, supplier: prev.supplier, payment: prev.payment }));
      await emitInvoice({
        partyName: sup.name,
        items: [
          { name: `Lote surtido: ${f.what.trim()}`, description: "", qty, unitPrice: cost, total: qty * cost },
          ...(extra > 0 ? [{ name: extraCostLabel(f.extraType), description: "", qty: 1, unitPrice: extra, total: extra }] : []),
        ],
        total, note: f.note, operationType: "compra",
        source: { type: "transaction", ids: [res.transaction_id] },
      });
    } catch (err) {
      if (isRequestIdConflict(err)) lReq.reset();
      setPError(logAndGetErrorMessage(err, "Error al registrar lote surtido:", "Error al registrar el lote."));
    }
    setPSaving(false);
  };

  // rows: [{ entry, destination, locationId, qty }] — lanza Error con mensaje
  // legible (LotClassifier lo muestra bajo el panel).
  const handleClassifyLot = async (lot, rows, lotReq) => {
    if(restockBlock) throw new Error(restockBlock);
    try {
      const resolved = new Map(); // una sola contraparte por (variante, destino)
      let needsPrice = false;
      const items = [];
      for (const r of rows) {
        const cacheKey = `${r.entry.key}|${r.destination}`;
        let row = r.destination === "piso" ? r.entry.floor : r.entry.wh;
        if (!row) {
          if (!resolved.has(cacheKey)) {
            const created = await resolveVariant(r.entry,r.destination);
            needsPrice = needsPrice || created.needsPrice;
            resolved.set(cacheKey, created.row);
          }
          row = resolved.get(cacheKey);
        }
        items.push({ destination: r.destination, productId: row.id, locationId: r.locationId, qty: r.qty });
      }
      const res = await classifyAssortedLot(companyId, lot.id, items, userName, lotReq.get(), lot.qtyClassified);
      lotReq.reset();
      const n = items.reduce((s, i) => s + i.qty, 0);
      flashPurchase(`${needsPrice ? "⚠️ " : ""}Clasificadas ${n} prendas del lote "${lot.description}". Quedan ${res.remaining} por clasificar.${needsPrice ? " Se crearon prendas en el piso de venta con precio 0: ponles precio en Inventario." : ""}`);
    } catch (err) {
      if(isRequestIdConflict(err)) lotReq.reset();
      throw new Error(logAndGetErrorMessage(err, "Error al clasificar lote:", "No se pudo clasificar el lote."));
    }
  };

  const handleCancelLot = async (lot, reason) => {
    try {
      await cancelAssortedLot(companyId, lot.id, reason, userName);
      flashPurchase(`Lote "${lot.description}" anulado. Su gasto ya no cuenta en el historial.`);
    } catch (err) {
      throw new Error(logAndGetErrorMessage(err, "Error al anular lote:", "No se pudo anular el lote."));
    }
  };

  const handleSaveSupplier = async () => {
    if (!form.name.trim() || !form.contact.trim()) return setSaveError("Indica nombre y contacto.");
    if(form.ruc.trim() && suppliers.some(s=>s.id!==editSupplier?.id && s.ruc?.trim()===form.ruc.trim()))
      return setSaveError("Ya existe un proveedor con ese documento. Revisa también los inactivos.");
    setSaveError("");
    setSaving(true);
    try {
      const selectedProducts = form.productIds
        .map(id => warehouseProducts.find(p => p.id === id))
        .filter(Boolean)
        .map(p => ({ id: p.id, name: p.name }));
      if (editSupplier) {
        if (!editSupplier.id) throw new Error("ID del proveedor no encontrado");
        await updateSupplier(companyId, editSupplier.id, {
          name: form.name.trim(), ruc: form.ruc.trim(), contact: form.contact.trim(), phone: form.phone,
          address: form.address, products: selectedProducts, status: form.status,
        });
      } else {
        await addSupplier(companyId, {
          name: form.name.trim(), ruc: form.ruc.trim(), contact: form.contact.trim(), phone: form.phone,
          address: form.address, products: selectedProducts, status: "Activo",
        });
      }
      setForm(EMPTY_FORM);
      setEditSupplier(null);
      setShowModal(false);
    } catch (err) {
      setSaveError(logAndGetErrorMessage(err, "Error guardando proveedor:", "Error al guardar. Revisa la consola."));
    }
    setSaving(false);
  };

  function closeSupplierForm() {
    setShowModal(false);
    setEditSupplier(null);
    setForm(EMPTY_FORM);
    setSaveError("");
  }

  function openEditSupplier(s) {
    setSaveError("");
    setEditSupplier(s);
    setForm({ name: s.name||"", ruc: s.ruc||"", contact: s.contact||"", phone: s.phone||"", address: s.address||"", productIds: (s.products||[]).map(p => p.id), status: s.status||"Activo" });
    setShowModal(true);
  }

  const handleToggleSupplierStatus = async (e, s) => {
    e.stopPropagation();
    const next = s.status === "Activo" ? "Inactivo" : "Activo";
    try { await updateSupplier(companyId, s.id, { status: next }); }
    catch (err) { alert(logAndGetErrorMessage(err, "Error cambiando estado del proveedor:", "No se pudo cambiar el estado del proveedor.")); }
  };

  // HALLAZGO CORREGIDO: antes era window.confirm() + alert() nativos — ver
  // el mismo cambio en InventoryModule.jsx (handleDeleteProduct) para el
  // detalle completo. Acá se guarda el proveedor a borrar en estado
  // (deleteSupplierTarget) porque, a diferencia de Inventario, no hay un
  // "proveedor seleccionado" ya en el estado del módulo — este handler
  // recibe el proveedor como parámetro desde SupplierListTab.
  const [deleteSupplierTarget, setDeleteSupplierTarget] = useState(null);
  const handleDeleteSupplier = (supplier) => {
    if (!supplier) return;
    if(supplier.totalOrders>0 || linkedSuppliers.has(supplier.id))
      return alert("Este proveedor tiene historial. Para retirarlo de las nuevas operaciones, cambia su estado a Inactivo.");
    setDeleteSupplierTarget(supplier);
  };
  async function confirmDeleteSupplier() {
    try {
      await deleteSupplier(companyId, deleteSupplierTarget.id);
    } catch (err) {
      throw new Error(logAndGetErrorMessage(err, "Error al eliminar proveedor:", "Hubo un error al eliminar el proveedor."));
    }
  }

  const handleSupplierSale = async () => {
    setSsError("");
    if (!ssForm.supplier || !ssForm.product || !ssForm.locationId || !ssForm.qty || !ssForm.unitPrice) return;
    const qty = Number(ssForm.qty);
    if(!Number.isInteger(qty) || qty<=0 || !Number.isFinite(Number(ssForm.unitPrice)) || Number(ssForm.unitPrice)<0)
      return setSsError("Revisa el monto y la cantidad entera de prendas.");
    if(!ssFromStock) return setSsError("Selecciona un origen con existencias.");
    if (ssFromStock && qty > ssFromStock.qty) {
      setSsError(`Solo hay ${ssFromStock.qty} prendas disponibles en ese origen.`);
      return;
    }
    setSsSaving(true);
    try {
      const sup = resolveSupplier(ssForm.supplier);
      const entry = ssForm.product;
      let saleId;
      if (ssForm.locationId === "piso") {
        saleId = await returnFloorToSupplier(companyId, {
          productId: entry.floor.id, qty, unitPrice: Number(ssForm.unitPrice),
          supplierId: sup.id, supplierName: sup.name,
          note: ssForm.note, userName, status: ssForm.status, requestId: rReq.get(),
        });
        rReq.reset();
      } else {
        const loc = warehouseLocations.find(l => l.id === ssForm.locationId);
        saleId = await sellWarehouseToSupplier(companyId, {
          warehouseProductId: entry.wh.id, warehouseProductName: entry.wh.name, sku: entry.wh.sku || "",
          description: entry.wh.description || "",
          locationId: ssForm.locationId, locationName: loc?.name || "",
          packCount: qty, packName: entry.wh.packName || "Prenda", packQty: entry.wh.packQty || 1,
          unitPricePerPack: Number(ssForm.unitPrice), supplierId: sup.id, supplierName: sup.name,
          note: ssForm.note, userName, status: ssForm.status, requestId: rReq.get(),
        });
        rReq.reset();
      }
      setSsSuccess(true);
      if (ssForm.status === "Entregado") {
        await emitInvoice({
          partyName: sup.name,
          items: [{ name: ssForm.product.name, description: "", qty, unitPrice: Number(ssForm.unitPrice), total: qty * Number(ssForm.unitPrice) }],
          total: qty * Number(ssForm.unitPrice),
          note: ssForm.note, operationType: "venta",
          source: { type: "supplier_sale", ids: [saleId] },
        });
      }
      setTimeout(() => { setSsSuccess(false); setSsForm({ supplier: "", product: null, productSearch: "", locationId: "", qty: "", unitPrice: "", note: "", status: "Entregado" }); }, 2500);
    } catch (err) {
      if (isRequestIdConflict(err)) rReq.reset();
      setSsError(logAndGetErrorMessage(err, "Error al registrar venta a proveedor:", "Error al registrar la venta."));
    }
    setSsSaving(false);
  };

  const totalSales = sumTotals(supplierSales.filter(s=>s.status==="Entregado"));
  const pendingAmount=sumTotals(supplierSales.filter(s=>s.status==="Pendiente"));
  const cancelledAmount=sumTotals(supplierSales.filter(s=>s.status==="Cancelado"));
  const pendingCnt   = supplierSales.filter(r => r.status === "Pendiente").length;
  const deliveredCnt = supplierSales.filter(r => r.status === "Entregado").length;
  const cancelledCnt = supplierSales.filter(r => r.status === "Cancelado").length;

  const [invoiceMsgSupplier, setInvoiceMsgSupplier] = useState("");

  // `source` = { type: "transaction"|"supplier_sale", ids: [...] }: el número queda guardado
  // para ese movimiento (ver 0038_receipt_numbers.sql); no se pide uno nuevo en cada impresión.
  async function emitInvoice({ partyName, items, total, note, operationType, source }) {
    if (!billing?.razonSocial) {
      setInvoiceMsgSupplier("No se generó comprobante: completa tus Datos de Facturación en el Panel.");
      setTimeout(() => setInvoiceMsgSupplier(""), 4500);
      return;
    }
    try {
      const { number: invoiceNumber } = await assignReceiptNumber(companyId, source.type, source.ids, userName);
      await emitReceiptDocument({
        billing, docType: "PROVEEDOR", partyLabel: "Proveedor", operationType,
        partyName: partyName || "—", items, total, note: note || "", invoiceNumber,
        currencySymbol,
      });
    } catch (err) {
      setInvoiceMsgSupplier(logAndGetErrorMessage(err, "Error al generar comprobante:", "Ocurrió un error al generar el comprobante."));
      setTimeout(() => setInvoiceMsgSupplier(""), 4500);
    }
  }

  async function handleMarkDelivered(sale) {
    setInvoiceMsgSupplier("");
    try {
      await updateSupplierSaleStatus(companyId, sale.id, "Entregado");
      if (!canViewFinance || sale.unitPrice == null || sale.total == null) {
        setInvoiceMsgSupplier("Entrega registrada. Una persona con permiso financiero puede generar el comprobante desde Historial.");
        setTimeout(() => setInvoiceMsgSupplier(""), 4500);
        return;
      }
      await emitInvoice({
        partyName: sale.supplier,
        items: [{ name: sale.packName ? `${sale.product} — ${sale.packName}` : sale.product, description: sale.description || "", qty: sale.qty, unitPrice: sale.unitPrice, total: sale.total }],
        total: sale.total,
        note: sale.note, operationType: "venta",
        source: { type: "supplier_sale", ids: [sale.id] },
      });
    } catch (err) {
      setInvoiceMsgSupplier(logAndGetErrorMessage(err, "Error al marcar entregado / generar comprobante:", "Ocurrió un error al generar el comprobante."));
      setTimeout(() => setInvoiceMsgSupplier(""), 4500);
    }
  }

  async function handleCancelSale(sale) {
    const origin=sale.productId ? "el piso de venta" :
      sale.warehouseProductId && sale.locationId ? "Almacén · "+(sale.locationName || "ubicación original") : null;
    if(!origin) return alert("Falta el origen de esta devolución. Revisa el historial antes de cancelar.");
    if(!confirm(`¿Cancelar la devolución de ${sale.qty} de «${sale.product}»? Las unidades volverán a ${origin}.`)) return;
    try {
      await cancelSupplierSale(companyId, sale, userName);
      alert(`Devolución cancelada. El stock se repuso en ${origin}. No agregues las unidades manualmente.`);
    } catch (err) {
      alert(logAndGetErrorMessage(err, "Error al cancelar devolución a proveedor:", "No se pudo confirmar la cancelación. Revisa el estado y el origen de la devolución."));
    }
  }

  async function handleExportSupplierSales() {
    const rows = supplierSales.map(sale => {
      const base = {
        "Proveedor": sale.supplier || "—",
        "Producto":  sale.product || "",
        "Cantidad":  sale.qty ?? "",
        "Fecha":     sale.date || "",
        "Estado":    sale.status || "",
      };
      if (canViewFinance) {
        base[`Precio Unitario (${currencySymbol})`] = Number((sale.unitPrice ?? 0).toFixed(2));
        base[`Total (${currencySymbol})`]           = Number((sale.total ?? 0).toFixed(2));
      }
      return base;
    });
    try {
      await requireAdvanced(companyId);
      await exportToExcel(rows, "Vestiflow_Devoluciones_Proveedor", "Devoluciones");
    } catch {
      setInvoiceMsgSupplier("No se pudo exportar el archivo. Revisa tu plan y conexión.");
      setTimeout(() => setInvoiceMsgSupplier(""), 4500);
    }
  }

  const supplierSalesHistory = selSupplier ? supplierSales.filter(s=>s.supplierId===selSupplier.id) : [];
  const totalVendido=sumTotals(supplierSalesHistory.filter(s=>s.status==="Entregado"));

  function closeSupplierDetail() {
    setSelSupplier(null);
    setDetailTab("ventas");
  }

  function goToPurchaseTabFor(supplierId) {
    setKForm(f => ({ ...f, supplier: supplierId }));
    setLForm(f => ({ ...f, supplier: supplierId }));
    setSupTab("purchase");
    setSelSupplier(null);
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-lg font-bold text-white">Proveedores</h2>
          <p className="text-sm text-slate-400">{suppliers.length} registrados</p>
        </div>
        {canManageSuppliers && (
          <button onClick={() => setShowModal(true)}
            className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-bold text-sm rounded-xl transition-colors shadow-lg shadow-amber-500/20">
            <Plus size={16} /> Nuevo Proveedor
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1 bg-slate-800/60 p-1 rounded-xl border border-slate-700/50 w-fit">
        {[{ id: "list", label: "📋 Proveedores" }, { id: "purchase", label: "📥 Compra" }, { id: "sales", label: "↩️ Devolución" }].map(t => (
          <button key={t.id} onClick={() => setSupTab(t.id)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${supTab === t.id ? "bg-amber-500 text-slate-900" : "text-slate-400 hover:text-slate-200"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {supTab === "list" && (
        <SupplierListTab
          suppliers={suppliers} loadingSup={loadingSup} supplierSales={supplierSales}
          canManageSuppliers={canManageSuppliers} canDelete={canDelete}
          onSelectSupplier={setSelSupplier}
          onToggleStatus={handleToggleSupplierStatus}
          onEditSupplier={openEditSupplier}
          onDeleteSupplier={handleDeleteSupplier}
        />
      )}

      {supTab === "sales" && (
        <SupplierSaleTab
          suppliers={activeSuppliers} warehouseLocations={warehouseLocations} stockByProduct={stockByProduct}
          ssForm={ssForm} setSsForm={setSsForm} ssSaving={ssSaving} ssSuccess={ssSuccess} ssError={ssError}
          ssFiltered={ssFiltered} ssFromStock={ssFromStock}
          onSubmit={handleSupplierSale} canManageSuppliers={canManageSuppliers} canViewFinance={canViewFinance}
          supplierSales={supplierSales} loadingSS={loadingSS}
          totalSales={totalSales} pendingAmount={pendingAmount} cancelledAmount={cancelledAmount} pendingCnt={pendingCnt} deliveredCnt={deliveredCnt} cancelledCnt={cancelledCnt}
          invoiceMsgSupplier={invoiceMsgSupplier}
          onMarkDelivered={handleMarkDelivered} onCancelSale={handleCancelSale}
          onExport={handleExportSupplierSales}
        />
      )}

      {supTab === "purchase" && (
        <SupplierPurchaseTab
          suppliers={activeSuppliers} warehouseLocations={warehouseLocations}
          variantIndex={variantIndex} companyId={companyId} revision={purchaseRevision} lots={assortedLots}
          mode={pMode} setMode={setPMode}
          kForm={kForm} setKForm={setKForm} lForm={lForm} setLForm={setLForm}
          saving={pSaving} success={pSuccess} error={pError} msg={pMsg}
          canPurchase={canPurchase} onSubmitKnown={handleKnownPurchase} onSubmitLot={handleAssortedPurchase} onClassify={handleClassifyLot} onCancelLot={handleCancelLot} canDelete={canDelete}
          canManageSuppliers={canManageSuppliers} canViewFinance={canViewFinance}
        />
      )}

      <SupplierDetailModal
        supplier={selSupplier} onClose={closeSupplierDetail}
        detailTab={detailTab} setDetailTab={setDetailTab}
        companyId={companyId} supplierSalesHistory={supplierSalesHistory} totalVendido={totalVendido}
        canViewFinance={canViewFinance} canManageSuppliers={canManageSuppliers} canPurchase={canPurchase}
        invoiceMsgSupplier={invoiceMsgSupplier}
        onMarkDelivered={handleMarkDelivered} onCancelSale={handleCancelSale}
        onGoToPurchaseTab={() => goToPurchaseTabFor(selSupplier?.id)}
      />

      <SupplierFormModal
        show={showModal} onClose={closeSupplierForm} editSupplier={editSupplier}
        form={form} setForm={setForm} saveError={saveError}
        warehouseProducts={warehouseProducts} saving={saving} onSave={handleSaveSupplier}
      />

      <ConfirmDialog
        open={!!deleteSupplierTarget}
        title="Eliminar proveedor"
        message={`¿Estás seguro de que quieres eliminar al proveedor "${deleteSupplierTarget?.name}"? Solo se pueden eliminar proveedores sin historial. Si tiene operaciones, desactívalo desde su tarjeta.`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={confirmDeleteSupplier}
        onClose={() => setDeleteSupplierTarget(null)}
      />
    </div>
  );
};

export default SuppliersModule;
