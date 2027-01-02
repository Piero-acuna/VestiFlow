import {newRequestId} from "../../utils/requestId";
// ─────────────────────────────────────────────────────────────────────────────
// src/services/firestore/apparel.js — tienda de ropa
//
// Todo lo que es específico de prendas con variantes (talla/color) y del
// "lote surtido". Las RPC viven en
// supabase/migrations/0035_apparel_variants_and_assorted_lots.sql.
// ─────────────────────────────────────────────────────────────────────────────
import { supabase, assertNoError } from "./shared";
import { getLocalDateTimeParams } from "../../utils/localDateTime";
import { generateBarcode } from "../../lib/barcode";
import { makePresentationId } from "../../utils/packaging";
import { variantName } from "../../utils/apparel";
import { compressImage } from "../../utils/imageUpload";
import { logError } from "../../utils/logger";
import { addWarehouseMovement, updateWarehouseProduct } from "./warehouse";
import { adjustProductStock, updateProduct } from "./products";

const PHOTOS_BUCKET = "product-photos";
const MAX_PHOTOS = 6;

// ── Fotos ────────────────────────────────────────────────────────────────────
// El mapa existe solo durante una operación, sin compartir datos entre tiendas.
async function photoKey(blob){
  if(!globalThis.crypto?.subtle || !blob.arrayBuffer) return blob;
  const hash=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
}

export async function uploadGarmentPhotos(companyId, styleId, files, photosApproved = false) {
  return uploadBatch(companyId,styleId,files,photosApproved,new Map());
}

async function uploadBatch(companyId,styleId,files,photosApproved,uploaded){
  if(files?.length && photosApproved!==true) throw new Error("Confirma el uso público de las fotos.");
  const urls=[], paths=[];
  let failed=0;
  const input=(files||[]).slice(0,MAX_PHOTOS);
  async function send(blob){
    const ext=blob.type==="image/webp"?"webp":"jpg";
    const path=companyId+"/"+styleId+"/"+newRequestId()+"."+ext;
    const bucket=supabase.storage.from(PHOTOS_BUCKET);
    const {error}=await bucket.upload(path,blob,{contentType:blob.type,cacheControl:"86400",upsert:false});
    if(error) throw error;
    paths.push(path);
    return bucket.getPublicUrl(path).data.publicUrl;
  }
  async function one(file){
    const {blob}=await compressImage(file);
    const key=await photoKey(blob);
    if(!uploaded.has(key)){
      const pending=send(blob);
      uploaded.set(key,pending);
      pending.catch(()=>uploaded.delete(key));
    }
    return uploaded.get(key);
  }
  // Dos transferencias como máximo. El orden de selección determina la portada.
  const parallel=globalThis.navigator?.connection?.saveData?1:2;
  for(let i=0;i<input.length;i+=parallel){
    const result=await Promise.allSettled(input.slice(i,i+parallel).map(one));
    for(const item of result){
      if(item.status==="fulfilled"){
        if(!urls.includes(item.value))urls.push(item.value);
      }else{
        failed++;
        logError("[apparel] uploadGarmentPhotos:",item.reason);
      }
    }
  }
  return {urls,paths,failed};
}

async function removePhotos(paths) {
  if (!paths?.length) return;
  try { await supabase.storage.from(PHOTOS_BUCKET).remove(paths); }
  catch (err) { logError("[apparel] removePhotos:", err); }
}

// ── Alta de una prenda con todas sus variantes ───────────────────────────────
/**
 * Crea la prenda (una fila por variante) en Piso de venta (`products`) o en
 * Almacén (`warehouse_products`) y carga el stock inicial.
 *
 *  · El INSERT de variantes es una sola sentencia: o se crean todas o ninguna.
 *  · Las fotos son POR COLOR: todas las tallas de un color comparten sus fotos, pero
 *    cada color tiene las suyas (`photoFilesByColor` → { Negro: File[], Blanco: File[] }).
 *    Al agregar variantes a una prenda existente, un color que ya tiene fotos las
 *    reutiliza (`existingPhotosByColor`) y un color nuevo sube las suyas.
 *  · Las fotos se suben ANTES (si fallan alguna, la prenda se crea igual).
 *  · El stock inicial va por RPC auditadas (nunca por UPDATE directo): si
 *    alguna falla, la prenda ya existe y se informa cuáles variantes
 *    quedaron sin stock en `stockErrors`, para no perder lo ya creado.
 *
 * @returns {{ created:number, photosFailed:number, stockErrors:string[] }}
 */
