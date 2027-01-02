import PhotoPreview from "../shared/PhotoPreview";
import {catalogWarning} from "../../config/pricing";
import CatalogPhotoNotice from "../shared/CatalogPhotoNotice";
import {usePlan} from "../planContext";
// ─────────────────────────────────────────────────────────────────────────────
// src/components/inventory/NewGarmentModal.jsx
// Formulario "Nueva Prenda": identificación, precios, variantes (tallas × colores),
// fotos POR COLOR (cada color tiene las suyas), y a dónde va el stock (Piso de venta o Almacén).
// Crea UNA fila por variante (ver services/firestore/apparel.js → createGarment).
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useMemo, useRef } from "react";
import { Plus, X, Camera, Upload, Save, Loader2, AlertTriangle, Store, Warehouse } from "lucide-react";
import { createGarment } from "../../services/firestoreService";
import { useAuth } from "../../contexts/AuthContext";
import { formatMoney } from "../../utils/currency";
import { logAndGetErrorMessage } from "../../utils/errors";
import {
  SIZE_PRESETS, COLOR_SUGGESTIONS, CATEGORY_SUGGESTIONS, NO_SIZE, NO_COLOR, variantKey,
  normalizeSize, normalizeColor, addUnique,
  buildVariantMatrix, buildVariantSkus, nextStyleSku, newStyleId,
} from "../../utils/apparel";

const INPUT = "w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors";
const SECTION = "text-[10px] text-slate-500 uppercase tracking-wider mb-2";
const MAX_PHOTOS = 6;

