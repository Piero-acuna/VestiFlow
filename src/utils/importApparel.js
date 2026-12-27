// ─────────────────────────────────────────────────────────────────────────────
// src/utils/importApparel.js
// Importación de prendas desde Excel (tienda de ropa). UNA FILA = UNA VARIANTE
// (talla + color). Las filas con el mismo Nombre (y destino) forman una sola
// prenda: comparten styleId y SKU base. Si la prenda ya existe en el catálogo,
// las filas nuevas se agregan como variantes nuevas de esa prenda.
//
// Puro (sin React ni red): parseApparelImportRows() valida TODAS las filas y
// devuelve [{ ok, label, values, error }] para ImportExcelModal.
// ─────────────────────────────────────────────────────────────────────────────
import {
  normalizeSize, normalizeColor, NO_SIZE, NO_COLOR,
  buildVariantSkus, nextStyleSku, newStyleId, variantKey, variantName,
} from "./apparel";

export const APPAREL_IMPORT_HEADERS = [
  "SKU", "Código de barras", "Fotos (URL)", "Nombre", "Categoría", "Marca", "Descripción", "SKU base",
  "Talla", "Color", "Precio de Venta", "Costo", "Stock Inicial", "Stock Mínimo",
  "Destino (Piso/Almacén)", "Ubicación (solo Almacén)", "Registrar como compra (Sí/No)",
];

export const APPAREL_IMPORT_EXAMPLE = [
  { "SKU": "", "Código de barras": "", "Fotos (URL)": "", "Nombre": "Polo Oversize Algodón", "Categoría": "Polos", "Marca": "Basics Co.", "Descripción": "Algodón pima 180g", "SKU base": "",
    "Talla": "M", "Color": "Negro", "Precio de Venta": 59.9, "Costo": 28, "Stock Inicial": 6, "Stock Mínimo": 2,
    "Destino (Piso/Almacén)": "Piso", "Ubicación (solo Almacén)": "", "Registrar como compra (Sí/No)": "No" },
  { "SKU": "", "Código de barras": "", "Fotos (URL)": "", "Nombre": "Polo Oversize Algodón", "Categoría": "Polos", "Marca": "Basics Co.", "Descripción": "", "SKU base": "",
    "Talla": "L", "Color": "Negro", "Precio de Venta": 59.9, "Costo": 28, "Stock Inicial": 4, "Stock Mínimo": 2,
    "Destino (Piso/Almacén)": "Piso", "Ubicación (solo Almacén)": "", "Registrar como compra (Sí/No)": "No" },
  { "SKU": "", "Código de barras": "", "Fotos (URL)": "", "Nombre": "Jean Slim", "Categoría": "Jeans", "Marca": "", "Descripción": "", "SKU base": "",
    "Talla": "32", "Color": "Azul", "Precio de Venta": 99, "Costo": 45, "Stock Inicial": 12, "Stock Mínimo": 3,
    "Destino (Piso/Almacén)": "Almacén", "Ubicación (solo Almacén)": "Estante A", "Registrar como compra (Sí/No)": "No" },
];