export async function createGarment(companyId, g) {
  const {
    styleId, baseName, description, category, brand,
    price, cost, minStock, variants, destination, locationId, locationName,
    registerAsPurchase, photoFiles, photoFilesByColor, existingPhotosByColor, userName,
  } = g;

  // Fotos por color. `photoFiles` (lista única, sin colores) solo se usa si no llega
  // `photoFilesByColor` y se aplica a todos los colores (compatibilidad con la importación).
  const uploaded = new Map();
  const photos = { byColor: {}, paths: [], failed: 0 };
  for (const color of [...new Set(variants.map(v => v.color))]) {
    const reuse = existingPhotosByColor?.[color];
    if (reuse?.length) { photos.byColor[color] = reuse; continue; }          // ya tenía fotos: no se suben de nuevo
    const files = photoFilesByColor ? (photoFilesByColor[color] || []) : (photoFiles || []);
    if (!files.length) continue;
    const up = await uploadBatch(companyId, styleId, files, g.photosApproved,uploaded);
    photos.byColor[color] = up.urls; photos.paths.push(...up.paths); photos.failed += up.failed;
  }
  const common = {
    company_id: companyId, style_id: styleId, base_name: baseName,
    description: description || "", category: category || null, brand: brand || null,
  };

  let rows;
  if (destination === "piso") {
    const payload = variants.map(v => {
      const barcode = v.barcode || generateBarcode();
      return {
        ...common, photos: photos.byColor[v.color] || [],
        name: variantName(baseName, v.size, v.color), sku: v.sku, size: v.size, color: v.color,
        price: Number(price) || 0, cost: registerAsPurchase ? 0 : Number(cost) || 0, stock: 0, min_stock: Number(minStock) || 0,
        status: "Agotado", barcode, unit_type: "unidad",
        // La venta lee `presentations`: cada variante se vende como "Unidad ×1".
        presentations: [{ id: makePresentationId(), name: "Unidad", multiplier: 1, price: Number(price) || 0, barcode }],
      };
    });
    const { data, error } = await supabase.from("products").insert(payload).select("id,name,sku");
    if (error) { await removePhotos(photos.paths); assertNoError(error, "createGarment(products)"); }
    rows = data;
  } else {
    const payload = variants.map(v => ({
      ...common, photos: photos.byColor[v.color] || [],
      name: variantName(baseName, v.size, v.color), sku: v.sku, size: v.size, color: v.color,
      barcode: v.barcode || generateBarcode(), min_stock: Number(minStock) || 0,
      pack_name: "Prenda", pack_qty: 1, packs_per_case: 1, units_per_pack: 1,
      unit_price: Number(price) || null, cost: Number(cost) || null, unit_type: "unidad",
    }));
    const { data, error } = await supabase.from("warehouse_products").insert(payload).select("id,name,sku");
    if (error) { await removePhotos(photos.paths); assertNoError(error, "createGarment(warehouse_products)"); }
    rows = data;
  }

  // Stock inicial por variante (en el mismo orden en que se insertó).
  const bySku = new Map(rows.map(r => [r.sku, r]));
  const stockErrors = [];
  for (const v of variants) {
    const qty = Number(v.qty) || 0;
    if (qty <= 0) continue;
    const row = bySku.get(v.sku);
    if (!row) { stockErrors.push(v.sku); continue; }
    try {
      if (destination === "piso") {
        if (registerAsPurchase && Number(cost) > 0) {
          await recordGarmentPurchase(companyId, {
            supplierId: null, supplierName: "", destination: "piso", productId: row.id,
            qty, unitCost: Number(cost), paymentMethod: "Efectivo",
            note: "Stock inicial al crear la prenda", userName,
          });
        } else {
          await adjustProductStock(companyId, row.id, { type: "add", qty, user: userName });
        }
      } else {
        for (const pos of v.locations || [{locationId,locationName,qty}]) {
          if (!pos.qty) continue;
          try {
            await addWarehouseMovement(companyId, {
              type:"entrada", productId:row.id, productName:row.name, sku:row.sku, qty:pos.qty,
              toLocationId:pos.locationId, toLocationName:pos.locationName,
              reason:"Stock inicial", userName, packName:"Prenda", packQty:1,
            });
          } catch (err) {
            logError("[apparel] stock por ubicación",err);
            stockErrors.push(row.name + " · " + pos.locationName);
          }
        }
      }
    } catch (err) {
      logError("[apparel] stock inicial:", err);
      stockErrors.push(row.name);
    }
  }
  return { created: rows.length, createdRows: rows, photosFailed: photos.failed, stockErrors };
}