export default function NewGarmentModal({
  companyId, userName, products, warehouseProducts, locations,
  canManageWarehouse, canViewFinance = false, canPurchase = false, onClose, onCreated,
  // Modo "Agregar variantes": { styleId, baseName, category, brand, description, price,
  // minStock, sku (base), photosByColor:{ Color: urls[] }, existingKeys:Set<variantKey> }. El nombre y
  // SKU base son los de la prenda; las tallas/colores que ya existen no se vuelven a crear, y un color
  // que ya tiene fotos las reutiliza (un color nuevo sube las suyas).
  base = null, source = null,
}) {
  const plan=usePlan();
  const { companyCurrency } = useAuth();
  const sym = companyCurrency.currencySymbol;

  const skuTaken=source?.sku?.trim() && products.some(p=>p.sku?.trim().toLowerCase()===source.sku.trim().toLowerCase());
  const initialSize=source?.size || NO_SIZE;
  const initialColor=source?.color || NO_COLOR;
  const reusedPhotos=source ? { [initialColor]:source.photos?.length ? source.photos : undefined } : base?.photosByColor;
  const [form, setForm] = useState(() => (source ? {
    name:source.baseName || source.name, category:source.category || "", brand:source.brand || "",
    description:source.description || "", sku:(!skuTaken && source.sku?.trim()) || nextStyleSku(products,warehouseProducts),
    price:source.unitPrice ? String(source.unitPrice) : "", cost:canViewFinance ? String(source.cost ?? "") : "",
    minStock:String(source.minStock ?? 2),
  } : base ? {
    name: base.baseName, category: base.category || "", brand: base.brand || "", description: base.description || "",
    sku: base.sku, price: base.price ? String(base.price) : "", cost: "", minStock: String(base.minStock ?? 2),
  } : {
    name: "", category: "", brand: "", description: "",
    sku: nextStyleSku(products, warehouseProducts),
    price: "", cost: "", minStock: "2",
  }));
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // Fotos POR COLOR: { Negro: [{ file, key }], Blanco: [...] }. Todas las tallas de un color
  // comparten sus fotos; cada color tiene las suyas.
  const [photosByColor, setPhotosByColor] = useState({});
  const [dragColor, setDragColor] = useState(null);
  const fileRef = useRef(null);
  const camRef = useRef(null);
  const [photosApproved, setPhotosApproved] = useState(false);
  const pickColorRef = useRef("");       // color al que se asignan las fotos elegidas con el selector/cámara
  const photoKey = useRef(0);
  const [sizes, setSizes] = useState(source ? [initialSize] : []);
  const [extraSizes, setExtraSizes] = useState([]);   // tallas propias agregadas
  const [sizeDraft, setSizeDraft] = useState("");
  const [colors, setColors] = useState(source ? [initialColor] : []);
  const hasNewPhotos = colors.some(c => photosByColor[c]?.length);
  const [colorOpen, setColorOpen] = useState(false);
  const [colorDraft, setColorDraft] = useState("");
  const [qtyByKey, setQtyByKey] = useState({});
  const [allQty, setAllQty] = useState("");

  const [destination, setDestination] = useState("piso"); // "piso" | "almacen"
  const [locationId, setLocationId] = useState("");
  const [registerAsPurchase, setRegisterAsPurchase] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // ── Fotos (por color) ──────────────────────────────────────────────────
  const addFiles = (color, fileList) => {
    const imgs = Array.from(fileList || []).filter(f => f.type.startsWith("image/"));
    if (!imgs.length || !color) return;
    setPhotosApproved(false);
    const selected = imgs.slice(0, MAX_PHOTOS - (photosByColor[color]?.length || 0))
      .map(file => ({ file, key: ++photoKey.current }));
    setPhotosByColor(prev => ({
      ...prev,
      [color]: [...(prev[color] || []), ...selected],
    }));
  };
  const removePhoto = (color, i) => setPhotosByColor(prev => {
    const list = prev[color] || [];
    return { ...prev, [color]: list.filter((_, idx) => idx !== i) };
  });
  const pickFor = (color, ref) => { pickColorRef.current = color; ref.current?.click(); };
  // Al quitar un color también se descartan sus fotos.
  const removeColor = (c) => {
    setPhotosByColor(prev => { const n = { ...prev }; delete n[c]; return n; });
    setColors(prev => prev.filter(x => x !== c));
  };

  // ── Tallas / colores ───────────────────────────────────────────────────
  const sizeOptions = [...SIZE_PRESETS, ...extraSizes.filter(s => !SIZE_PRESETS.includes(s))];
  const toggleSize = (s) => setSizes(prev => prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]);
  const addCustomSize = () => {
    const s = normalizeSize(sizeDraft);
    if (!s) return;
    setExtraSizes(prev => addUnique(prev, s));
    setSizes(prev => addUnique(prev, s));
    setSizeDraft("");
  };
  const addColor = (raw) => {
    const c = normalizeColor(raw);
    if (!c) return;
    setColors(prev => addUnique(prev, c));
    setColorDraft("");
  };

  // ── Variantes ──────────────────────────────────────────────────────────
  const fullMatrix = useMemo(
    () => (source ? [{key:variantKey(sizes[0],colors[0]),size:sizes[0],color:colors[0],barcode:source.barcode}] : sizes.length && colors.length ? buildVariantMatrix(sizes, colors) : []),
    [sizes, colors, source]
  );
  // En modo "agregar variantes" se omiten las combinaciones que la prenda ya tiene.
  const matrix = useMemo(
    () => (base?.existingKeys ? fullMatrix.filter(v => !base.existingKeys.has(v.key)) : fullMatrix),
    [fullMatrix, base]
  );
  const alreadyThere = fullMatrix.length - matrix.length;
  const skuByKey = useMemo(() => source ? {[matrix[0].key]:form.sku.trim()} : buildVariantSkus(form.sku, matrix), [form.sku, matrix, source]);
  const qtyOf = (key) => Math.max(0, Math.floor(Number(qtyByKey[key]) || 0));
  const totalQty = matrix.reduce((s, v) => s + qtyOf(v.key), 0);
  const canEnterCost = canViewFinance || (canPurchase && destination === "piso");
  const cost = canEnterCost ? Number(form.cost) : 0;
  const applyAll = () => {
    const n = Math.max(0, Math.floor(Number(allQty) || 0));
    setQtyByKey(Object.fromEntries(matrix.map(v => [v.key, String(n)])));
  };

  const hasLocations = locations.length > 0;
  const canRecordPurchase = canPurchase && destination === "piso" && cost > 0 && totalQty > 0;

  const handleSave = async () => {
    setError("");
    if (hasNewPhotos && !photosApproved) return setError("Confirma el uso público de las fotos.");
    const name = form.name.trim();
    if(saving) return;
    if(source?.barcode && products.some(p=>p.barcode===source.barcode || p.presentations?.some(x=>x.barcode===source.barcode)))
      return setError("Ya existe una prenda con este código de barras en Inventario.");
    const warning=catalogWarning(plan,products,warehouseProducts,matrix.map(v=>({sku:skuByKey[v.key],destination})));
    if(warning) return setError(warning);
    if (!name) return setError("Escribe el nombre de la prenda.");
    if (!form.sku.trim()) return setError("El SKU no puede estar vacío.");
    if (!fullMatrix.length) return setError("Elige al menos una talla y un color para armar las variantes.");
    if (!matrix.length) return setError("Todas esas combinaciones ya existen en la prenda. Elige otra talla o color.");
    if (destination === "piso" && !(Number(form.price) > 0)) return setError("Indica el precio de venta.");
    if (destination === "almacen") {
      if (!canManageWarehouse) return setError("No tienes permiso para gestionar Almacén.");
      if (!locationId) return setError("Elige la ubicación de almacén.");
    }
    // SKU único por catálogo: dos prendas con el mismo código se confunden al
    // vender, escanear o comprar. Se revisa contra el catálogo de destino.
    const taken = new Set((destination === "piso" ? products : warehouseProducts).map(p => (p.sku || "").trim().toLowerCase()));
    const clashes = matrix.map(v => skuByKey[v.key]).filter(sku => taken.has(sku.toLowerCase()));
    if (clashes.length) return setError(`Estos SKU ya existen: ${clashes.slice(0, 3).join(", ")}${clashes.length > 3 ? "…" : ""}. Cambia el SKU base.`);
    if (!Number.isFinite(cost) || cost < 0) return setError("El costo debe ser un número positivo o cero.");
    if (!canViewFinance && cost > 0 && !canRecordPurchase) return setError("Indica la cantidad de prendas compradas o deja vacío el costo.");
    if (Number(form.price) < 0) return setError("El precio no puede ser negativo.");

    setSaving(true);
    try {
      const loc = locations.find(l => l.id === locationId);
      const result = await createGarment(companyId, {
        styleId: source?.styleId || base?.styleId || newStyleId(),
        baseName: name, description: form.description.trim(),
        category: form.category.trim(), brand: form.brand.trim(),
        price: form.price, cost, minStock: form.minStock,
        variants: matrix.map(v => ({ ...v, sku: skuByKey[v.key], qty: qtyOf(v.key) })),
        destination, locationId, locationName: loc?.name || "",
        registerAsPurchase: canRecordPurchase && (!canViewFinance || registerAsPurchase),
        photosApproved,
        photoFilesByColor: Object.fromEntries(colors.map(c => [c, (photosByColor[c] || []).map(p => p.file)])),
        existingPhotosByColor: reusedPhotos,
        userName,
      });
      onCreated?.({ name, destination, ...result });
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al crear la prenda:", "No se pudo guardar la prenda."));
      setSaving(false);
    }
  };

  const byColor = colors.map(c => ({ color: c, rows: matrix.filter(v => v.color === c) }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={saving ? undefined : onClose} />
      <div className="relative z-10 w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden" role="dialog" aria-label="Nueva Prenda">
        <div className="flex items-center justify-between p-5 border-b border-slate-700">
          <h3 className="font-bold text-white flex items-center gap-2"><Plus size={16} className="text-amber-400" />{base ? "Agregar tallas o colores" : "Nueva Prenda"}</h3>
          <button onClick={onClose} disabled={saving} aria-label="Cerrar" className="p-2 hover:bg-slate-800 rounded-lg text-slate-400 disabled:opacity-40"><X size={18} /></button>
        </div>

        <div className="p-5 overflow-y-auto max-h-[70vh] space-y-5">
          {/* Identificación */}
          <div>
            <p className={SECTION}>Identificación</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="text-xs text-slate-400 mb-1 block">Nombre de la prenda *</label>
                <input type="text" value={form.name} onChange={e => set("name", e.target.value)} placeholder="Ej: Polo Oversize Algodón" disabled={!!base || !!source} className={`${INPUT} disabled:opacity-60`} />
              </div>
              <div>
                <label className="text-xs text-slate-400 mb-1 block">Categoría</label>
                <input type="text" list="garment-categories" value={form.category} onChange={e => set("category", e.target.value)} placeholder="Ej: Camisas, o la tuya…" className={INPUT} />
                <datalist id="garment-categories">{CATEGORY_SUGGESTIONS.map(c => <option key={c} value={c} />)}</datalist>
                <p className="text-[10px] text-slate-500 mt-1">Elige una o escribe la tuya propia</p>
              </div>
              <div>
                <label className="text-xs text-slate-400 mb-1 block">Marca</label>
                <input type="text" value={form.brand} onChange={e => set("brand", e.target.value)} placeholder="Ej: Basics Co." className={INPUT} />
              </div>
              <div className="col-span-2">
                <label className="text-xs text-slate-400 mb-1 block">SKU</label>
                <p className="text-[10px] text-slate-500 mb-1">{skuTaken ? "El SKU de almacén pertenece a otro producto en tienda. Se propone uno libre." : source ? "SKU de la variante en tienda." : "Automático — el de cada talla/color se arma a partir de este"}</p>
                <input type="text" value={form.sku} onChange={e => set("sku", e.target.value)} disabled={!!base || !!source?.sku?.trim()} className={`${INPUT} font-mono sm:max-w-[200px] disabled:opacity-60`} />
              </div>
              <div className="col-span-2">
                <label className="text-xs text-slate-400 mb-1 block">Descripción</label>
                <textarea value={form.description} onChange={e => set("description", e.target.value)} rows={2} placeholder="Tela, corte, cuidados…" className={`${INPUT} resize-none`} />
              </div>
            </div>
          </div>

          {/* Precios */}
          <div className="bg-slate-800/50 border border-slate-700/60 rounded-xl p-4">
            <p className={SECTION}>Precios</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-emerald-400 font-semibold mb-1 block">Precio de venta ({sym}){destination === "piso" ? " *" : ""}</label>
                <input type="number" min="0" step="0.01" value={form.price} onChange={e => set("price", e.target.value)} placeholder="0.00" className={INPUT} />
              </div>
              {canEnterCost && <div>
                <label className="text-xs text-sky-400 font-semibold mb-1 block">Costo ({sym})</label>
                <input type="number" min="0" step="0.01" value={form.cost} onChange={e => set("cost", e.target.value)} placeholder="0.00" className={INPUT} />
                {!canViewFinance && <p className="mt-1 text-xs text-slate-400">Si ingresas un costo, el stock inicial se registrará como compra.</p>}
              </div>}
            </div>
            {canViewFinance && Number(form.price) > 0 && cost > 0 && (
              <p className="text-[11px] text-slate-400 mt-2">
                Ganancia por prenda: <span className="font-mono text-emerald-400">{formatMoney(Number(form.price) - cost, sym)}</span>
                {" "}({Math.round(((Number(form.price) - cost) / Number(form.price)) * 100)}% del precio)
              </p>
            )}
          </div>

          {/* Variantes */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] text-slate-500 uppercase tracking-wider">Variantes</p>
              <label className="text-[11px] text-slate-400 flex items-center gap-2">Stock mínimo (alerta)
                <input type="number" min="0" step="1" value={form.minStock} onChange={e => set("minStock", e.target.value)}
                  className="w-14 px-2 py-1 bg-slate-800 border border-slate-700 rounded-lg text-sm text-center text-slate-200 focus:outline-none focus:border-amber-500" />
              </label>
            </div>

            {source ? <div className="mb-3 flex flex-wrap gap-2 text-sm">
              <span className="rounded-lg bg-amber-500/10 px-3 py-2 text-amber-300">Talla · {sizes[0]}</span>
              <span className="rounded-lg bg-amber-500/10 px-3 py-2 text-amber-300">Color · {colors[0]}</span>
            </div> : <>
            <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5">Tallas disponibles</p>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {sizeOptions.map(s => (
                <button key={s} type="button" onClick={() => toggleSize(s)} aria-pressed={sizes.includes(s)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${sizes.includes(s) ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"}`}>
                  {s}
                </button>
              ))}
              <input value={sizeDraft} onChange={e => setSizeDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addCustomSize(); } }}
                placeholder="Otra talla…" aria-label="Otra talla"
                className="w-24 px-2.5 py-1.5 bg-transparent border border-dashed border-slate-600 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500" />
              <button type="button" onClick={addCustomSize} aria-label="Agregar talla" className="px-2 py-1.5 border border-dashed border-slate-600 rounded-lg text-slate-400 hover:text-amber-400"><Plus size={13} /></button>
            </div>

            <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5">Colores disponibles</p>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {colors.map(c => (
                <span key={c} className="flex items-center gap-1 pl-3 pr-1.5 py-1.5 rounded-lg text-xs font-bold bg-amber-500 text-slate-900">
                  {c}
                  <button type="button" onClick={() => removeColor(c)} aria-label={`Quitar color ${c}`}><X size={12} /></button>
                </span>
              ))}
              {colorOpen ? (
                <>
                  <input autoFocus list="garment-colors" value={colorDraft} onChange={e => setColorDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addColor(colorDraft); } if (e.key === "Escape") setColorOpen(false); }}
                    placeholder="Ej: Negro" aria-label="Nuevo color"
                    className="w-28 px-2.5 py-1.5 bg-transparent border border-dashed border-amber-500 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none" />
                  <datalist id="garment-colors">{COLOR_SUGGESTIONS.filter(c => !colors.includes(c)).map(c => <option key={c} value={c} />)}</datalist>
                  <button type="button" onClick={() => addColor(colorDraft)} aria-label="Agregar color" className="px-2 py-1.5 border border-dashed border-slate-600 rounded-lg text-slate-400 hover:text-amber-400"><Plus size={13} /></button>
                </>
              ) : (
                <button type="button" onClick={() => setColorOpen(true)}
                  className="flex items-center gap-1 px-3 py-1.5 border border-dashed border-slate-600 rounded-lg text-xs text-slate-400 hover:text-amber-400 hover:border-amber-500/60">
                  <Plus size={12} />Color
                </button>
              )}
            </div>
            </>}

            {colors.length > 0 && (
              <div className="mb-3">
                <p className={SECTION}>Fotos por color <span className="normal-case tracking-normal text-slate-600">(opcional · cada color con su foto · la primera es la portada)</span></p>
                <CatalogPhotoNotice pending={hasNewPhotos} checked={photosApproved} onChange={setPhotosApproved} />
                <div className="space-y-2">
                  {colors.map(c => {
                    const list = photosByColor[c] || [];
                    const reused = reusedPhotos?.[c];
                    return (
                      <div key={c}
                        onDragOver={e => { if (!reused) { e.preventDefault(); setDragColor(c); } }}
                        onDragLeave={() => setDragColor(null)}
                        onDrop={e => { if (reused) return; e.preventDefault(); setDragColor(null); addFiles(c, e.dataTransfer.files); }}
                        className={`rounded-xl border-2 border-dashed p-3 transition-colors ${dragColor === c ? "border-amber-500 bg-amber-500/5" : "border-slate-700"}`}>
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-500 text-slate-900">{c}</span>
                          <div className="flex flex-wrap gap-2 flex-1 min-w-0">
                            {(reused || []).map((url, i) => (
                              <div key={url} className="relative w-12 h-16 rounded-lg overflow-hidden border border-slate-700">
                                <img loading="lazy" decoding="async" src={url} alt={`${c} — foto ${i + 1}`} className="w-full h-full object-cover object-top" />
                              </div>
                            ))}
                            {list.map((p, i) => (
                              <div key={p.key} className="relative w-12 h-16 rounded-lg overflow-hidden border border-slate-700">
                                <PhotoPreview file={p.file} alt={`${c} — foto ${i + 1}`} />
                                {i === 0 && <span className="absolute bottom-0 inset-x-0 text-[8px] text-center bg-amber-500 text-slate-900 font-bold">Portada</span>}
                                <button type="button" onClick={() => removePhoto(c, i)} aria-label={`Quitar foto ${i + 1} de ${c}`}
                                  className="absolute top-0 right-0 bg-black/70 text-white p-0.5 rounded-bl"><X size={10} /></button>
                              </div>
                            ))}
                            {!reused && list.length === 0 && <span className="self-center text-[11px] text-slate-500">Sin foto todavía</span>}
                            {reused && <span className="self-center text-[11px] text-slate-500">Las tallas nuevas usan las fotos que ya tiene este color.</span>}
                          </div>
                          {!reused && (
                            <div className="flex gap-1.5">
                              <button type="button" onClick={() => pickFor(c, fileRef)} disabled={list.length >= MAX_PHOTOS} aria-label={`Subir foto de ${c}`}
                                className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 border border-slate-700 hover:border-slate-600 rounded-lg text-xs font-semibold text-slate-300 disabled:opacity-40">
                                <Upload size={12} />Subir
                              </button>
                              <button type="button" onClick={() => pickFor(c, camRef)} disabled={list.length >= MAX_PHOTOS} aria-label={`Tomar foto de ${c}`}
                                className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 border border-slate-700 hover:border-slate-600 rounded-lg text-xs font-semibold text-slate-300 disabled:opacity-40">
                                <Camera size={12} />Cámara
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={e => { addFiles(pickColorRef.current, e.target.files); e.target.value = ""; }} />
                <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => { addFiles(pickColorRef.current, e.target.files); e.target.value = ""; }} />
              </div>
            )}

            {alreadyThere > 0 && (
              <p className="text-[11px] text-slate-500 mb-2">{alreadyThere} combinación{alreadyThere === 1 ? "" : "es"} ya existe{alreadyThere === 1 ? "" : "n"} en la prenda y se omite{alreadyThere === 1 ? "" : "n"}.</p>
            )}
            {!source && <>
            {matrix.length === 0 ? (
              <div className="p-3 bg-slate-800/50 border border-slate-700/60 rounded-lg text-center text-xs text-slate-500">
                Elige al menos una talla y un color para armar las variantes.
                <span className="block text-[10px] mt-0.5">¿Sin talla o color? Agrega «Única» / «Único».</span>
              </div>
            ) : (
              <div className="bg-slate-800/40 border border-slate-700/60 rounded-xl p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-slate-300 font-semibold">{matrix.length} variante{matrix.length === 1 ? "" : "s"} · stock inicial</p>
                  <div className="flex items-center gap-1.5">
                    <input type="number" min="0" step="1" value={allQty} onChange={e => setAllQty(e.target.value)} placeholder="Todas" aria-label="Cantidad para todas las variantes"
                      className="w-16 px-2 py-1 bg-slate-800 border border-slate-700 rounded-lg text-xs text-center text-slate-200 focus:outline-none focus:border-amber-500" />
                    <button type="button" onClick={applyAll} className="px-2 py-1 text-[11px] font-semibold bg-slate-700 hover:bg-slate-600 rounded-lg text-slate-200">Aplicar</button>
                  </div>
                </div>
                {byColor.map(({ color, rows }) => (
                  <div key={color}>
                    <p className="text-[11px] font-semibold text-amber-400 mb-1">{color}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {rows.map(v => (
                        <div key={v.key} className="flex items-center gap-2 bg-slate-900/60 border border-slate-700/50 rounded-lg px-2.5 py-1.5">
                          <span className="text-xs font-bold text-slate-200 w-10 shrink-0">{v.size}</span>
                          <span className="text-[10px] font-mono text-slate-500 truncate flex-1" title={skuByKey[v.key]}>{skuByKey[v.key]}</span>
                          <input type="number" min="0" step="1" value={qtyByKey[v.key] ?? ""} placeholder="0"
                            onChange={e => setQtyByKey(q => ({ ...q, [v.key]: e.target.value }))} aria-label={`Stock ${v.size} ${color}`}
                            className="w-16 px-2 py-1 bg-slate-800 border border-slate-700 rounded text-xs text-center text-slate-200 focus:outline-none focus:border-amber-500" />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="text-[11px] text-slate-400">
                  Total: <span className="font-mono text-slate-200">{totalQty}</span> prenda{totalQty === 1 ? "" : "s"}
                  {canViewFinance && cost > 0 && totalQty > 0 && <> · costo <span className="font-mono text-slate-200">{formatMoney(totalQty * cost, sym)}</span></>}
                </p>
              </div>
            )}
            </>}
          </div>

          {source ? <p className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-sm text-sky-200">
            Se creará en Inventario con stock cero. Confirma «Enviar a Tienda» para trasladar las unidades.
          </p> : <>
          {/* ¿Dónde va este stock? */}
          <div>
            <p className={SECTION}>¿Dónde va este stock?</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { setDestination("piso"); setError(""); }}
                className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold border transition-colors ${destination === "piso" ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"}`}>
                <Store size={14} />Piso de venta
              </button>
              <button type="button" disabled={!canManageWarehouse} onClick={() => { setDestination("almacen"); setError(""); }}
                title={!canManageWarehouse ? "No tienes permiso para gestionar Almacén" : undefined}
                className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${destination === "almacen" ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"}`}>
                <Warehouse size={14} />Almacén
              </button>
            </div>
            {destination === "almacen" && (
              hasLocations ? (
                <select value={locationId} onChange={e => setLocationId(e.target.value)} className={`${INPUT} mt-2`} aria-label="Ubicación de almacén">
                  <option value="">Elegir ubicación…</option>
                  {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              ) : (
                <p className="text-[11px] text-amber-400/90 mt-2">Todavía no tienes ubicaciones de almacén — créalas primero en el módulo Almacén si quieres usar esta opción.</p>
              )
            )}
            <p className="text-[11px] text-slate-500 mt-2">
              {destination === "piso"
                ? "El stock que cargaste arriba queda disponible para vender de inmediato."
                : "El stock queda guardado en esa ubicación; pásalo al piso de venta cuando lo necesites."}
            </p>
            {canViewFinance && canRecordPurchase && (
              <label className="flex items-start gap-2 mt-3 text-[11px] text-slate-400 cursor-pointer">
                <input type="checkbox" checked={registerAsPurchase} onChange={e => setRegisterAsPurchase(e.target.checked)} className="mt-0.5 accent-amber-500" />
                <span>Registrar este stock inicial como compra (cuenta como egreso de {formatMoney(totalQty * cost, sym)}). Desmárcalo si es mercadería que ya tenías antes de usar el sistema.</span>
              </label>
            )}
          </div>
          </>}

          {error && (
            <div className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-400" role="alert">
              <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{error}
            </div>
          )}
        </div>

        <div className="flex gap-3 p-5 border-t border-slate-700">
          <button onClick={onClose} disabled={saving} className="flex-1 py-2.5 border border-slate-600 text-slate-300 hover:bg-slate-800 rounded-xl text-sm font-semibold disabled:opacity-40">Cancelar</button>
          <button onClick={handleSave} disabled={saving || (hasNewPhotos && !photosApproved)}
            className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 rounded-xl text-sm font-bold flex items-center justify-center gap-2">
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}Guardar Prenda
          </button>
        </div>
      </div>
    </div>
  );
}
