import {validStock,adjustmentError} from "../utils/stockQuantity";
import PhotoPreview from "../components/shared/PhotoPreview";
import CatalogPhotoNotice from "../components/shared/CatalogPhotoNotice";
import {requireAdvanced} from "../services/advanced";
import {usePlan} from "../components/planContext";
import {Upgrade} from "../components/PlanDetails";
// ─────────────────────────────────────────────────────────────────────────────
// src/modules/InventoryModule.jsx
// Módulo 1 — Inventario: catálogo de productos, alta/edición/baja, ajustes de
// stock y generación de código de barras/SKU.
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useMemo, useEffect, useRef } from "react";
import {
  Search, X, Plus, History, ArrowUpCircle, ArrowDownCircle,
  AlertTriangle, CheckCircle, Edit3, Box, Zap, Loader2, ScanBarcode, Save,
  FileSpreadsheet,
} from "lucide-react";
import {
  updateProduct, deleteProduct, adjustProductStock,
  subscribeToProductHistory,
  saveVariantIdentity, setStylePhotos, uploadGarmentPhotos,
} from "../services/firestoreService";
import { logAndGetErrorMessage } from "../utils/errors";
import { logError } from "../utils/logger";
import { StatusBadge, Spinner, STOCK_STATUS } from "../components/shared/StatusUI";
import ConfirmDialog from "../components/shared/ConfirmDialog";
import { PhotoThumb } from "../components/shared/PhotoViewer";
import { BarcodeDisplay, BarcodeScanner } from "../components/BarcodeUI";
import { generateBarcode } from "../lib/barcode";
import { useAuth } from "../contexts/AuthContext";
import { formatMoney } from "../utils/currency";
import GarmentExcel from "../components/GarmentExcel";

import { calcProfit, calcMarginPercent } from "../utils/finance";
import {
  validatePresentations, deriveLegacyFieldsFromPresentations,
  getSellablePresentations, toEditablePresentations,
} from "../utils/packaging";
import PresentationsEditor from "../components/inventory/PresentationsEditor";
import { matchesGarmentSearch, variantLabel, groupByStyle, variantKey, normalizeColor } from "../utils/apparel";
import NewGarmentModal from "../components/inventory/NewGarmentModal";
import StocktakeModal from "../components/inventory/StocktakeModal";
import { exportToExcel } from "../utils/exportExcel";
import { unitsToRestock, replenishmentList, replenishmentRows } from "../utils/replenishment";
import { ClipboardCheck, ListPlus, RotateCcw } from "lucide-react";
import { printGarmentLabels } from "../utils/printGarmentLabels";
import { catalogRows } from "../utils/importApparel";

// ══════════════════════════════════════════════════════════════════════════════
// MODULE 1 — INVENTORY
// ══════════════════════════════════════════════════════════════════════════════
function activateRow(event) {
  if (event.target === event.currentTarget && ["Enter", " "].includes(event.key)) {
    event.preventDefault();
    event.currentTarget.click();
  }
}

function Availability({ stock, reserved }) {
  if (!reserved) return null;
  return <span className="block text-[11px] font-normal leading-tight">
    <span className="block text-amber-300">Reservado {reserved}</span>
    <span className="block text-emerald-300">Disponible {Math.max(0, stock - reserved)}</span>
  </span>;
}