// ── Compras ──────────────────────────────────────────────────────────────────
/** Compra de una variante conocida → Piso de venta o Almacén. Costo promedio ponderado. */
export async function recordGarmentPurchase(companyId, {
  supplierId, supplierName, destination, productId, locationId,
  qty, unitCost, paymentMethod, note, userName, requestId,
  extraCost = 0, extraType = null, // viáticos / envío (opcional, se suma al total)
}) {
  const { clientDate, clientTime } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("record_garment_purchase", {
    p_company: companyId,
    p_supplier_id: supplierId || null,
    p_supplier_name: supplierName || "",
    p_destination: destination,
    p_product_id: productId,
    p_location_id: locationId || null,
    p_qty: qty,
    p_unit_cost: unitCost,
    p_payment_method: paymentMethod || "Efectivo",
    p_note: note || "",
    p_user_name: userName,
    p_client_date: clientDate,
    p_client_time: clientTime,
    p_request_id: requestId || null,
    p_extra_cost: extraCost > 0 ? extraCost : 0,
    p_extra_type: extraCost > 0 ? extraType : null,
  });
  assertNoError(error, "recordGarmentPurchase");
  return data; // { transaction_id, total, new_cost, name, extra_cost }
}

/** Compra a granel sin clasificar (lote surtido): registra el egreso, no el stock. */
export async function recordAssortedPurchase(companyId, {
  supplierId, supplierName, description, qty, unitCost, paymentMethod, note, userName, requestId,
  extraCost = 0, extraType = null,
}) {
  const { clientDate, clientTime } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("record_assorted_purchase", {
    p_company: companyId,
    p_supplier_id: supplierId || null,
    p_supplier_name: supplierName || "",
    p_description: description,
    p_qty: qty,
    p_unit_cost: unitCost,
    p_payment_method: paymentMethod || "Efectivo",
    p_note: note || "",
    p_user_name: userName,
    p_client_date: clientDate,
    p_client_time: clientTime,
    p_request_id: requestId || null,
    p_extra_cost: extraCost > 0 ? extraCost : 0,
    p_extra_type: extraCost > 0 ? extraType : null,
  });
  assertNoError(error, "recordAssortedPurchase");
  return data; // { lot_id, transaction_id, total, extra_cost }
}

/**
 * Pasa unidades de un lote a variantes existentes.
 * items: [{ destination: 'piso'|'almacen', productId, locationId?, qty }]
 */
export async function classifyAssortedLot(companyId, lotId, items, userName, requestId, expected) {
  const { clientDate, clientTime } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("vf_classify_lot", {
    p_request_id:requestId, p_expected:expected,
    p_company: companyId,
    p_lot_id: lotId,
    p_items: items.map(i => ({
      destination: i.destination, productId: i.productId,
      locationId: i.locationId || null, qty: Number(i.qty),
    })),
    p_user_name: userName,
    p_client_date: clientDate,
    p_client_time: clientTime,
  });
  assertNoError(error, "classifyAssortedLot");
  return data; // { classified, remaining }
}

// ── Prenda que existe en un catálogo pero no en el otro ─────────────────────
/**
 * Si una variante está solo en Piso de venta (o solo en Almacén) y se la
 * quiere comprar/clasificar hacia el otro, se crea la contraparte con stock 0
 * (mismo styleId/talla/color/SKU/fotos) y se devuelve su fila { id, ... }.
 * `entry` es una entrada de buildVariantIndex().
 * @returns {{ row: {id:string}, needsPrice: boolean }}
 */