const squeeze = (s) => String(s ?? "").trim().replace(/\s+/g, " ");
const fold = (s) => squeeze(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const isBlank = (v) => v === undefined || v === null || squeeze(v) === "";

/** Número desde celda de Excel ("12", 12, "12,5"). null si vacío, NaN si no es número. */
function num(v) {
  if (isBlank(v)) return null;
  if (typeof v === "number") return v;
  return Number(squeeze(v).replace(",", "."));
}

/** "Sí"/"si"/"1"/"true" → true. */
const yes = (v) => ["si", "s", "1", "true", "yes", "y"].includes(fold(v));

const baseOfSku = (sku) => String(sku || "").split("-")[0];

/**
 * @param {Array<Object>} rawRows   Filas leídas del Excel (clave = encabezado).
 * @param {{ products:Array, warehouseProducts:Array, locations:Array, canViewFinance?:boolean, canPurchase?:boolean }} ctx
 */
export function parseApparelImportRows(rawRows, ctx) {
  const { products = [], warehouseProducts = [], locations = [] } = ctx;
  const catalogs = { piso: products, almacen: warehouseProducts };
  const index = rows => ({
    skus: new Set(rows.map(p => fold(p.sku)).filter(Boolean)),
    codes: new Set(rows.flatMap(p => [p.barcode,...(p.presentations || []).map(x => x.barcode)]).map(fold).filter(Boolean)),
  });
  const identity = { piso: index(products), almacen: index(warehouseProducts) };

  // Índice del catálogo: por (destino, nombre base) → { styleId, baseSku, variants:Set }
  const existing = { piso: new Map(), almacen: new Map() };
  for (const dest of ["piso", "almacen"]) {
    for (const p of catalogs[dest]) {

      const k = fold(p.baseName || p.name);
      if (!existing[dest].has(k)) existing[dest].set(k, { styleId: p.styleId, baseSku: baseOfSku(p.sku), variants: new Set() });
      existing[dest].get(k).variants.add(variantKey(normalizeSize(p.size || NO_SIZE), normalizeColor(p.color || NO_COLOR)));
    }
  }

  const groups = new Map(); // `${dest}|${nombre}` → { styleId, baseSku, ... }
  let skuCounter = parseInt(nextStyleSku(products, warehouseProducts), 10);
  const out = [];

  rawRows.forEach((input, i) => {
    const raw = normalizeColumns(input);
    const label = `Fila ${i + 2}: ${squeeze(raw["Nombre"]) || "(sin nombre)"}${raw["Talla"] || raw["Color"] ? ` · ${squeeze(raw["Talla"])} ${squeeze(raw["Color"])}`.trimEnd() : ""}`;
    const fail = (error) => out.push({ ok: false, label, error });

    const name = squeeze(raw["Nombre"]);
    if (!name) return fail('Falta el "Nombre".');

    // Destino
    const destRaw = fold(raw["Destino (Piso/Almacén)"]);
    let destination = ctx.destination || "piso";
    if (destRaw) {
      if (["piso", "piso de venta", "tienda"].includes(destRaw)) destination = "piso";
      else if (["almacen", "bodega"].includes(destRaw)) destination = "almacen";
      else return fail('"Destino" debe ser "Piso" o "Almacén".');
    }
    if (ctx.destination && destination !== ctx.destination) return fail("El destino de la fila no coincide con este módulo.");
    if (destination === "piso" && !isBlank(raw["Ubicación (solo Almacén)"])) return fail("Esta fila tiene ubicación. Usa Importar en Almacén.");
    let locationId = null; let locationName = "";
    if (destination === "almacen" && (!isBlank(raw["Ubicación (solo Almacén)"]) || num(raw["Stock Inicial"]) > 0)) {
      const matching = locations.filter(l => fold(l.name) === fold(raw["Ubicación (solo Almacén)"]));
      if (matching.length > 1) return fail("Hay varias ubicaciones con el mismo nombre. Diferéncialas antes de importar.");
      const loc = matching[0];
      if (isBlank(raw["Ubicación (solo Almacén)"])) return fail('Para el Almacén indica la "Ubicación".');
      if (!loc) return fail(`La ubicación "${squeeze(raw["Ubicación (solo Almacén)"])}" no existe en Almacén (créala primero).`);
      locationId = loc.id; locationName = loc.name;
    }

    // Números
    const price = num(raw["Precio de Venta"]);
    const cost = num(raw["Costo"]);
    const stock = num(raw["Stock Inicial"]);
    const minStock = num(raw["Stock Mínimo"]);
    if ([price,cost].some(x => x !== null && (!Number.isFinite(x) || x > 999999999 || Math.abs(x*100-Math.round(x*100))>0.00002))) return fail("Revisa precio y costo. Se aceptan hasta dos decimales.");
    if ([stock,minStock].some(x => x > 2147483647)) return fail("El stock excede el máximo.");
    if (Number.isNaN(price) || (price !== null && price < 0)) return fail('"Precio de Venta" no es válido.');
    if (destination === "piso" && !(price > 0)) return fail('Indica el "Precio de Venta" (mayor que 0).');
    if (Number.isNaN(cost) || (cost !== null && cost < 0)) return fail('"Costo" no es válido.');
    if (Number.isNaN(stock) || (stock !== null && (stock < 0 || !Number.isInteger(stock)))) return fail('"Stock Inicial" debe ser un entero mayor o igual a 0.');
    if (Number.isNaN(minStock) || (minStock !== null && (minStock < 0 || !Number.isInteger(minStock)))) return fail('"Stock Mínimo" debe ser un entero mayor o igual a 0.');

    const size = isBlank(raw["Talla"]) ? NO_SIZE : normalizeSize(raw["Talla"]);
    const color = isBlank(raw["Color"]) ? NO_COLOR : normalizeColor(raw["Color"]);
    const vkey = variantKey(size, color);

    const sku = squeeze(raw.SKU);
    const barcode = String(raw["Código de barras"] ?? "").trim();
    if (barcode && !/^[ -~]{1,80}$/.test(barcode)) return fail("Código de barras inválido.");
    const photos = String(raw["Fotos (URL)"] || "").split(/[|\n]/).map(x=>x.trim()).filter(Boolean);
    if (photos.length > 6 || photos.some(url => {
      try {
        const u = new URL(url);
        if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return true;
        if (u.hostname.endsWith(".supabase.co")) return !u.pathname.startsWith("/storage/v1/object/public/");
        return false;
      } catch { return true; }
    })) return fail("Usa hasta seis enlaces HTTPS públicos sin credenciales ni parámetros, separados por |.");
    const purchase = raw["Registrar como compra (Sí/No)"];
    if (!isBlank(purchase) && !yes(purchase) && !["no","n","false","0"].includes(fold(purchase))) return fail("Registrar como compra admite Sí o No.");
    if (yes(purchase) && destination === "almacen") return fail("Las entradas al almacén se registran como stock inicial. Usa No.");
    if (yes(purchase) && !ctx.canPurchase) return fail("No tienes permiso para registrar compras.");
    if (yes(purchase) && stock > 0 && !cost) return fail("Indica el costo de compra.");
    if (!ctx.canViewFinance && cost > 0 && !(yes(purchase) && stock > 0)) {
      return fail("Sin permiso financiero solo se admite el costo de una compra nueva con stock.");
    }
    // Prenda (grupo)
    const gkey = `${destination}|${fold(name)}`;
    let g = groups.get(gkey);
    if (!g) {
      const ex = existing[destination].get(fold(name));
      const givenBase = squeeze(raw["SKU base"]);
      g = {
        styleId: ex?.styleId || newStyleId(),
        baseSku: ex?.baseSku || givenBase || String(skuCounter++).padStart(3, "0"),
        existingVariants: ex?.variants || new Set(),
        seen: new Map(), rows: [],
      };
      groups.set(gkey, g);
    }
    if (squeeze(raw["SKU base"]) && fold(g.baseSku) !== fold(raw["SKU base"])) return fail("El SKU base no coincide con el de esta prenda.");
    if (g.existingVariants.has(vkey)) return fail(`Ya existe "${name}" en ${size} / ${color}.`);
    const previous = g.seen.get(vkey);
    const signature = JSON.stringify([sku,barcode,price,cost,minStock,photos,raw["Marca"],raw["Categoría"],raw["Descripción"]]);
    if (previous) {
      if (destination !== "almacen" || !locationId || previous.values.locations.some(l=>!l.locationId || l.locationId===locationId))
        return fail(`"${name}" ${size} / ${color} está repetida en el archivo.`);
      if (signature !== previous.signature) return fail("La misma variante tiene datos diferentes entre ubicaciones.");
      previous.values.locations.push({locationId,locationName,qty:stock ?? 0});
      previous.values.stock += stock ?? 0;
      previous.label += " + fila " + (i+2) + " · " + locationName;
      return;
    }
    const {skus,codes} = identity[destination];
    if (sku && skus.has(fold(sku))) return fail("SKU repetido en este catálogo o archivo.");
    if (barcode && codes.has(fold(barcode))) return fail("Código de barras repetido en este catálogo o archivo.");
    if (sku) skus.add(fold(sku));
    if (barcode) codes.add(fold(barcode));

    const entry = {
      ok: true, label,
      values: {
        styleId: g.styleId, baseName: name, baseSku: g.baseSku, size, color, vkey,
        name: variantName(name, size, color),
        category: squeeze(raw["Categoría"]), brand: squeeze(raw["Marca"]), description: squeeze(raw["Descripción"]),
        price: price ?? 0, cost: cost ?? 0, stock: stock ?? 0, minStock: minStock ?? 2,
        destination, locationId, locationName,
        registerAsPurchase: yes(raw["Registrar como compra (Sí/No)"]) && (cost ?? 0) > 0 && (stock ?? 0) > 0,
        sku, barcode, photos, locations: [{locationId,locationName,qty:stock ?? 0}],
      },
    };
    g.seen.set(vkey,{values:entry.values,signature});
    g.rows.push(entry);
    out.push(entry);
  });

  // SKU de cada variante (necesita ver todas las de la prenda para no chocar).
  for (const g of groups.values()) {
    const skus = buildVariantSkus(g.baseSku, g.rows.map(r => ({ key: r.values.vkey, size: r.values.size, color: r.values.color })));
    for (const r of g.rows) {
      if (r.values.sku) continue;
      const usedSkus = identity[r.values.destination].skus;
      let sku = skus[r.values.vkey]; let n = 2;
      while (usedSkus.has(fold(sku))) sku = `${skus[r.values.vkey]}-${n++}`;
      usedSkus.add(fold(sku));
      r.values.sku = sku;
    }
  }
  return out;
}

const columns = new Map(APPAREL_IMPORT_HEADERS.map(h => [fold(h),h]));
function normalizeColumns(input) {
  const row = Object.create(null);
  for (const [key,value] of Object.entries(input)) {
    const name = fold(key).replace(/ \(s\/\)$/,"");
    const aliases = { stock:"Stock Inicial", destino:"Destino (Piso/Almacén)", ubicacion:"Ubicación (solo Almacén)", barcode:"Código de barras", "sku variante":"SKU" };
    row[columns.get(name) || aliases[name] || key] = value;
  }
  return row;
}

export function apparelTemplate(destination, locations = [], {canViewFinance = false, canPurchase = false} = {}) {
  const wh = destination === "almacen";
  const headers = APPAREL_IMPORT_HEADERS.filter(h => {
    if (h.startsWith("Registrar")) return !wh && canPurchase;
    if (h.startsWith("Ubicación")) return wh;
    if (h === "Costo") return canViewFinance || (!wh && canPurchase);
    return true;
  });
  const examples = APPAREL_IMPORT_EXAMPLE.slice(0,2).map((item,i) => {
    const row = {...item, SKU: i ? "POL-L-NEG" : "POL-M-NEG", "SKU base":"POL",
      "Código de barras": i ? "00012346" : "00012345",
      "Destino (Piso/Almacén)": wh ? "Almacén" : "Piso",
      "Ubicación (solo Almacén)":locations[0]?.name || "Estante A"};
    if (!canViewFinance) row.Costo = "";
    return Object.fromEntries(headers.map(h=>[h,row[h]]));
  });
  return {headers, examples};
}

export function catalogRows(items,{destination,canViewFinance,held={},stockByProduct={},locations=[]}) {
  const wh = destination === "almacen";
  const names = new Map(locations.map(l=>[l.id,l.name]));
  return items.flatMap(p=>{
    const stock = stockByProduct[p.id] || [];
    const positions = wh && stock.length ? stock : [{qty:wh ? 0 : p.stock}];
    return positions.map(s=>({
      "Nombre":p.baseName || p.name, "Categoría":p.category || "", "Marca":p.brand || "",
      "Descripción":p.description || "", "SKU base":baseOfSku(p.sku), "SKU":String(p.sku || ""),
      "Código de barras":String(p.barcode || ""), "Talla":p.size || "", "Color":p.color || "",
      "Precio de Venta":Number(wh?p.unitPrice:p.price)||0,
      ...(canViewFinance ? {"Costo":Number(p.cost)||0} : {}),
      "Stock":Number(s.qty)||0, "Stock Mínimo":p.minStock ?? 0,
      "Destino (Piso/Almacén)":wh?"Almacén":"Piso",
      ...(wh ? {"Ubicación (solo Almacén)":names.get(s.locationId)||s.locationName||""} :
        {"Registrar como compra (Sí/No)":"No","Reservado":held[p.id]||0,"Disponible":Math.max(0,(s.qty||0)-(held[p.id]||0))}),
      "Fotos (URL)":(p.photos || []).join(" | "),
    }));
  });
}
