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
  "Nombre", "Categoría", "Marca", "Descripción", "SKU base",
  "Talla", "Color", "Precio de Venta", "Costo", "Stock Inicial", "Stock Mínimo",
  "Destino (Piso/Almacén)", "Ubicación (solo Almacén)", "Registrar como compra (Sí/No)",
];

export const APPAREL_IMPORT_EXAMPLE = [
  { "Nombre": "Polo Oversize Algodón", "Categoría": "Polos", "Marca": "Basics Co.", "Descripción": "Algodón pima 180g", "SKU base": "",
    "Talla": "M", "Color": "Negro", "Precio de Venta": 59.9, "Costo": 28, "Stock Inicial": 6, "Stock Mínimo": 2,
    "Destino (Piso/Almacén)": "Piso", "Ubicación (solo Almacén)": "", "Registrar como compra (Sí/No)": "No" },
  { "Nombre": "Polo Oversize Algodón", "Categoría": "Polos", "Marca": "Basics Co.", "Descripción": "", "SKU base": "",
    "Talla": "L", "Color": "Negro", "Precio de Venta": 59.9, "Costo": 28, "Stock Inicial": 4, "Stock Mínimo": 2,
    "Destino (Piso/Almacén)": "Piso", "Ubicación (solo Almacén)": "", "Registrar como compra (Sí/No)": "No" },
  { "Nombre": "Jean Slim", "Categoría": "Jeans", "Marca": "", "Descripción": "", "SKU base": "",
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
 * @param {{ products:Array, warehouseProducts:Array, locations:Array }} ctx
 */
export function parseApparelImportRows(rawRows, ctx) {
  const { products = [], warehouseProducts = [], locations = [] } = ctx;
  const catalogs = { piso: products, almacen: warehouseProducts };
  const usedSkus = new Set([...products, ...warehouseProducts].map(p => p.sku).filter(Boolean));

  // Índice del catálogo: por (destino, nombre base) → { styleId, baseSku, variants:Set }
  const existing = { piso: new Map(), almacen: new Map() };
  for (const dest of ["piso", "almacen"]) {
    for (const p of catalogs[dest]) {
      if (!p.styleId) continue;
      const k = fold(p.baseName || p.name);
      if (!existing[dest].has(k)) existing[dest].set(k, { styleId: p.styleId, baseSku: baseOfSku(p.sku), variants: new Set() });
      existing[dest].get(k).variants.add(variantKey(p.size || "", p.color || ""));
    }
  }

  const groups = new Map(); // `${dest}|${nombre}` → { styleId, baseSku, ... }
  let skuCounter = parseInt(nextStyleSku(products, warehouseProducts), 10);
  const out = [];

  rawRows.forEach((raw, i) => {
    const label = `Fila ${i + 2}: ${squeeze(raw["Nombre"]) || "(sin nombre)"}${raw["Talla"] || raw["Color"] ? ` · ${squeeze(raw["Talla"])} ${squeeze(raw["Color"])}`.trimEnd() : ""}`;
    const fail = (error) => out.push({ ok: false, label, error });

    const name = squeeze(raw["Nombre"]);
    if (!name) return fail('Falta el "Nombre".');

    // Destino
    const destRaw = fold(raw["Destino (Piso/Almacén)"]);
    let destination = "piso";
    if (destRaw) {
      if (["piso", "piso de venta", "tienda"].includes(destRaw)) destination = "piso";
      else if (["almacen", "bodega"].includes(destRaw)) destination = "almacen";
      else return fail('"Destino" debe ser "Piso" o "Almacén".');
    }
    let locationId = null; let locationName = "";
    if (destination === "almacen") {
      const loc = locations.find(l => fold(l.name) === fold(raw["Ubicación (solo Almacén)"]));
      if (isBlank(raw["Ubicación (solo Almacén)"])) return fail('Para el Almacén indica la "Ubicación".');
      if (!loc) return fail(`La ubicación "${squeeze(raw["Ubicación (solo Almacén)"])}" no existe en Almacén (créala primero).`);
      locationId = loc.id; locationName = loc.name;
    }

    // Números
    const price = num(raw["Precio de Venta"]);
    const cost = num(raw["Costo"]);
    const stock = num(raw["Stock Inicial"]);
    const minStock = num(raw["Stock Mínimo"]);
    if (Number.isNaN(price) || (price !== null && price < 0)) return fail('"Precio de Venta" no es válido.');
    if (destination === "piso" && !(price > 0)) return fail('Indica el "Precio de Venta" (mayor que 0).');
    if (Number.isNaN(cost) || (cost !== null && cost < 0)) return fail('"Costo" no es válido.');
    if (Number.isNaN(stock) || (stock !== null && (stock < 0 || !Number.isInteger(stock)))) return fail('"Stock Inicial" debe ser un entero mayor o igual a 0.');
    if (Number.isNaN(minStock) || (minStock !== null && (minStock < 0 || !Number.isInteger(minStock)))) return fail('"Stock Mínimo" debe ser un entero mayor o igual a 0.');

    const size = isBlank(raw["Talla"]) ? NO_SIZE : normalizeSize(raw["Talla"]);
    const color = isBlank(raw["Color"]) ? NO_COLOR : normalizeColor(raw["Color"]);
    const vkey = variantKey(size, color);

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
        seen: new Set(), rows: [],
      };
      groups.set(gkey, g);
    }
    if (g.existingVariants.has(vkey)) return fail(`Ya existe "${name}" en ${size} / ${color}.`);
    if (g.seen.has(vkey)) return fail(`"${name}" ${size} / ${color} está repetida en el archivo.`);
    g.seen.add(vkey);

    const entry = {
      ok: true, label,
      values: {
        styleId: g.styleId, baseName: name, baseSku: g.baseSku, size, color, vkey,
        name: variantName(name, size, color),
        category: squeeze(raw["Categoría"]), brand: squeeze(raw["Marca"]), description: squeeze(raw["Descripción"]),
        price: price ?? 0, cost: cost ?? 0, stock: stock ?? 0, minStock: minStock ?? 2,
        destination, locationId, locationName,
        registerAsPurchase: yes(raw["Registrar como compra (Sí/No)"]) && (cost ?? 0) > 0 && (stock ?? 0) > 0,
        sku: "",
      },
    };
    g.rows.push(entry);
    out.push(entry);
  });

  // SKU de cada variante (necesita ver todas las de la prenda para no chocar).
  for (const g of groups.values()) {
    const skus = buildVariantSkus(g.baseSku, g.rows.map(r => ({ key: r.values.vkey, size: r.values.size, color: r.values.color })));
    for (const r of g.rows) {
      let sku = skus[r.values.vkey]; let n = 2;
      while (usedSkus.has(sku)) sku = `${skus[r.values.vkey]}-${n++}`;
      usedSkus.add(sku);
      r.values.sku = sku;
    }
  }
  return out;
}