export async function ensureVariantInCatalog(companyId, entry, destination) {
  const src = entry.floor || entry.wh;
  if (!src) throw new Error("La prenda no existe.");
  const common = {
    company_id: companyId, style_id: src.styleId || null, base_name: src.baseName || null,
    size: src.size || null, color: src.color || null,
    name: src.name, sku: src.sku || "", description: src.description || "",
    category: src.category || null, brand: src.brand || null, photos: src.photos || [],
  };
  if (destination === "piso") {
    const price = Number(entry.floor?.price ?? entry.wh?.unitPrice) || 0;
    const barcode = src.barcode || generateBarcode();
    const { data, error } = await supabase.from("products").insert({
      ...common, price, cost: 0, stock: 0, min_stock: src.minStock ?? 2, status: "Agotado", barcode, unit_type: "unidad",
      presentations: [{ id: makePresentationId(), name: "Unidad", multiplier: 1, price, barcode }],
    }).select("id").single();
    assertNoError(error, "ensureVariantInCatalog(products)");
    return { row: data, needsPrice: price <= 0 };
  }
  const { data, error } = await supabase.from("warehouse_products").insert({
    ...common, barcode: src.barcode || generateBarcode(), min_stock: src.minStock ?? 2, pack_name: "Prenda", pack_qty: 1, packs_per_case: 1, units_per_pack: 1,
    unit_price: Number(entry.floor?.price) || null, cost: Number(entry.floor?.cost) || null, unit_type: "unidad",
  }).select("id").single();
  assertNoError(error, "ensureVariantInCatalog(warehouse_products)");
  return { row: data, needsPrice: false };
}

/** Anula un lote sin clasificar (borra su egreso). Requiere eliminar_registros. */
export async function cancelAssortedLot(companyId, lotId, reason, userName) {
  const { error } = await supabase.rpc("cancel_assorted_lot", {
    p_company: companyId, p_lot_id: lotId, p_reason: reason || "", p_user_name: userName,
  });
  assertNoError(error, "cancelAssortedLot");
}

// ── Edición de una prenda ya creada ──────────────────────────────────────────
/**
 * Guarda nombre/talla/color de UNA variante y propaga a sus hermanas (mismo
 * styleId) lo que es de la prenda entera: nombre base, categoría, marca y
 * descripción. El nombre completo de cada variante se recalcula.
 *
 * @param catalog   "piso" | "almacen"
 * @param row       la variante editada (estado ANTES de editar)
 * @param siblings  las demás variantes de la misma prenda en ese catálogo
 * @param next      { baseName, size, color, category, brand, description }
 * @returns {{ failed: string[] }} nombres de hermanas que no se pudieron actualizar
 */
export async function saveVariantIdentity(companyId, catalog, row, siblings, next) {
  const update = catalog === "piso" ? updateProduct : updateWarehouseProduct;
  const baseName = String(next.baseName || "").trim();
  if (!baseName) throw new Error("La prenda necesita un nombre.");
  const size = String(next.size || "").trim();
  const color = String(next.color || "").trim();
  const clash = siblings.find(s => s.id !== row.id
    && String(s.size || "").toLowerCase() === size.toLowerCase()
    && String(s.color || "").toLowerCase() === color.toLowerCase());
  if (row.styleId && clash) throw new Error(`Ya existe esta prenda en ${size || "—"} / ${color || "—"}.`);

  const shared = {
    category: next.category || null, brand: next.brand || null, description: next.description || "",
  };
  await update(companyId, row.id, {
    ...shared, baseName, size: size || null, color: color || null,
    name: row.styleId ? variantName(baseName, size, color) : baseName,
  });

  const sharedChanged = baseName !== (row.baseName || row.name)
    || shared.category !== (row.category || null) || shared.brand !== (row.brand || null)
    || shared.description !== (row.description || "");
  const failed = [];
  if (row.styleId && sharedChanged) {
    for (const sib of siblings.filter(x => x.id !== row.id)) {
      try {
        await update(companyId, sib.id, { ...shared, baseName, name: variantName(baseName, sib.size, sib.color) });
      } catch (err) {
        logError("[apparel] propagar a variante:", err);
        failed.push(sib.name);
      }
    }
  }
  return { failed };
}

/** Reemplaza las fotos de TODAS las variantes de una prenda en ese catálogo. */
export async function setStylePhotos(companyId, catalog, rows, urls) {
  const update = catalog === "piso" ? updateProduct : updateWarehouseProduct;
  for (const r of rows) await update(companyId, r.id, { photos: urls });
}
