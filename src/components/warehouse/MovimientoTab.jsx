// Movimientos manuales de almacén. Las entradas se registran en Mis variantes.
import { createPortal } from "react-dom";
import NewGarmentModal from "../inventory/NewGarmentModal";
import { useState, useRef } from "react";
import {
  Warehouse, Plus, X, Package, RefreshCw, CheckCircle, AlertTriangle, Store, MapPin,
} from "lucide-react";
import { addWarehouseMovement, sendWarehouseToInventory } from "../../services/firestoreService";
import { logAndGetErrorMessage } from "../../utils/errors";
import { TYPE_CFG, SELECTABLE_MOVEMENT_TYPES } from "./constants";
import { calcUnitsFromPacks } from "../../utils/packaging";
import { useDropdownPlacement } from "../../hooks/useDropdownPlacement";

import {validStock} from "../../utils/stockQuantity";
import {usePlan} from "../planContext";
import {compatible,counterpart,normalize,useMovementRequest} from "./transfer";

export default function MovimientoTab({ canCreate=false, canViewFinance=false, locations, warehouseProducts, storeProducts, companyId, userName, stockByProduct }) {
  const submit=useMovementRequest();
  const EMPTY = {
    type: "traslado", productSearch: "", product: null,
    qty: "", reason: "", fromLocationId: "", toLocationId: "",
    // Destino en "Enviar a Tienda" — producto de la TIENDA que recibe el stock
    storeProductSearch: "", storeProduct: null,
  };
  const [form,    setForm]    = useState(EMPTY);
  const [saving,  setSaving]  = useState(false);
  const [success, setSuccess] = useState(false);
  const [error,   setError]   = useState("");

  const [creating,setCreating]=useState(false);
  const [recent,setRecent]=useState(null);
  const inventory=recent && !storeProducts.some(p=>p.id===recent.id) ? [...storeProducts,recent] : storeProducts;
  const existing=counterpart(form.product,inventory);
  function selectProduct(product,type=form.type){
    const destination=type==="envio_inventario" ? counterpart(product,inventory) : null;
    setError("");
    setForm(prev=>({...prev,type,product,productSearch:product?.name || "",
      storeProduct:destination || null,storeProductSearch:destination?.name || product?.name || ""}));
  }
  function created({createdRows,photosFailed}){
    setCreating(false);
    const row=createdRows?.[0];
    if(!row?.id) return setError("Actualiza el inventario y selecciona la nueva prenda.");
    const destination={...form.product,...row,stock:0,unitType:"unidad",barcode:form.product.barcode};
    setRecent(destination);
    setForm(prev=>({...prev,storeProduct:destination,storeProductSearch:row.name}));
    setError(photosFailed ? "Prenda creada. Revisa las fotos pendientes en Inventario." : "");
  }
  const isEnvio = form.type === "envio_inventario";
  const packName = form.product?.packName || "empaque";
  const packQty  = Number(form.product?.packQty) || 1;

  // Buscador de producto — SIEMPRE contra el catálogo propio del almacén,
  // nunca contra el catálogo de la tienda.
  const filtered = form.productSearch && !form.product
    ? warehouseProducts.filter(p => p.name?.toLowerCase().includes(form.productSearch.toLowerCase()) || p.sku?.toLowerCase().includes(form.productSearch.toLowerCase()))
    : [];
  const productAnchorRef = useRef(null);
  const productDropdown = useDropdownPlacement(productAnchorRef, filtered.length > 0 && !form.product);

  // Buscador del producto de TIENDA destino — solo aplica en "Enviar a Tienda"
  const storeFiltered = isEnvio && form.storeProductSearch && !form.storeProduct
    ? inventory.filter(p=>compatible(form.product,p)).filter(p => p.name?.toLowerCase().includes(form.storeProductSearch.toLowerCase()) || p.sku?.toLowerCase().includes(form.storeProductSearch.toLowerCase()))
    : [];
  const storeAnchorRef = useRef(null);
  const storeDropdown = useDropdownPlacement(storeAnchorRef, storeFiltered.length > 0 && !form.storeProduct);

  // El almacén siempre se mueve en EMPAQUES completos (cajas). "qty" es la
  // cantidad de empaques que se descuentan del origen. En "Enviar a Tienda"
  // eso se convierte a unidades reales para sumarlas al stock de la tienda,
  // ya que la tienda vende por unidad.
  const packCount = Number(form.qty) || 0;
  const unitQty   = calcUnitsFromPacks(packCount, packQty);

  const fromStock = form.product && form.fromLocationId
    ? (stockByProduct[form.product.id] || []).find(s => s.locationId === form.fromLocationId)
    : null;

  // Desglose de stock del producto seleccionado en TODAS las ubicaciones —
  // antes solo se veía el stock de la ubicación de origen ya elegida; esto
  // deja comparar antes de decidir de dónde sacar la mercadería.
  const productStockByLocation = form.product
    ? (stockByProduct[form.product.id] || [])
        .filter(s => (s.qty || 0) > 0)
        .map(s => ({ ...s, locationName: locations.find(l => l.id === s.locationId)?.name || "—" }))
        .sort((a, b) => b.qty - a.qty)
    : [];
  const productTotalStock = productStockByLocation.reduce((sum, s) => sum + (s.qty || 0), 0);

  function setF(key, val) { setForm(f => ({ ...f, [key]: val })); }

  const {restockBlock}=usePlan();
  async function handleSubmit() {
    if(saving) return;
    if(restockBlock && form.type!=="salida") return setError(restockBlock);
    setError("");
    if (!form.product) return setError("Selecciona un producto de almacén.");
    if (!validStock(form.qty, form.product.unitType)) return setError("Revisa la cantidad. Las prendas solo admiten unidades enteras.");
    if (!packCount || packCount <= 0) return setError(`Ingresa la cantidad de ${packName} a mover.`);
    if (!form.fromLocationId) return setError("Selecciona la ubicación de origen.");
    if (form.type === "traslado" && !form.toLocationId) return setError("Selecciona la ubicación de destino.");
    if (form.type === "traslado" && form.fromLocationId === form.toLocationId) return setError("Origen y destino deben ser distintos.");
    if (fromStock && packCount > fromStock.qty) return setError(`Solo hay ${fromStock.qty} ${packName} disponibles en esa ubicación.`);
    if (isEnvio && !form.storeProduct) return setError("Selecciona a qué producto de la tienda se envía.");

    if(isEnvio && !compatible(form.product,form.storeProduct)) return setError("Selecciona la misma variante en Inventario.");
    if(form.type==="salida"){
      if(!form.reason.trim()) return setError("Escribe el motivo de la baja.");
      if(!confirm(`¿Dar de baja ${packCount} de ${form.product.name}? Se descontará el stock y quedará registrado el motivo.`)) return;
    }
    setSaving(true);
    try {
      const fromLoc = locations.find(l => l.id === form.fromLocationId);
      const toLoc   = locations.find(l => l.id === form.toLocationId);

      if (isEnvio) {
        await submit(sendWarehouseToInventory,companyId, {
          warehouseProductId:   form.product.id,
          warehouseProductName: form.product.name,
          sku:                  form.product.sku || "",
          locationId:           form.fromLocationId,
          locationName:         fromLoc?.name || "",
          packCount, packName,
          unitQty,
          storeProductId:       form.storeProduct.id,
          storeProductName:     form.storeProduct.name,
          reason:               form.reason,
          userName,
        });
      } else {
        await submit(addWarehouseMovement,companyId, {
          type:             form.type,
          productId:        form.product.id,
          productName:      form.product.name,
          sku:              form.product.sku || "",
          qty:              packCount,
          fromLocationId:   form.fromLocationId,
          fromLocationName: fromLoc?.name || null,
          toLocationId:     form.type==="traslado" ? form.toLocationId : null,
          toLocationName:   toLoc?.name   || null,
          reason:           form.reason,
          userName,
          packName: form.product.packName, packQty: form.product.packQty,
        });
      }
      setSuccess(true);
      setTimeout(() => { setSuccess(false); setForm(EMPTY); }, 2500);
    } catch (e) {
      setError(logAndGetErrorMessage(e, "Error al registrar movimiento de almacén:", "Error al registrar el movimiento."));
    }
    setSaving(false);
  }

  const conflict=isEnvio && form.product && !existing && inventory.find(p=>
    normalize(p.name)===normalize(form.product.name) ||
    (form.product.barcode && p.barcode===form.product.barcode) ||
    (!form.product.styleId && !form.product.barcode && normalize(form.product.sku) && normalize(p.sku)===normalize(form.product.sku)));
  const canAdd=!conflict && canCreate && isEnvio && form.product && form.product.unitType!=="peso" && !restockBlock;
  const typeInfo = TYPE_CFG[form.type];

  return (
    <div className="max-w-5xl grid lg:grid-cols-5 gap-5 items-start">
      {creating && canAdd && createPortal(
        <NewGarmentModal source={form.product} companyId={companyId} userName={userName}
          products={inventory} warehouseProducts={warehouseProducts} locations={locations}
          canViewFinance={canViewFinance} canManageWarehouse={false}
          onClose={()=>setCreating(false)} onCreated={created}/>,document.body)}
      <div className="lg:col-span-3 bg-slate-800/60 border border-slate-700/50 rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Warehouse size={15} className="text-amber-400" /> Registrar Movimiento de Almacén
        </h3>

        {success && (
          <div className="flex items-center gap-2 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-sm text-emerald-400">
            <CheckCircle size={16} /> ¡Movimiento registrado!
          </div>
        )}
        {error && (
          <div className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-400">
            <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{error}
          </div>
        )}

        {!success && (<>
          {/* Tipo */}
          <div>
            <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block">Tipo de movimiento</label>
            <div className="grid grid-cols-3 gap-2">
              {SELECTABLE_MOVEMENT_TYPES.map(t => (
                <button key={t.id} onClick={() => { if(t.id!==form.type) selectProduct(form.product,t.id); }}
                  className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold rounded-xl border transition-all ${form.type === t.id ? `${t.bg} ${t.color}` : "border-slate-700 text-slate-500 hover:border-slate-600"}`}>
                  {t.icon}{t.label}
                </button>
              ))}
            </div>
            {form.type==="salida" && <p className="text-xs text-red-300 mt-2">Indica el motivo de la baja. Se descontarán unidades sin generar una venta.</p>}
            {isEnvio && (
              <p className="text-[11px] text-amber-400/80 mt-1.5">El stock pasará de Almacén a Inventario al confirmar el envío.</p>
            )}
          </div>

          {/* Producto — SIEMPRE del catálogo propio de almacén */}
          <div>
            <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block">Producto de almacén *</label>
            <div className="relative" ref={productAnchorRef}>
              <input value={form.productSearch}
                onChange={e => {const value=e.target.value;setForm(prev=>({...prev,productSearch:value,product:null,storeProduct:null,storeProductSearch:""}));}}
                placeholder="Buscar por nombre o SKU…"
                className="w-full px-3 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
              {form.product && (
                <div className="mt-2 p-2 bg-amber-500/10 border border-amber-500/30 rounded-lg flex items-center gap-2">
                  <Package size={13} className="text-amber-400 flex-shrink-0" />
                  <span className="text-sm text-amber-400 font-medium truncate">{form.product.name}</span>
                  <span className="text-xs font-mono text-slate-500 ml-1">{form.product.sku}</span>
                  <button onClick={() => { selectProduct(null); }} aria-label="Quitar producto seleccionado" className="ml-auto"><X size={13} className="text-slate-500" /></button>
                </div>
              )}
              {form.product?.description && (
                <p className="text-[11px] text-slate-500 mt-1">{form.product.description}</p>
              )}
              {filtered.length > 0 && !form.product && (
                <div
                  className={`absolute z-20 w-full bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-y-auto ${productDropdown.openUp ? "bottom-full mb-1" : "mt-1"}`}
                  style={{ maxHeight: productDropdown.maxHeight }}
                >
                  {filtered.slice(0, 6).map(p => {
                    const totalQty = (stockByProduct[p.id] || []).reduce((s, i) => s + (i.qty || 0), 0);
                    return (
                      <button key={p.id} onClick={() => {
                        selectProduct(p);
                      }}
                        className="w-full text-left px-3 py-2.5 hover:bg-slate-700 flex items-center justify-between gap-2 border-b border-slate-700/50 last:border-0">
                        <div className="min-w-0">
                          <p className="text-sm text-slate-200">{p.name}</p>
                          <p className="text-xs font-mono text-slate-500">{p.sku}</p>
                          {p.description && <p className="text-[11px] text-slate-500 truncate">{p.description}</p>}
                        </div>
                    <span className="text-xs font-mono text-amber-400 flex-shrink-0">Stock: {totalQty} {p.packName}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {form.productSearch && !form.product && filtered.length === 0 && (
                <p className="text-[11px] text-slate-500 mt-1.5">Sin resultados. Crea la variante primero en "Mis variantes".</p>
              )}
            </div>
          </div>

          {/* Ubicación origen — ambos tipos restantes salen de una ubicación */}
          <div>
            <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block">Ubicación origen *</label>
            <select value={form.fromLocationId} onChange={e => setF("fromLocationId", e.target.value)}
              className="w-full px-3 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors">
              <option value="">Seleccionar…</option>
              {locations.map(l => <option key={l.id} value={l.id}>{l.name}{l.code ? ` (${l.code})` : ""}</option>)}
            </select>
            {fromStock && <p className="text-xs text-slate-500 mt-1">Disponible: <span className="font-mono text-amber-400 font-bold">{fromStock.qty} {packName}</span></p>}
          </div>

          {/* Ubicación destino — solo Traslado */}
          {form.type === "traslado" && (
            <div>
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block">Ubicación destino *</label>
              <select value={form.toLocationId} onChange={e => setF("toLocationId", e.target.value)}
                className="w-full px-3 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors">
                <option value="">Seleccionar…</option>
                {locations.filter(l => l.id !== form.fromLocationId).map(l => <option key={l.id} value={l.id}>{l.name}{l.code ? ` (${l.code})` : ""}</option>)}
              </select>
            </div>
          )}

          {/* Producto de TIENDA destino — solo en "Enviar a Tienda" */}
          {isEnvio && (
            <div>
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block flex items-center gap-1.5">
                <Store size={11} className="text-amber-400" /> ¿A qué producto de la tienda se suma? *
              </label>
              <div className="relative" ref={storeAnchorRef}>
                <input value={form.storeProductSearch}
                  onChange={e => setF("storeProductSearch", e.target.value) || setF("storeProduct", null)}
                  placeholder="Buscar producto de tienda por nombre o SKU…"
                  className="w-full px-3 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                {form.storeProduct && (
                  <div className="mt-2 space-y-1">
                    <div className="p-2 bg-sky-500/10 border border-sky-500/30 rounded-lg flex items-center gap-2">
                      <Store size={13} className="text-sky-400 flex-shrink-0" />
                      <span className="text-sm text-sky-300 font-medium truncate">{form.storeProduct.name}</span>
                      <span className="text-xs font-mono text-slate-500 ml-1">{form.storeProduct.sku}</span>
                      <span className="text-xs font-mono text-slate-500 ml-auto">Stock tienda: {form.storeProduct.stock ?? 0}</span>
                      <button onClick={() => { setF("storeProduct", null); setF("storeProductSearch", ""); }} aria-label="Quitar producto seleccionado"><X size={13} className="text-slate-500" /></button>
                    </div>
                    {form.storeProduct.description && <p className="text-[11px] text-slate-500 mt-1">{form.storeProduct.description}</p>}
                    {form.storeProduct.name?.trim().toLowerCase() !== form.product?.name?.trim().toLowerCase() && (
                      <p className="text-[11px] text-amber-400 flex items-center gap-1"><AlertTriangle size={11}/> El nombre no coincide exactamente con "{form.product?.name}". Verifica que sea el producto correcto.</p>
                    )}
                    {form.product?.unitType === "peso" && form.storeProduct.unitType !== "peso" && (
                      <p className="text-[11px] text-red-400 flex items-center gap-1"><AlertTriangle size={11}/> "{form.product.name}" es por Peso (Kg) en Almacén, pero "{form.storeProduct.name}" en Tienda es por Unidad. Los Kg se sumarían como si fueran unidades — edítalo en Inventario para que también sea "Por Peso" antes de enviar.</p>
                    )}
                  </div>
                )}
                {storeFiltered.length > 0 && !form.storeProduct && (
                  <div
                    className="relative z-20 mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-y-auto"
                    style={{ maxHeight: storeDropdown.maxHeight }}
                  >
                    {storeFiltered.slice(0, 6).map(p => {
                      const isMatch = p.name?.trim().toLowerCase() === form.product?.name?.trim().toLowerCase();
                      return (
                        <button key={p.id} onClick={() => { setF("storeProduct", p); setF("storeProductSearch", p.name); }}
                          className={`w-full text-left px-3 py-2.5 hover:bg-slate-700 flex items-center justify-between gap-2 border-b border-slate-700/50 last:border-0 ${isMatch ? "bg-emerald-500/10" : ""}`}>
                          <div>
                            <p className="text-sm text-slate-200">{p.name} {isMatch && <span className="text-emerald-400 text-[10px]">✓ coincide</span>}</p>
                            <p className="text-xs font-mono text-slate-500">{p.sku}</p>
                          </div>
                          <span className="text-xs font-mono text-sky-400 flex-shrink-0">Stock: {p.stock ?? 0}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              {form.product && !form.storeProduct && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                  {existing ? <button type="button" className="text-amber-300 underline" onClick={()=>selectProduct(form.product)}>Usar {existing.name} de Inventario</button>
                  : conflict ? <span role="alert" className="text-amber-300">Revisa «{conflict.name}» en Inventario. Comprueba el SKU, el código de barras, la talla y el color antes de enviar.</span>
                  : canAdd ? <>
                    <span>¿Falta esta variante en Inventario?</span>
                    <button type="button" disabled={saving} onClick={()=>setCreating(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 font-bold text-slate-950 hover:bg-amber-400">
                      <Plus size={15}/>Nueva Prenda
                    </button>
                  </> : !storeFiltered.length && <span>{restockBlock || "Selecciona una prenda existente o solicita su registro en Inventario."}</span>}
                </div>
              )}
            </div>
          )}

          {/* Cantidad — normalmente en empaques (cajas), tanto para Traslado
              como para Enviar a Tienda (se convierte a unidades reales para
              la tienda, ver preview abajo). Productos por Peso (Kg a
              granel, ver 0021_unit_type_peso.sql): no hay "empaques", la
              cantidad ES directamente el peso — admite decimales. */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[10px] text-amber-400 font-semibold uppercase tracking-wider mb-1 block">
                {form.product?.unitType === "peso" ? "Cantidad (Kg) *" : `Cantidad de ${packName} ${form.product ? `(${packQty} und c/u)` : ""} *`}
              </label>
              {form.product?.unitType !== "peso" && form.product?.packsPerCase > 1 && (
                <p className="text-[10px] text-slate-500 mb-1">1 {packName} = {form.product.packsPerCase} packs × {form.product.unitsPerPack} und</p>
              )}
              <input type="number" min={form.product?.unitType === "peso" ? "0.001" : "1"} step={form.product?.unitType === "peso" ? "0.001" : "1"}
                value={form.qty} onChange={e => setF("qty", e.target.value)} placeholder={form.product?.unitType === "peso" ? "Ej: 12.500" : "Ej: 3"}
                className="w-full px-3 py-2.5 bg-slate-900 border border-amber-500/30 rounded-lg text-sm text-amber-300 font-mono placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors" />
            </div>
            <div>
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block">Motivo</label>
              <input value={form.reason} onChange={e => setF("reason", e.target.value)} placeholder={form.type==="salida" ? "Ej: Prenda dañada" : isEnvio ? "Ej: Reposición semanal de tienda" : "Ej: Reordenar almacén"}
                className="w-full px-3 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
            </div>
          </div>

          {/* Preview de conversión caja → unidades en "Enviar a Tienda" —
              si la caja tiene el desglose Packs/Unidades guardado, se
              muestra completo (ej. 2 Cajas = 20 packs × 6 und = 120 und).
              Por Peso: no hay conversión real (1 Kg de almacén = 1 Kg en la
              tienda), así que se muestra un texto simple en vez de la
              fórmula "× 1 und" que se leería rara para kilos. */}
          {isEnvio && packCount > 0 && (
            <div className="flex items-center gap-2 px-3 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-300">
              <span>📦</span>
              {form.product?.unitType === "peso" ? (
                <span>Se suman <strong className="text-amber-400">{unitQty}</strong> Kg al stock de la tienda.</span>
              ) : (
                <span>
                  <strong>{packCount}</strong> {packName}
                  {form.product?.packsPerCase > 1 && <> = <strong>{packCount * form.product.packsPerCase}</strong> packs × <strong>{form.product.unitsPerPack}</strong> und</>}
                  {" "}× <strong>{packQty}</strong> und = se suman <strong className="text-amber-400">{unitQty}</strong> unidades al stock de la tienda
                </span>
              )}
            </div>
          )}

          <button onClick={handleSubmit}
            disabled={saving || !form.product || (isEnvio && !form.storeProduct) || packCount <= 0}
            className={`w-full py-3 font-bold text-sm rounded-xl transition-all flex items-center justify-center gap-2 ${saving ? "bg-slate-700 text-slate-500" : `${typeInfo.bg} ${typeInfo.color} border hover:opacity-90`}`}>
            {saving ? <RefreshCw size={15} className="animate-spin" /> : typeInfo.icon}
            Registrar {typeInfo.label}
          </button>
        </>)}
      </div>

      {/* Panel de detalle del producto elegido — antes solo se veía el stock
          de la ubicación de origen ya seleccionada (fromStock); esto muestra
          el desglose completo por ubicación (para comparar antes de elegir
          de dónde sacar mercadería). */}
      <div className="lg:col-span-2 bg-slate-800/60 border border-slate-700/50 rounded-xl p-5 space-y-4 lg:sticky lg:top-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Package size={15} className="text-amber-400" /> Detalle del Producto
        </h3>

        {!form.product ? (
          <p className="text-xs text-slate-500">Selecciona un producto de almacén para ver su stock por ubicación.</p>
        ) : (
          <>
            <div>
              <p className="text-sm font-semibold text-slate-200">{form.product.name}</p>
              <p className="text-xs font-mono text-slate-500">{form.product.sku}</p>
              {form.product.description && <p className="text-xs text-slate-500 mt-1">{form.product.description}</p>}
            </div>

            <div className="flex items-center justify-between px-3 py-2 bg-slate-900/60 border border-slate-700/50 rounded-lg">
              <span className="text-xs text-slate-400">Stock total (todas las ubicaciones)</span>
              <span className="text-sm font-bold font-mono text-amber-400">{productTotalStock} {packName}</span>
            </div>

            <div>
              <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <MapPin size={11} /> Stock por ubicación
              </p>
              {productStockByLocation.length === 0 ? (
                <p className="text-xs text-slate-600">Sin stock en ninguna ubicación.</p>
              ) : (
                <div className="space-y-1">
                  {productStockByLocation.map(s => (
                    <div key={s.locationId}
                      className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs ${s.locationId === form.fromLocationId ? "bg-amber-500/10 border border-amber-500/30 text-amber-300" : "bg-slate-900/40 text-slate-400"}`}>
                      <span className="truncate">{s.locationName}</span>
                      <span className="font-mono flex-shrink-0">{s.qty} {packName}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

          </>
        )}
      </div>
    </div>
  );
}