const InventoryModule = ({ held = {},
  companyId, userName, canPurchase, canCreate, canEdit, canDelete, canViewFinance, canManageWarehouse,
  products, loadingProducts: loadingP, locations = [], warehouseProducts = [],
}) => {
  const plan=usePlan();
  const { companyCurrency } = useAuth();
  const currencySymbol = companyCurrency.currencySymbol;
  // "products" y "suppliers" YA NO se suscriben acá — llegan como prop
  // desde InventorySystem.jsx (compartidos también con el Dashboard), en
  // vez de que este módulo abra su propia suscripción independiente a
  // exactamente los mismos datos.

  const [search,          setSearch]          = useState("");
  const [category, setCategory] = useState("");
  const [restocking, setRestocking] = useState(false);
  const [statusFilter,    setStatusFilter]    = useState("Todos");
  // Vista agrupada por prenda: una fila por prenda (con su stock total) que se
  // expande para ver sus tallas/colores. Con una búsqueda activa se muestran
  // abiertas para no esconder la variante que se busca.
  const [grouped,          setGrouped]         = useState(true);
  const [expandedStyles,   setExpandedStyles]  = useState(() => new Set());
  const [selectedProductId, setSelectedProdId] = useState(null);
  const selectedProduct = useMemo(
    () => products.find(p => p.id === selectedProductId) ?? null,
    [products, selectedProductId]
  );
  const [adjustQty,       setAdjustQty]       = useState("");
  const [adjustType,      setAdjustType]      = useState("add");
  const [adjusting,       setAdjusting]       = useState(false);
  const [adjustError,     setAdjustError]     = useState("");
  // Qué presentación está contando el "Ajustar Stock" (Unidad/Pack/Caja...)
  // — se resetea a la base ("Unidad") cada vez que se abre un producto
  // distinto, para no arrastrar la presentación del producto anterior.
  const [adjustPresentationId, setAdjustPresentationId] = useState(null);
  const adjustPresentations = useMemo(
    () => (selectedProduct ? getSellablePresentations(selectedProduct) : []),
    [selectedProduct]
  );
  const adjustPresentation = useMemo(
    () => adjustPresentations.find(p => p.id === adjustPresentationId) || adjustPresentations.find(p => Number(p.multiplier) === 1) || adjustPresentations[0] || null,
    [adjustPresentations, adjustPresentationId]
  );


  // Historial del producto seleccionado — vive en la subcolección
  // products/{id}/history (ver src/services/firestore/products.js), NO en
  // un array dentro del propio documento del producto. Se suscribe bajo
  // demanda, solo mientras el detalle de ese producto está abierto.
  const [productHistory,        setProductHistory]        = useState([]);
  const [loadingProductHistory, setLoadingProductHistory]  = useState(false);
  useEffect(() => {
    if (!selectedProductId) return;
    const unsub = subscribeToProductHistory(companyId, selectedProductId, (items) => {
      setProductHistory(items);
      setLoadingProductHistory(false);
    });
    return unsub;
  }, [companyId, selectedProductId]);

  // Nuevo producto
  const [showNewProd, setShowNewProd] = useState(false);
  // Qué formulario abrió la cámara de escaneo: null (cerrada) | "new"
  // (formulario Nuevo Producto) | "edit" (formulario Editar Producto) —
  // mismo componente BarcodeScanner que ya usa MovementsModule.jsx para el
  // punto de venta, reutilizado acá para escanear el código de barras real
  // de un producto físico al darlo de alta o corregirlo.
  const [scannerTarget, setScannerTarget] = useState(null);
  // "destino" reemplaza al viejo booleano sendToWarehouse: ahora Inventario
  // y Almacén son dos catálogos independientes, cada uno con su propia
  // numeración de código — elegir uno NO crea nada en el otro (antes,
  // "Inventario + Almacén" creaba SIEMPRE el producto de tienda primero).
  // name/sku/description se comparten entre ambos destinos porque solo uno
  // está activo a la vez (nunca se muestran ni se guardan los dos juntos).
  // Aviso tras crear una prenda (éxito o éxito parcial) — se oculta solo.
  const [createdNotice, setCreatedNotice] = useState(null); // { tone: "ok"|"warn", text }

  // Editar producto
  const [editProd,    setEditProd]    = useState(null);
  const [editForm,    setEditForm]    = useState({});
  const photoKey=useRef(0);
  const closeEditor=()=>{setEditProd(null);setEditForm({});};

  const [editSaving,  setEditSaving]  = useState(false);
  const [editError,   setEditError]   = useState("");

  // ── Exportar inventario: una fila por variante, con las MISMAS columnas que la
  // plantilla de importación (para corregir en Excel y volver a importar).
  // ── Etiquetas para colgar en la prenda (50×30 mm) ──────────────────────────
  const [labelCopies, setLabelCopies] = useState("");
  const [labelMsg, setLabelMsg] = useState("");
  const handlePrintLabels = (items) => {
    const res = printGarmentLabels(items, { symbol: currencySymbol });
    setLabelMsg(res.count === 0
      ? "Indica cuántas etiquetas imprimir (y que la prenda tenga código de barras)."
      : res.skipped.length ? `Se omitieron por no tener código de barras: ${res.skipped.join(", ")}.` : "");
  };

  // ── Importar Excel (una fila = una variante; ver utils/importApparel.js) ──
  const [showImport, setShowImport] = useState(false);
  const categories = useMemo(() => [...new Set(products.map(p => p.category).filter(Boolean))]
    .sort((a,b) => a.localeCompare(b, "es")), [products]);
  const matches = useMemo(() => products.filter(p =>
    (!category || category === p.category) &&
    (matchesGarmentSearch(p, search.trim()) || (!!search.trim() && String(p.barcode ?? "").includes(search.trim())))
  ), [products, search, category]);
  const filtered = useMemo(() => {
    const scope = statusFilter === "Todos" ? matches : matches.filter(p => p.status === statusFilter);
    return restocking ? replenishmentList(scope) : scope;
  }, [matches, statusFilter, restocking]);
  const totalNeeded = useMemo(() => filtered.reduce((sum,p) => sum + unitsToRestock(p), 0), [filtered]);
  const isGrouped = grouped && !restocking;

  const handleExportInventory = async () => {
    const rows = restocking ? replenishmentRows(filtered) : catalogRows(products,{destination:"piso",held,canViewFinance});
    try {
      await requireAdvanced(companyId);
      await exportToExcel(rows, restocking ? "Vestiflow_Reposicion" : "Vestiflow_Inventario", restocking ? "Reposición" : "Inventario");
    } catch (err) {
      logError("Error al exportar inventario:", err);
      setCreatedNotice({ tone: "warn", text: "No se pudo generar el archivo de Excel. Inténtalo de nuevo." });
    }
  };

  const displayRows = useMemo(() => {
    if (!isGrouped) return filtered.map(item => ({ kind: "item", item, nested: false }));
    const rows = [];
    for (const g of groupByStyle(filtered)) {
      if (g.items.length === 1 && !g.styleId) { rows.push({ kind: "item", item: g.items[0], nested: false }); continue; }
      const stock = g.items.reduce((sum, x) => sum + (Number(x.stock) || 0), 0);
      const prices = g.items.map(x => Number(x.price) || 0);
      const status = stock === 0 ? "Agotado" : g.items.some(x => x.status !== "En Stock") ? "Stock Bajo" : "En Stock";
      rows.push({ kind: "group", key: g.key, name: g.baseName, items: g.items, stock, status, minPrice: Math.min(...prices), maxPrice: Math.max(...prices), photo: g.items.find(x => x.photos?.[0])?.photos[0], photos: [...new Set(g.items.flatMap(x => x.photos || []))], sku: (g.items[0].sku || "").split("-")[0] });
      if (search.trim() || expandedStyles.has(g.key)) g.items.forEach(item => rows.push({ kind: "item", item, nested: true }));
    }
    return rows;
  }, [filtered, isGrouped, expandedStyles, search]);
  // B-8: la lista dibuja de a PAGE_SIZE filas (con miles de variantes dibujar todo congelaba la
  // pantalla). Se vuelve a la primera página al cambiar la búsqueda o los filtros.
  const PAGE_SIZE = 100;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const resetPage = () => setVisibleCount(PAGE_SIZE);
  const resetFilters = () => {
    setSearch(""); setCategory(""); setStatusFilter("Todos"); setRestocking(false); resetPage();
  };
  const toggleStyle = (key) => setExpandedStyles(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  const openEdit = (p, e) => {
    e.stopPropagation();
    setEditForm({
      name: p.name || "",
      baseName: p.baseName || p.name || "",
      size: p.size || "",
      color: p.color || "",
      photos: p.photos || [],
      newPhotos: [], photosApproved: false,
      applyPriceAll: false,
      sku: p.sku || "",
      description: p.description || "",
      category: p.category || "",
      brand: p.brand || "",
      cost: canViewFinance ? (p.cost ?? "") : "",
      stock: p.stock ?? "",
      // stockByPresentation: igual que en "Nuevo Producto" — un campo por
      // presentación (ej. "3 Cajas" + "2 Packs") en vez de un solo número.
      // Arranca vacío SIEMPRE (no se puede reconstruir de qué presentación
      // viene el stock actual, solo se conoce el total en unidades base) —
      // si el Dueño no toca ningún campo, el stock queda igual que estaba
      // (ver handleEditSave); si llena alguno, la suma reemplaza al total.
      stockByPresentation: {},
      minStock: p.minStock ?? 4,
      unitType: p.unitType || "unidad",
      presentations: toEditablePresentations(p),
    });
    setEditProd(p);
    setEditError("");
  };

  const adjustingRef=useRef(false);
  const handleAdjust = async () => {
    if (!selectedProduct || adjustingRef.current) return;
    const multiplier = Number(adjustPresentation?.multiplier) || 1;
    const message=adjustmentError(selectedProduct,adjustType,adjustQty,multiplier);
    if (message) return setAdjustError(message);
    const qty=Number((Number(adjustQty)*multiplier).toFixed(3));
    if (adjustType==="add" && plan.restockBlock) return setAdjustError(plan.restockBlock);
    adjustingRef.current=true;
    setAdjusting(true); setAdjustError("");
    try {
      await adjustProductStock(companyId, selectedProduct.id, { type: adjustType, qty, user: userName });
      setAdjustQty("");
    } catch (err) {
      setAdjustError(logAndGetErrorMessage(err, "Error al ajustar stock:"));
    } finally {
      adjustingRef.current=false;
      setAdjusting(false);
    }
  };

  // Recibe el código detectado por la cámara (BarcodeScanner) y lo mete en
  // el campo de código de barras correspondiente. scannerTarget es:
  //   { form: "new"|"edit", index: i } → el código de barras de la
  //                                       presentación #i del formulario
  //                                       correspondiente (Unidad, Pack,
  //                                       Caja... cada una tiene el suyo).
  const handleBarcodeScan = (code) => {
    if (scannerTarget === "search") { resetFilters(); setSearch(code); resetPage(); }
    if (scannerTarget && typeof scannerTarget === "object") {
      const { form, index } = scannerTarget;
      if (form === "edit") {
        setEditForm(p => ({
          ...p,
          presentations: p.presentations.map((pres, i) => (i === index ? { ...pres, barcode: code } : pres)),
        }));
      }
    }
    setScannerTarget(null);
  };

  // Tras crear una prenda (NewGarmentModal): cierra el modal y avisa.
  // Si algo quedó a medias (fotos o stock de alguna variante) se dice cuál.
  // "Agregar tallas o colores" a una prenda que ya existe (muestra NewGarmentModal con `base`).
  const [addVariantsFor, setAddVariantsFor] = useState(null);
  const [showStocktake, setShowStocktake] = useState(false);
  const addVariantsBase = useMemo(() => {
    const p = addVariantsFor;
    if (!p?.styleId) return null;
    const sibs = products.filter(x => x.styleId === p.styleId);
    return {
      styleId: p.styleId, baseName: p.baseName || p.name, category: p.category, brand: p.brand,
      description: p.description, price: p.price, minStock: p.minStock,
      sku: String(p.sku || "").split("-")[0],
      // Fotos que ya tiene cada color de la prenda (las tallas nuevas de ese color las reutilizan).
      photosByColor: Object.fromEntries(sibs.filter(x => x.photos?.length).map(x => [normalizeColor(x.color || ""), x.photos])),
      existingKeys: new Set(sibs.map(x => variantKey(x.size || "", x.color || ""))),
    };
  }, [addVariantsFor, products]);

  const handleGarmentCreated = ({ name, destination, created, photosFailed, stockErrors }) => {
    setShowNewProd(false);
    setAddVariantsFor(null);
    const where = destination === "piso" ? "el piso de venta" : "el almacén";
    const issues = [];
    if (stockErrors?.length) issues.push(`no se pudo cargar el stock de: ${stockErrors.join(", ")} (ajústalo desde su ficha)`);
    if (photosFailed) issues.push(`${photosFailed} foto${photosFailed === 1 ? "" : "s"} no se pudo${photosFailed === 1 ? "" : "ieron"} subir`);
    setCreatedNotice({
      tone: issues.length ? "warn" : "ok",
      text: `Prenda "${name}" creada en ${where} con ${created} variante${created === 1 ? "" : "s"}.${issues.length ? ` Atención: ${issues.join("; ")}.` : ""}`,
    });
  };
  useEffect(() => {
    if (!createdNotice) return undefined;
    const t = setTimeout(() => setCreatedNotice(null), createdNotice.tone === "warn" ? 15000 : 6000);
    return () => clearTimeout(t);
  }, [createdNotice]);

  const handleEditSave = async () => {
    if (!editProd || !(editProd.styleId ? editForm.baseName : editForm.name) || !editForm.sku) return;
    if (editForm.newPhotos.length && !editForm.photosApproved) return setEditError("Confirma el uso público de las fotos.");
    const presentationsCheck = validatePresentations(editForm.presentations);
    if (!presentationsCheck.ok) { setEditError(presentationsCheck.error); return; }
    const quantities=Object.values(editForm.stockByPresentation || {}).filter(v=>v!=="" && v!=null);
    if (quantities.some(v=>!validStock(v,editProd.unitType)))
      return setEditError(editProd.unitType==="peso" ? "Usa un peso válido de hasta tres decimales." : "El stock debe ser un número entero desde cero.");
    setEditSaving(true); setEditError("");
    try {
      const { price, barcode, packQty } = deriveLegacyFieldsFromPresentations(editForm.presentations);
      const cost = parseFloat(editForm.cost);
      if (canViewFinance && editForm.cost !== "" && (!Number.isFinite(cost) || cost < 0)) {
        setEditError("El costo debe ser un número positivo o cero.");
        return;
      }
      // BUG QUE ESTO CORRIGE: parseInt() trunca decimales — un producto por
      // Peso (Kg) con stock "10.750" se guardaba como "10", perdiendo los
      // 750 gramos silenciosamente cada vez que se editaba. parseFloat()
      // respeta los decimales tanto para productos por Unidad (donde da
      // igual, ya que ahí siempre se ingresan enteros) como por Peso.
      //
      // stock — igual que en "Nuevo Producto": se arma sumando (cantidad ×
      // multiplicador) de cada presentación con un campo lleno en
      // stockByPresentation. Si el Dueño NO tocó ningún campo (todos vacíos,
      // el caso normal — solo está editando nombre/precio/etc.), el stock
      // se deja exactamente igual que antes, nunca se toca por accidente.
      const stockFieldsTouched = Object.values(editForm.stockByPresentation || {}).some(v => v !== "" && v != null);
      const stock = stockFieldsTouched
        ? editForm.presentations
            .filter(p => Number(p.multiplier) > 0)
            .reduce((sum, p) => sum + (Number(editForm.stockByPresentation[p.id]) || 0) * Number(p.multiplier), 0)
        : NaN; // NaN → "no tocar" (ver finalStock más abajo, mismo criterio que antes)
      const minStock = parseFloat(editForm.minStock);

      const finalStock = !isNaN(stock) ? Number(stock.toFixed(3)) : editProd.stock;
      if (stockFieldsTouched && !validStock(finalStock,editProd.unitType)) return setEditError("Revisa la cantidad total de la prenda.");
      if (finalStock>editProd.stock && plan.restockBlock) {
        return setEditError(plan.restockBlock);
      }
      const finalMinStock = !isNaN(minStock) ? minStock : editProd.minStock;
      // BUG QUE ESTO CORRIGE: antes "stock" se guardaba acá mismo, junto con
      // el resto de los campos, en un simple UPDATE — un cambio de stock
      // hecho desde Editar Producto no quedaba en ningún lado (ni quién lo
      // hizo, ni cuándo, ni aparecía en el Historial general), a diferencia
      // del botón dedicado "Ajustar stock +/-" que sí pasa por
      // adjustProductStock() y deja rastro en product_history. Ahora: el
      // resto de los campos se guarda acá como antes (con el status
      // calculado sobre el stock TODAVÍA sin cambiar), y si el stock
      // cambió, se aplica aparte más abajo con esa misma función auditada
      // — así cualquier corrección de stock, venga de donde venga, siempre
      // queda registrada igual.
      const statusBeforeStockChange = editProd.stock === 0 ? "Agotado" : editProd.stock <= finalMinStock ? "Stock Bajo" : "En Stock";

      const presentationsToSave = editForm.presentations.map(p => ({
        id: p.id, name: String(p.name).trim(), multiplier: Number(p.multiplier),
        price: Number(p.price), barcode: String(p.barcode || "").trim() || generateBarcode(),
      }));

      // Identidad de la prenda (nombre base / talla / color) y lo que comparten
      // todas sus variantes; si es una prenda con variantes, el nombre completo
      // se recalcula y se propaga a las hermanas (ver saveVariantIdentity).
      const siblings = editProd.styleId ? products.filter(x => x.styleId === editProd.styleId) : [];
      const identity = await saveVariantIdentity(companyId, "piso", editProd, siblings, {
        baseName: editProd.styleId ? editForm.baseName : editForm.name,
        size: editForm.size, color: editForm.color,
        category: editForm.category, brand: editForm.brand, description: editForm.description,
      });
      // Fotos: se suben las nuevas y se aplican a las tallas de ESTE COLOR (cada color tiene las suyas).
      const colorMates = [editProd, ...siblings.filter(x => x.id !== editProd.id && normalizeColor(x.color || "") === normalizeColor(editProd.color || ""))];
      let photoWarn = "";
      const photosChanged = editForm.newPhotos.length > 0 || editForm.photos.length !== (editProd.photos || []).length;
      if (photosChanged) {
        let urls = editForm.photos;
        if (editForm.newPhotos.length) {
          const up = await uploadGarmentPhotos(companyId, editProd.styleId || editProd.id, editForm.newPhotos.map(x => x.file), editForm.photosApproved);
          urls = [...urls, ...up.urls];
          if (up.failed) photoWarn = `${up.failed} foto(s) no se pudieron subir. `;
        }
        await setStylePhotos(companyId, "piso", colorMates, urls);
      }
      if (identity.failed.length || photoWarn) {
        setCreatedNotice({ tone: "warn", text: `${photoWarn}${identity.failed.length ? `No se pudo actualizar el nombre en: ${identity.failed.join(", ")}.` : ""}` });
      }

      await updateProduct(companyId, editProd.id, {
        sku: editForm.sku,
        price: price || 0,
        ...(canViewFinance && Number.isFinite(cost) ? { cost } : {}),
        minStock: finalMinStock,
        packQty: packQty || null,
        barcode: barcode || editProd.barcode || generateBarcode(),
        presentations: presentationsToSave,
        unitType: editForm.unitType || "unidad",
        status: statusBeforeStockChange,
      });

      // "Aplicar a todas las variantes": copia el precio de la presentación base
      // (Unidad ×1) a las hermanas. Solo toca precio y el precio de su "Unidad";
      // no pisa el stock, costo ni otras presentaciones (packs) de cada una.
      if (editForm.applyPriceAll && editProd.styleId) {
        const unitPrice = Number(presentationsToSave.find(p => Number(p.multiplier) === 1)?.price) || price || 0;
        const failedPrice = [];
        for (const sib of siblings.filter(x => x.id !== editProd.id)) {
          try {
            await updateProduct(companyId, sib.id, {
              price: unitPrice,
              presentations: (sib.presentations || []).map(p => (Number(p.multiplier) === 1 ? { ...p, price: unitPrice } : p)),
            });
          } catch (err) { logError("Error al aplicar precio a variante:", err); failedPrice.push(sib.name); }
        }
        if (failedPrice.length) {
          setCreatedNotice({ tone: "warn", text: `El precio no se pudo aplicar en: ${failedPrice.join(", ")}.` });
        }
      }

      // BUG QUE ESTO CORRIGE: con stock decimal (productos por Peso), restar
      // dos numeric(14,3) en JS puede arrastrar un residuo de coma flotante
      // minúsculo (ej. 10.1 - 10 = 0.0999999999999996) — sin un umbral, eso
      // disparaba un adjustProductStock() fantasma por una fracción de
      // gramo cada vez que se guardaba el formulario sin haber tocado el
      // stock. 0.0005 kg (medio gramo) es indetectable en la práctica pero
      // mayor a cualquier residuo de precisión de punto flotante posible acá.
      const stockDelta = Number((finalStock - editProd.stock).toFixed(3));
      if (Math.abs(stockDelta) > 0.0005) {
        await adjustProductStock(companyId, editProd.id, {
          type: stockDelta > 0 ? "add" : "remove",
          qty: Math.abs(stockDelta),
          user: userName,
        });
      }

      closeEditor();
    } catch (err) {
      setEditError(logAndGetErrorMessage(err, "Error al editar producto:"));
    } finally {
      setEditSaving(false);
    }
  };

  // HALLAZGO CORREGIDO: antes esto era un window.confirm() nativo + alert()
  // nativo en el catch. Ahora solo abre el ConfirmDialog (ver render más
  // abajo); confirmDeleteProduct() es la función que de verdad borra, y se
  // la pasamos como onConfirm — si tira, el propio ConfirmDialog muestra
  // err.message y queda abierto en vez de interrumpir con un alert().
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmDeleteStyleOpen, setConfirmDeleteStyleOpen] = useState(false);
  // Elimina TODAS las variantes de la prenda seleccionada. Una por una (cada borrado
  // pasa por RLS/permiso); si alguna falla se informa cuántas quedaron.
  async function confirmDeleteWholeStyle() {
    const sibs = products.filter(x => x.styleId && x.styleId === selectedProduct?.styleId);
    let failed = 0;
    for (const v of sibs) {
      try { await deleteProduct(companyId, v.id); } catch (err) { failed += 1; logError("Error al eliminar variante:", err); }
    }
    if (failed) throw new Error(`No se pudieron eliminar ${failed} de ${sibs.length} variantes. Revisa tus permisos e inténtalo de nuevo.`);
    setSelectedProdId(null);
  }
  const handleDeleteProduct = () => {
    if (!selectedProduct) return;
    setConfirmDeleteOpen(true);
  };
  async function confirmDeleteProduct() {
    try {
      await deleteProduct(companyId, selectedProduct.id);
      setSelectedProdId(null);
    } catch (err) {
      throw new Error(logAndGetErrorMessage(err, "Error al eliminar producto:", "Hubo un error al eliminar el producto."));
    }
  }

  const stats = [
    { label: "Variantes", icon: <Box size={17} />, color: "text-sky-400" },
    { label: "En stock", icon: <CheckCircle size={17} />, color: "text-emerald-400" },
    { label: "Stock bajo", icon: <AlertTriangle size={17} />, color: "text-amber-400" },
    { label: "Agotadas", icon: <X size={17} />, color: "text-rose-400" },
  ];

  return (
    <div className="space-y-5">
      {createdNotice && (
        <div role="status" className={`flex items-start gap-2 p-3 rounded-xl text-sm border ${createdNotice.tone === "warn" ? "bg-amber-500/10 border-amber-500/30 text-amber-300" : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"}`}>
          {createdNotice.tone === "warn" ? <AlertTriangle size={15} className="flex-shrink-0 mt-0.5" /> : <CheckCircle size={15} className="flex-shrink-0 mt-0.5" />}
          <span className="flex-1">{createdNotice.text}</span>
          <button onClick={() => setCreatedNotice(null)} aria-label="Cerrar aviso"><X size={14} /></button>
        </div>
      )}
      <section aria-label="Inventario del piso de venta" className="vf-panel rounded-2xl p-3 sm:p-5 space-y-4">
        <div className="flex flex-wrap gap-3 justify-between items-center">
          <div>
            <h2 className="text-lg font-bold tracking-tight">Inventario</h2>
            <p className="text-xs text-slate-400">Piso de venta · Elige un estado para filtrar</p>
          </div>
          {plan.advanced ? <button type="button" aria-pressed={restocking}
            onClick={() => { setRestocking(!restocking); setStatusFilter("Todos"); resetPage(); }}
            className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold border ${restocking ? "bg-amber-400 border-amber-400 text-slate-950" : "bg-amber-400/10 text-amber-300 border-amber-400/30 hover:bg-amber-400/20"}`}>
            <ListPlus size={17} /> {restocking ? "Salir de reposición" : "Plan de reposición"}
          </button> : <Upgrade>Excel y el plan de reposición requieren Pro o Max.</Upgrade>}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
          {stats.map(({label, icon, color}, i) => {
            const status = STOCK_STATUS[i-1] || "Todos";
            const active = !restocking && status === statusFilter;
            const count = i ? matches.filter(p => p.status === status).length : matches.length;
            return <button key={label} type="button" aria-pressed={active}
              onClick={() => { setStatusFilter(active ? "Todos" : status); setRestocking(false); resetPage(); }}
              className={`text-left rounded-xl p-3 sm:p-4 flex items-center gap-3 transition-colors border ${active ? "border-amber-400/60 bg-amber-400/5" : "border-slate-700/70 bg-slate-800/60 hover:border-slate-500"}`}>
              <span className={`${color} bg-slate-900/60 p-2 rounded-lg`}>{icon}</span>
              <span><span className="block text-xl sm:text-2xl font-bold text-white tabular-nums">{loadingP ? "…" : count}</span>
                <span className="block text-xs text-slate-300">{label}</span></span>
            </button>;
          })}
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[min(100%,16rem)]">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="search" aria-label="Buscar prendas" value={search} onChange={e => { setSearch(e.target.value); resetPage(); }}
              placeholder="Nombre, talla, color, SKU o código…"
              className="w-full pl-9 pr-3 py-2.5 bg-slate-950/40 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-400" />
          </div>
          <button type="button" className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-amber-300 text-sm" onClick={()=>setScannerTarget("search")}><ScanBarcode size={16}/>Escanear</button>
          <select aria-label="Categoría" value={category} onChange={e => { setCategory(e.target.value); resetPage(); }}
            className="max-w-full bg-slate-900 text-slate-200 border border-slate-700 rounded-lg text-sm py-2.5 px-3">
            <option value="">Todas las categorías</option>
            {categories.map(c => <option key={c}>{c}</option>)}
          </select>
          {(category || search || statusFilter !== "Todos" || restocking) &&
            <button onClick={resetFilters} className="flex gap-1.5 items-center text-xs text-amber-300 p-2"><RotateCcw size={14}/>Limpiar</button>}
        </div>
        {restocking && <div className="text-sm text-amber-200 border-l-2 border-amber-400 pl-3">
          <strong>{totalNeeded} unidades por reponer</strong>
          <p className="text-xs text-slate-300 mt-1">Se sugiere superar el mínimo en una unidad por variante. Primero se muestran las agotadas. Revisa el almacén antes de comprar.</p>
        </div>}
      </section>
      <div className="flex flex-wrap gap-2 items-center">
        <span role="status" className="text-xs text-slate-300 mr-auto tabular-nums">{filtered.length} de {products.length} variantes</span>
        {canEdit && products.length > 0 && (
          <button type="button" aria-label="Conteo" onClick={() => setShowStocktake(true)} className="flex items-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-semibold border bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200 transition-colors">
            <ClipboardCheck size={14} /> <span className="hidden sm:inline">Conteo</span>
          </button>
        )}
        {plan.advanced && products.length > 0 && (
          <button type="button" disabled={restocking && !filtered.length} onClick={handleExportInventory} className="flex items-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-semibold border bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200 transition-colors">
            <FileSpreadsheet size={14} /> <span className="inline">{restocking ? "Exportar reposición" : "Exportar inventario"}</span>
          </button>
        )}
        {!restocking && <button type="button" onClick={() => { setGrouped(g => !g); resetPage(); }} aria-pressed={grouped}
          className={`px-3 py-2.5 rounded-lg text-xs font-semibold border transition-colors ${grouped ? "bg-amber-500/15 border-amber-500/50 text-amber-300" : "bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200"}`}>
          Agrupar por prenda
        </button>}
        {canCreate && (
          <>
            {plan.advanced && <button onClick={() => setShowImport(true)}
              className="flex items-center gap-2 px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-semibold text-sm rounded-lg transition-colors">
              <FileSpreadsheet size={15} /> <span className="inline">Importar</span><span className="hidden sm:inline">Excel</span>
            </button>}
            <button onClick={() => setShowNewProd(true)}
              className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-bold text-sm rounded-lg transition-colors">
              <Plus size={15} /> Prenda
            </button>
          </>
        )}
      </div>

      {/* Table */}
      {loadingP ? <Spinner /> : (
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl overflow-hidden">
          {/* max-h + overflow-y-auto: con muchos productos la tabla scrollea
              adentro de su propio recuadro en vez de estirar toda la página
              (que se veía "amontonada" al mezclarse con el resto de la UI).
              El thead queda sticky arriba para no perder las columnas al
              bajar. */}
          <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
            <table className="vf-inventory w-full text-sm">
              <thead className="sticky top-0 z-10 bg-slate-800">
                <tr className="border-b border-slate-700/80">
                  <th className="text-left py-3 px-4 text-xs text-slate-400 uppercase tracking-wider">SKU</th>
                  <th className="text-left py-3 px-4 text-xs text-slate-400 uppercase tracking-wider">Prenda</th>
                  <th className="text-right py-3 px-4 text-xs text-slate-400 uppercase tracking-wider">Stock físico</th>
                  {restocking && <th className="text-right py-3 px-4 text-xs text-amber-300 uppercase">Reponer</th>}
                  <th className="text-right py-3 px-4 text-xs text-slate-400 uppercase tracking-wider hidden sm:table-cell">Precio</th>
                  <th className="text-center py-3 px-4 text-xs text-slate-400 uppercase tracking-wider">Estado</th>
                  <th className="py-3 px-4 text-xs text-slate-400 uppercase tracking-wider"></th>
                </tr>
              </thead>
              <tbody>
                {displayRows.slice(0, visibleCount).map((row, idx) => {
                  if (row.kind === "group") {
                    const open = search.trim() || expandedStyles.has(row.key);
                    return (
                      <tr tabIndex={0} onKeyDown={activateRow} key={`g-${row.key}`} onClick={() => toggleStyle(row.key)} aria-expanded={!!open}
                        className="border-b border-slate-700/40 cursor-pointer hover:bg-slate-700/40 transition-colors bg-slate-800/40">
                        <td className="py-3 px-4 font-mono text-xs text-slate-400">{row.sku}</td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <PhotoThumb photos={row.photos} title={row.name} />
                            <div className="min-w-0">
                              <span className="block text-slate-100 font-semibold truncate">{row.name}</span><span className="block sm:hidden text-[10px] text-slate-400 truncate">{row.sku}</span>
                              <span className="text-[10px] text-slate-400">{open ? "▾" : "▸"} {row.items.length} variantes</span>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold"><span className={row.stock === 0 ? "text-red-400" : row.status === "En Stock" ? "text-emerald-400" : "text-amber-400"}>{row.stock}</span><Availability stock={row.stock} reserved={row.items.reduce((n,x)=>n+Number(held[x.id]||0),0)} /></td>
                        <td className="py-3 px-4 text-right font-mono text-slate-300 hidden sm:table-cell">{row.minPrice === row.maxPrice ? formatMoney(row.minPrice, currencySymbol) : `${formatMoney(row.minPrice, currencySymbol)} – ${formatMoney(row.maxPrice, currencySymbol)}`}</td>
                        <td className="py-3 px-4 text-center"><StatusBadge status={row.status} /></td>
                        <td className="py-3 px-4"></td>
                      </tr>
                    );
                  }
                  const p = row.item;
                  return (
                  <tr tabIndex={0} onKeyDown={activateRow} key={p.id} onClick={() => { setSelectedProdId(p.id); setAdjustError(""); setAdjustQty("");
                      setAdjustPresentationId(null); setAdjustType("add"); setLabelMsg(""); setLabelCopies("");
                      setProductHistory([]); setLoadingProductHistory(true); }}
                    className={`border-b border-slate-700/30 cursor-pointer hover:bg-slate-700/40 transition-colors group ${idx % 2 === 0 ? "" : "bg-slate-800/20"}`}>
                    <td className={`py-3 ${row.nested ? "pl-8 pr-4" : "px-4"} font-mono text-xs text-slate-400`}>{p.sku}</td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <PhotoThumb photos={p.photos} title={p.baseName || p.name} />
                        <div className="min-w-0">
                          <span className="block text-slate-200 font-medium group-hover:text-amber-400 transition-colors truncate">{p.baseName || p.name}</span><span className="block sm:hidden text-[10px] text-slate-400 truncate">{p.sku}</span>
                          {variantLabel(p) && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-slate-700/70 text-slate-300 mt-0.5">{variantLabel(p)}</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold">
                      <span className={p.stock === 0 ? "text-red-400" : p.stock <= p.minStock ? "text-amber-400" : "text-emerald-400"}>{p.stock}{p.unitType === "peso" ? " kg" : ""}</span>
                      <Availability stock={p.stock} reserved={held[p.id]} />
                    </td>
                    {restocking && <td className="py-3 px-4 text-right text-amber-300 font-bold tabular-nums">+{unitsToRestock(p)}<span className="block text-xs text-slate-400 font-normal">Mín. {p.minStock ?? 0}</span></td>}
                    <td className="py-3 px-4 text-right font-mono text-slate-300 hidden sm:table-cell">{formatMoney(p.price, currencySymbol)}</td>
                    <td className="py-3 px-4 text-center"><StatusBadge status={p.status} /></td>
                    <td className="py-3 px-4 text-center">
                      {canEdit && (
                        <button onClick={e => openEdit(p, e)} aria-label="Editar producto"
                          className="p-1.5 text-slate-500 hover:text-amber-400 hover:bg-slate-700 rounded-lg transition-colors">
                          <Edit3 size={13} />
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })}
                {displayRows.length === 0 && <tr><td colSpan={restocking ? 7 : 6} className="text-center py-12 text-slate-500">{restocking ? "Sin reposiciones pendientes para esta selección" : "No se encontraron prendas"}</td></tr>}
                {displayRows.length > visibleCount && (
                  <tr>
                    <td colSpan={restocking ? 7 : 6} className="text-center py-3">
                      <button type="button" onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
                        className="px-4 py-2 text-xs font-semibold text-amber-400 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors">
                        Mostrar más ({displayRows.length - visibleCount} restantes)
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Slide-over detalle ── */}
      {selectedProduct && (
        <div className="fixed inset-0 z-50 flex">
          <div className="hidden sm:block flex-1 bg-black/50 backdrop-blur-sm" onClick={() => setSelectedProdId(null)} />
          <div className="w-full sm:max-w-md bg-slate-900 border-l border-slate-700 flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-700">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-mono text-amber-400">{selectedProduct.sku}</p>
                <h3 className="text-base sm:text-lg font-bold text-white truncate">{selectedProduct.name}</h3>
              </div>
              <button onClick={() => setSelectedProdId(null)} aria-label="Cerrar" className="ml-3 p-2 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition-colors flex-shrink-0"><X size={18} /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 sm:space-y-5">
              {/* Barcode */}
              {selectedProduct.barcode && (
                <div>
                  <p className="text-xs text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5"><ScanBarcode size={11} className="text-amber-400" />Código de Barras</p>
                  <BarcodeDisplay value={selectedProduct.barcode} showDownload productName={selectedProduct.name} />
                  {/* Etiquetas imprimibles: por defecto una por prenda en stock */}
                  <div className="mt-3 p-3 bg-slate-800/60 border border-slate-700/50 rounded-lg space-y-2">
                    <p className="text-xs text-slate-400">Etiquetas para colgar (50 × 30 mm)</p>
                    <div className="flex items-center gap-2">
                      <input type="number" min="1" max="500" step="1" value={labelCopies} aria-label="Cantidad de etiquetas"
                        onChange={e => setLabelCopies(e.target.value)} placeholder={String(Math.max(1, Math.floor(Number(selectedProduct.stock) || 1)))}
                        className="w-20 px-2 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-center text-slate-200 focus:outline-none focus:border-amber-500" />
                      <button type="button" onClick={() => handlePrintLabels([{ ...selectedProduct, copies: labelCopies || Math.max(1, Math.floor(Number(selectedProduct.stock) || 1)) }])}
                        className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-900 rounded-lg text-xs font-bold">Imprimir</button>
                      {selectedProduct.styleId && products.filter(x => x.styleId === selectedProduct.styleId).length > 1 && (
                        <button type="button" onClick={() => handlePrintLabels(products.filter(x => x.styleId === selectedProduct.styleId).map(x => ({ ...x, copies: Math.floor(Number(x.stock) || 0) })))}
                          className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg text-xs font-semibold">Todas las variantes (según stock)</button>
                      )}
                    </div>
                    {labelMsg && <p role="status" className="text-[11px] text-amber-300">{labelMsg}</p>}
                  </div>
                </div>
              )}
              {/* Descripción */}
              {selectedProduct.description && (
                <div className="bg-slate-800/60 rounded-lg p-3 border border-slate-700/50">
                  <p className="text-xs text-slate-400 mb-1">Descripción</p>
                  <p className="text-sm text-slate-300 whitespace-pre-wrap">{selectedProduct.description}</p>
                </div>
              )}
              {/* Info grid */}
              <div className="grid grid-cols-2 gap-3">
                {[
                  { label: "Stock Actual",  value: selectedProduct.unitType === "peso" ? `${selectedProduct.stock} kg` : selectedProduct.stock, mono: true,  color: selectedProduct.stock === 0 ? "text-red-400" : selectedProduct.stock <= selectedProduct.minStock ? "text-amber-400" : "text-emerald-400" },
                  { label: "Stock Mínimo",  value: selectedProduct.unitType === "peso" ? `${selectedProduct.minStock} kg` : selectedProduct.minStock, mono: true,  color: "text-slate-300" },
                  { label: "Costo de Venta", value: `${formatMoney(selectedProduct.price, currencySymbol)}`, mono: true, color: "text-slate-300" },
                  ...(canViewFinance ? [{ label: selectedProduct.unitType === "peso" ? "Costo de Compra (por Kg)" : "Costo de Compra", value: `${formatMoney(selectedProduct.cost, currencySymbol)}`, mono: true, color: "text-slate-300" }] : []),
                ].map((item, i) => (
                  <div key={i} className="bg-slate-800/60 rounded-lg p-3 border border-slate-700/50">
                    <p className="text-xs text-slate-400 mb-1">{item.label}</p>
                    <p className={`font-semibold ${item.mono ? "font-mono" : ""} ${item.color}`}>{item.value}</p>
                  </div>
                ))}
              </div>

              {/* Presentaciones de venta */}
              {(() => {
                const presentations = getSellablePresentations(selectedProduct);
                if (presentations.length <= 1) return null;
                return (
                  <div>
                    <p className="text-xs text-slate-400 uppercase tracking-wider mb-2">Presentaciones de venta</p>
                    <div className="space-y-1.5">
                      {presentations.map(pres => (
                        <div key={pres.id} className="flex items-center justify-between bg-slate-800/60 rounded-lg p-2.5 border border-slate-700/50">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-200">{pres.name}</p>
                            <p className="text-[11px] text-slate-500 font-mono">{pres.multiplier} und/{pres.name.toLowerCase()} {pres.barcode ? `· ${pres.barcode}` : ""}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-bold font-mono text-amber-400">{formatMoney(pres.price, currencySymbol)}</p>
                            <p className="text-[10px] text-slate-500 font-mono">
                              ≈ {selectedProduct.unitType === "peso"
                                ? (Number(selectedProduct.stock || 0) / (Number(pres.multiplier) || 1)).toFixed(3)
                                : Math.floor((selectedProduct.stock || 0) / (Number(pres.multiplier) || 1))} disp.
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50 flex items-center gap-2 flex-wrap">
                <StatusBadge status={selectedProduct.status} />
              </div>

              {canCreate && selectedProduct.styleId && (
                <button
                  onClick={() => setAddVariantsFor(selectedProduct)}
                  className="w-full flex items-center justify-center gap-2 py-2 mb-3 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-400 text-xs font-bold rounded-lg transition-colors"
                >
                  <Plus size={13} /> Agregar tallas o colores a esta prenda
                </button>
              )}

              {/* Ajustar Stock */}
              {canEdit && (
                <div className="bg-slate-800/60 rounded-xl border border-slate-700/50 p-4">
                  <h4 className="text-sm font-semibold text-white mb-3 flex items-center gap-2"><Zap size={14} className="text-amber-400" />Ajustar Stock</h4>
                  <div className="flex gap-2 mb-3">
                    {[{ t: "add", l: "Entrada", icon: <ArrowUpCircle size={13} />, cls: "bg-emerald-500/20 border-emerald-500/50 text-emerald-400" }, { t: "remove", l: "Salida", icon: <ArrowDownCircle size={13} />, cls: "bg-red-500/20 border-red-500/50 text-red-400" }].map(b => (
                      <button key={b.t} onClick={() => setAdjustType(b.t)}
                        className={`flex-1 py-2 text-xs rounded-lg border flex items-center justify-center gap-1.5 transition-colors ${adjustType === b.t ? b.cls : "border-slate-600 text-slate-400 hover:border-slate-500"}`}>
                        {b.icon}{b.l}
                      </button>
                    ))}
                  </div>
                  {adjustPresentations.length > 1 && (
                    <div className="mb-3">
                      <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5">Contar en</p>
                      <div className="flex flex-wrap gap-1.5">
                        {adjustPresentations.map(pres => (
                          <button key={pres.id} type="button" onClick={() => setAdjustPresentationId(pres.id)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                              adjustPresentation?.id === pres.id
                                ? "bg-amber-500 border-amber-500 text-slate-900"
                                : "bg-slate-700/60 border-slate-600 text-slate-300 hover:border-slate-500"
                            }`}>
                            {pres.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {Number(adjustPresentation?.multiplier) > 1 && (
                    <p className="text-[11px] text-amber-400/80 mb-2">📦 Ingresa cuántos "{adjustPresentation.name}" ({adjustPresentation.multiplier} {selectedProduct.unitType === "peso" ? "kg" : "und"} c/u); el stock se despacha automáticamente {selectedProduct.unitType === "peso" ? "en Kg" : "en unidades"}.</p>
                  )}
                  <div className="flex gap-2">
                    <input type="number" value={adjustQty} onChange={e => setAdjustQty(e.target.value)} min="0" step={selectedProduct.unitType === "peso" ? "0.001" : "1"}
                      placeholder={Number(adjustPresentation?.multiplier) > 1 ? `Cantidad de "${adjustPresentation.name}"` : selectedProduct.unitType === "peso" ? "Cantidad (kg)" : "Cantidad (unidades)"}
                      className="flex-1 px-3 py-2 bg-slate-700 border border-slate-600 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                    <button onClick={handleAdjust} disabled={adjusting}
                      className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 font-semibold text-sm rounded-lg transition-colors flex items-center gap-1">
                      {adjusting && <Loader2 size={13} className="animate-spin" />}Aplicar
                    </button>
                  </div>
                  {Number(adjustPresentation?.multiplier) > 1 && Number(adjustQty) > 0 && (
                    <p className="text-[11px] text-slate-500 mt-1.5">= {Number(adjustQty) * Number(adjustPresentation.multiplier)} {selectedProduct.unitType === "peso" ? "kg" : "unidades"} en total</p>
                  )}
                  {adjustError && <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-lg mt-2">{adjustError}</p>}
                </div>
              )}

              {/* Historial */}
              <div>
                <h4 className="text-sm font-semibold text-white mb-3 flex items-center gap-2"><History size={14} className="text-amber-400" />Historial</h4>
                <div className="space-y-2">
                  {loadingProductHistory ? <Spinner /> : (<>
                    {productHistory.map((h, i) => {
                      // Entradas: compras, lote surtido clasificado, ajuste +, y devolución a proveedor ANULADA
                      // (vuelve el stock). "Devolución a proveedor" a secas es una salida.
                      const isIncrease = h.action?.includes("Compra") || h.action?.includes("Recibido") || h.action?.includes("+")
                        || h.action === "Devolución de cliente" || h.action === "Devolución por venta cancelada" || h.action === "Lote surtido" || h.action === "Devolución anulada";
                      return (
                      <div key={h.id || i} className="flex items-center gap-3 p-3 bg-slate-800/40 rounded-lg border border-slate-700/30">
                        <div className={`p-1.5 rounded-lg ${isIncrease ? "bg-emerald-500/20 text-emerald-400" : "bg-red-500/20 text-red-400"}`}>
                          {isIncrease ? <ArrowUpCircle size={13} /> : <ArrowDownCircle size={13} />}
                        </div>
                        <div className="flex-1">
                          <p className="text-xs font-medium text-slate-300">
                            {h.action} <span className={`font-mono font-bold ${isIncrease ? "text-emerald-400" : "text-red-400"}`}>{isIncrease ? "+" : "-"}{h.qty}</span>
                          </p>
                          <p className="text-xs text-slate-500">{h.date} · {h.userName || h.user}
                            {h.stockBefore != null && h.stockAfter != null && <span className="block text-slate-300">Stock {h.stockBefore} → {h.stockAfter}</span>}</p>
                        </div>
                      </div>
                      );
                    })}
                    {productHistory.length === 0 && <p className="text-xs text-slate-600 text-center py-4">Sin historial</p>}
                  </>)}
                </div>
              </div>

              {/* Zona de Peligro */}
              {canDelete && (
                <div className="bg-red-500/10 rounded-xl border border-red-500/20 p-4 mt-5">
                  <h4 className="text-sm font-semibold text-red-400 mb-2 flex items-center gap-2"><AlertTriangle size={14} />Zona de Peligro</h4>
                  <button
                    onClick={handleDeleteProduct}
                    className="w-full text-center py-2 bg-red-500/20 hover:bg-red-500/40 text-red-400 text-xs font-bold rounded-lg transition-colors"
                  >
                    {selectedProduct.styleId ? "Eliminar esta variante" : "Eliminar Producto Permanentemente"}
                  </button>
                  {selectedProduct.styleId && products.filter(x => x.styleId === selectedProduct.styleId).length > 1 && (
                    <button
                      onClick={() => setConfirmDeleteStyleOpen(true)}
                      className="w-full text-center py-2 mt-2 bg-red-500/10 hover:bg-red-500/30 text-red-400 text-xs font-bold rounded-lg transition-colors border border-red-500/30"
                    >
                      Eliminar la prenda completa ({products.filter(x => x.styleId === selectedProduct.styleId).length} variantes)
                    </button>
                  )}
                </div>
              )}

            </div>
          </div>
        </div>
      )}

      {/* ── Modal: Nueva Prenda ── */}
      {showNewProd && (
        <NewGarmentModal
          companyId={companyId} userName={userName}
          products={products} warehouseProducts={warehouseProducts} locations={locations}
          canManageWarehouse={canManageWarehouse} canViewFinance={canViewFinance} canPurchase={canPurchase}
          onClose={() => setShowNewProd(false)}
          onCreated={handleGarmentCreated}
        />
      )}

      {showStocktake && (
        <StocktakeModal companyId={companyId} userName={userName} products={products} onClose={() => setShowStocktake(false)} />
      )}

      {addVariantsBase && (
        <NewGarmentModal
          base={addVariantsBase}
          companyId={companyId} userName={userName}
          products={products} warehouseProducts={warehouseProducts} locations={locations}
          canManageWarehouse={canManageWarehouse} canViewFinance={canViewFinance} canPurchase={canPurchase}
          onClose={() => setAddVariantsFor(null)}
          onCreated={handleGarmentCreated}
        />
      )}

      {/* ── Modal: Editar Producto ── */}
      {editProd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={closeEditor} />
          <div className="relative z-10 w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-5 border-b border-slate-700">
              <div>
                <h3 className="font-bold text-white flex items-center gap-2"><Edit3 size={16} className="text-amber-400" />Editar Producto</h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5">{editProd.sku}</p>
              </div>
              <button onClick={closeEditor} aria-label="Cerrar" className="p-2 hover:bg-slate-800 rounded-lg text-slate-400"><X size={18} /></button>
            </div>
            <div className="p-5 overflow-y-auto max-h-[70vh] space-y-4">
              {/* Identificación */}
              <div>
                <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">Identificación</p>
                <div className="grid grid-cols-2 gap-3">
                  {editProd.styleId ? (
                    <>
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">Nombre de la prenda * <span className="text-slate-500">(cambia en todas sus variantes)</span></label>
                        <input type="text" value={editForm.baseName} onChange={e => setEditForm(p => ({ ...p, baseName: e.target.value }))}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Talla</label>
                        <input type="text" value={editForm.size} onChange={e => setEditForm(p => ({ ...p, size: e.target.value.toUpperCase() }))}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Color</label>
                        <input type="text" value={editForm.color} onChange={e => setEditForm(p => ({ ...p, color: e.target.value }))}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                    </>
                  ) : (
                    <div className="col-span-2">
                      <label className="text-xs text-slate-400 mb-1 block">Nombre de la prenda *</label>
                      <input type="text" value={editForm.name} onChange={e => setEditForm(p => ({ ...p, name: e.target.value }))}
                        className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                    </div>
                  )}
                  <div className="col-span-2">
                    <label className="text-xs text-slate-400 mb-1 block">Fotos <span className="text-slate-500">({editProd?.color ? `valen para todas las tallas del color ${editProd.color}` : "valen para esta prenda"} · la primera es la portada)</span></label>
                    <CatalogPhotoNotice pending={editForm.newPhotos.length > 0} checked={editForm.photosApproved}
                      onChange={photosApproved => setEditForm(p => ({ ...p, photosApproved }))} />
                    <div className="flex flex-wrap gap-2">
                      {editForm.photos.map((url, i) => (
                        <div key={url} className="relative w-14 h-14 rounded-lg overflow-hidden border border-slate-700">
                          <img loading="lazy" decoding="async" src={url} alt={`Foto ${i + 1}`} className="w-full h-full object-cover" />
                          <button type="button" aria-label={`Quitar foto ${i + 1}`} onClick={() => setEditForm(p => ({ ...p, photos: p.photos.filter(u => u !== url) }))}
                            className="absolute top-0 right-0 bg-black/70 text-white p-0.5 rounded-bl"><X size={11} /></button>
                        </div>
                      ))}
                      {editForm.newPhotos.map((ph, i) => (
                        <div key={ph.key} className="relative w-14 h-14 rounded-lg overflow-hidden border border-amber-500/60">
                          <PhotoPreview file={ph.file} alt="Foto nueva" />
                          <button type="button" aria-label="Quitar foto nueva" onClick={() => { setEditForm(p => ({ ...p, newPhotos: p.newPhotos.filter((_, k) => k !== i) })); }}
                            className="absolute top-0 right-0 bg-black/70 text-white p-0.5 rounded-bl"><X size={11} /></button>
                        </div>
                      ))}
                      {editForm.photos.length + editForm.newPhotos.length < 6 && (
                        <label className="w-14 h-14 flex items-center justify-center border border-dashed border-slate-600 rounded-lg text-slate-500 hover:text-amber-400 cursor-pointer">
                          <Plus size={16} />
                          <input type="file" accept="image/*" multiple className="hidden" onChange={e => {
                            const imgs = Array.from(e.target.files || []).filter(f => f.type.startsWith("image/"));
                            const selected = imgs.slice(0, 6 - editForm.photos.length - editForm.newPhotos.length)
                              .map(file => ({ file, key: ++photoKey.current }));
                            setEditForm(p => ({ ...p, photosApproved:false, newPhotos: [...p.newPhotos, ...selected] }));
                            e.target.value = "";
                          }} />
                        </label>
                      )}
                    </div>
                  </div>
                  <div className="col-span-2">
                    <label className="text-xs text-slate-400 mb-1 block">SKU *</label>
                    <input type="text" value={editForm.sku} onChange={e => setEditForm(p => ({ ...p, sku: e.target.value }))}
                      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                  </div>
                  <div className="col-span-2">
                    <label className="text-xs text-slate-400 mb-1 block">Descripción</label>
                    <p className="text-[10px] text-slate-500 mb-1">Se muestra al vender</p>
                    <textarea value={editForm.description} onChange={e => setEditForm(p => ({ ...p, description: e.target.value }))} placeholder="Ej: Talla M, color azul, incluye garantía de 6 meses…" rows={2}
                      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors resize-none" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 mb-1 block">Categoría <span className="text-slate-500 normal-case font-normal">(opcional)</span></label>
                    <input type="text" value={editForm.category} onChange={e => setEditForm(p => ({ ...p, category: e.target.value }))} placeholder="Ej: Bebidas"
                      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 mb-1 block">Marca <span className="text-slate-500 normal-case font-normal">(opcional)</span></label>
                    <input type="text" value={editForm.brand} onChange={e => setEditForm(p => ({ ...p, brand: e.target.value }))} placeholder="Ej: Coca-Cola"
                      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                  </div>
                </div>
              </div>

              {/* Presentaciones de venta — mismo componente que "Nuevo
                  Producto"; a diferencia de esa, acá SÍ se puede quitar la
                  presentación de empaque si el producto dejó de venderse
                  así (solo "Unidad"/"Kg", la base, queda protegida). */}
              <PresentationsEditor
                presentations={editForm.presentations || []}
                onChange={(presentations) => setEditForm(p => ({ ...p, presentations }))}
                currencySymbol={currencySymbol}
                onScanRequest={(index) => setScannerTarget({ form: "edit", index })}
                cost={canViewFinance ? Number(editForm.cost) || 0 : undefined}
                unitType={editForm.unitType}
              />

              {editProd.styleId && products.filter(x => x.styleId === editProd.styleId).length > 1 && (
                <label className="flex items-start gap-2 text-xs text-slate-400 cursor-pointer">
                  <input type="checkbox" checked={!!editForm.applyPriceAll} onChange={e => setEditForm(p => ({ ...p, applyPriceAll: e.target.checked }))} className="mt-0.5 accent-amber-500" />
                  <span>Aplicar este precio de venta (por unidad) a <strong>todas las tallas y colores</strong> de la prenda.</span>
                </label>
              )}

              {/* Costo — el precio de venta ya se define arriba, por presentación. */}
              {canViewFinance && (() => {
                const basePrice = Number((editForm.presentations || []).find(p => p.isBase)?.price) || 0;
                const cost = Number(editForm.cost) || 0;
                const profit = basePrice > 0 && cost > 0 ? calcProfit(basePrice, cost) : 0;
                const margin = basePrice > 0 && cost > 0 ? calcMarginPercent(basePrice, cost) : 0;
                return (
                  <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-4 space-y-3">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider">Costo</p>
                    <div>
                      <label className="text-xs font-semibold text-sky-400 mb-0.5 block">Costo de Compra ({currencySymbol})</label>
                      <p className="text-[10px] text-slate-500 mb-1.5">{editForm.unitType === "peso" ? "Lo que paga al proveedor, por Kg" : "Lo que paga al proveedor, por unidad"}</p>
                      <input type="number" min="0" step="0.01" value={editForm.cost} onChange={e => setEditForm(p => ({ ...p, cost: e.target.value }))}
                        className="w-full px-3 py-2 bg-slate-900 border border-sky-500/30 rounded-lg text-sm text-sky-300 font-mono focus:outline-none focus:border-sky-500 transition-colors" />
                    </div>
                    {basePrice > 0 && cost > 0 && (
                      <div className={`flex items-center justify-between px-3 py-2 rounded-lg border text-xs ${margin >= 0 ? "bg-amber-500/10 border-amber-500/30" : "bg-red-500/10 border-red-500/30"}`}>
                        <span className="text-slate-400">{editForm.unitType === "peso" ? "Ganancia por Kg" : "Ganancia por unidad"}</span>
                        <div className="text-right">
                          <span className={`font-mono font-bold ${margin >= 0 ? "text-amber-400" : "text-red-400"}`}>{formatMoney(profit, currencySymbol)}</span>
                          <span className={`ml-2 ${margin >= 0 ? "text-amber-400" : "text-red-400"}`}>({margin.toFixed(1)}% margen)</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Stock — igual que en "Nuevo Producto": un campo por cada
                  presentación (ej. "Cajas" + "Packs" + "Unidades sueltas")
                  en vez de un solo número. No se puede repartir el stock
                  ACTUAL en presentaciones (solo se guarda el total en
                  unidades base), así que estos campos arrancan vacíos y
                  representan "cuánto quiero AGREGAR/AJUSTAR expresado en
                  cada presentación" — si se deja todo vacío, el stock no se
                  toca (ver stockFieldsTouched en handleEditSave); si se
                  llena alguno, la suma reemplaza el total actual. */}
              {(() => {
                const stockRows = (editForm.presentations || [])
                  .filter(p => Number(p.multiplier) > 0)
                  .sort((a, b) => Number(a.multiplier) - Number(b.multiplier));
                const unitLabel = editForm.unitType === "peso" ? "kg" : "unidades";
                const anyTouched = Object.values(editForm.stockByPresentation || {}).some(v => v !== "" && v != null);
                const newTotal = stockRows.reduce(
                  (sum, p) => sum + (Number((editForm.stockByPresentation || {})[p.id]) || 0) * Number(p.multiplier),
                  0
                );
                return (
                  <div>
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">Stock</p>
                    <p className="text-[11px] text-slate-500 mb-2">
                      Stock actual: <span className="text-slate-300 font-mono">{editProd?.stock ?? 0}</span> {unitLabel}
                      {stockRows.length > 1 ? " — ingresa el nuevo total repartido por presentación (deja todo vacío para no tocarlo)." : " — deja el campo vacío para no tocarlo."}
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      {stockRows.map(p => (
                        <div key={p.id}>
                          <label className="text-xs text-slate-400 mb-1 block">
                            {p.isBase ? `Stock nuevo (${unitLabel})` : `Stock nuevo (${p.name || "Pack"})`}
                          </label>
                          {!p.isBase && (
                            <p className="text-[10px] text-slate-500 mb-1">{Number(p.multiplier)} {unitLabel} c/u</p>
                          )}
                          <input
                            type="number" min="0" step={editForm.unitType === "peso" ? "0.001" : "1"}
                            value={(editForm.stockByPresentation || {})[p.id] ?? ""}
                            onChange={e => setEditForm(prod => ({
                              ...prod,
                              stockByPresentation: { ...(prod.stockByPresentation || {}), [p.id]: e.target.value },
                            }))}
                            placeholder="—"
                            className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                          {!p.isBase && Number((editForm.stockByPresentation || {})[p.id]) > 0 && (
                            <p className="text-[10px] text-slate-500 mt-1">= {Number((editForm.stockByPresentation || {})[p.id]) * Number(p.multiplier)} {unitLabel}</p>
                          )}
                        </div>
                      ))}
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Stock mínimo{editForm.unitType === "peso" ? " (kg)" : ""}</label>
                        <p className="text-[10px] text-slate-500 mb-1">Alerta cuando baje de aquí</p>
                        <input type="number" min="0" step={editForm.unitType === "peso" ? "0.001" : "1"} value={editForm.minStock} onChange={e => setEditForm(p => ({ ...p, minStock: e.target.value }))}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                    </div>
                    {anyTouched && (
                      <p className="text-[11px] text-amber-400/80 mt-2">📦 Nuevo total: <span className="font-mono">{newTotal}</span> {unitLabel} (antes: {editProd?.stock ?? 0})</p>
                    )}
                  </div>
                );
              })()}

              {editError && <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-lg mt-3">{editError}</p>}
              <div className="flex gap-3 mt-5">
                <button onClick={closeEditor} className="flex-1 py-2.5 border border-slate-600 text-slate-400 rounded-xl text-sm hover:border-slate-500 transition-colors">Cancelar</button>
                <button onClick={handleEditSave} disabled={!(editProd.styleId ? editForm.baseName : editForm.name) || !editForm.sku || editSaving || (editForm.newPhotos.length > 0 && !editForm.photosApproved)}
                  className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-xl text-sm transition-colors flex items-center justify-center gap-2">
                  {editSaving && <Loader2 size={14} className="animate-spin" />}<Save size={14} />Guardar Cambios
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {plan.advanced && showImport && canCreate && <GarmentExcel destination="piso" canViewFinance={canViewFinance} companyId={companyId} userName={userName}
        products={products} warehouseProducts={warehouseProducts} locations={locations} canPurchase={canPurchase}
        onClose={()=>setShowImport(false)} />}

      {scannerTarget && (
        <BarcodeScanner onDetected={handleBarcodeScan} onClose={() => setScannerTarget(null)} />
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Eliminar producto"
        message={`¿Estás seguro de que quieres eliminar "${selectedProduct?.name}"? Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={confirmDeleteProduct}
        onClose={() => setConfirmDeleteOpen(false)}
      />
      <ConfirmDialog
        open={confirmDeleteStyleOpen}
        title="Eliminar la prenda completa"
        message={`Se eliminarán TODAS las tallas y colores de "${selectedProduct?.baseName || selectedProduct?.name}" (${products.filter(x => x.styleId && x.styleId === selectedProduct?.styleId).length} variantes) con su historial. Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar todo"
        destructive
        onConfirm={confirmDeleteWholeStyle}
        onClose={() => setConfirmDeleteStyleOpen(false)}
      />
    </div>
  );
};


export default InventoryModule;
