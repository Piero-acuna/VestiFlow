import {compatible} from "./variantMatch";
// ─────────────────────────────────────────────────────────────────────────────
// src/utils/apparel.js
// Helpers puros (sin React ni red) para tienda de ropa: tallas/colores, SKU
// de cada variante, matriz de variantes y búsqueda. Una "prenda" con varias
// tallas y colores se guarda como N filas de `products` que comparten
// `styleId` (ver supabase/migrations/0035_apparel_variants_and_assorted_lots.sql).
// ─────────────────────────────────────────────────────────────────────────────

export const SIZE_PRESETS = ["XS", "S", "M", "L", "XL", "XXL"];
export const COLOR_SUGGESTIONS = [
  "Negro", "Blanco", "Gris", "Azul", "Azul marino", "Rojo", "Verde",
  "Beige", "Marrón", "Rosado", "Celeste", "Amarillo", "Plomo", "Vino",
];
export const CATEGORY_SUGGESTIONS = [
  "Camisas", "Polos", "Pantalones", "Jeans", "Shorts", "Vestidos", "Faldas",
  "Casacas", "Polares", "Ropa interior", "Ropa deportiva", "Accesorios",
];
export const PAYMENT_METHODS = ["Efectivo", "Transferencia", "Yape"];
export const NO_SIZE = "Única";   // para prendas sin talla (gorros, cinturones...)
export const NO_COLOR = "Único";  // para prendas de un solo color

/** Quita espacios de más. */
const squeeze = (s) => String(s ?? "").trim().replace(/\s+/g, " ");

/** "  xl " → "XL". Las tallas se guardan siempre en mayúsculas. */
export function normalizeSize(s) {
  return squeeze(s).toUpperCase();
}

/** "azul  MARINO" → "Azul marino". */
export function normalizeColor(s) {
  const t = squeeze(s).toLowerCase();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
}

/** Agrega `value` a `list` si no está (sin distinguir mayúsculas). No muta. */
export function addUnique(list, value) {
  if (!value) return list;
  return list.some(v => v.toLowerCase() === value.toLowerCase()) ? list : [...list, value];
}

/** Ordena tallas: primero las estándar (XS→XXL), luego numéricas, luego el resto. */
export function sortSizes(sizes) {
  const rank = (s) => {
    const i = SIZE_PRESETS.indexOf(s);
    if (i >= 0) return [0, i];
    const n = Number(s);
    if (Number.isFinite(n)) return [1, n];
    return [2, 0];
  };
  return [...sizes].sort((a, b) => {
    const [ga, va] = rank(a); const [gb, vb] = rank(b);
    return ga !== gb ? ga - gb : va !== vb ? va - vb : a.localeCompare(b, "es");
  });
}

const stripAccents = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** "Azul marino" → "AZULMARINO" (solo A-Z0-9). */
function skuClean(s) {
  return stripAccents(s).toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * SKU de cada variante: `${baseSku}-${TALLA}-${COLOR3}`, ej. "002-M-NEG".
 * Si dos colores darían el mismo código ("Azul marino" y "Azul claro" → "AZU"),
 * se alarga el código del color hasta que cada variante quede única; como
 * último recurso se agrega un sufijo numérico. Devuelve { [key]: sku }.
 */
export function buildVariantSkus(baseSku, variants) {
  const base = squeeze(baseSku);
  const out = {};
  const used = new Set();
  const colorLen = {};
  const colors = [...new Set(variants.map(v => v.color))];
  // Longitud mínima de código por color: 3, o más si choca con otro color.
  for (const c of colors) colorLen[c] = 3;
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < colors.length; i++) {
      for (let j = i + 1; j < colors.length; j++) {
        const a = skuClean(colors[i]); const b = skuClean(colors[j]);
        const ca = a.slice(0, colorLen[colors[i]]); const cb = b.slice(0, colorLen[colors[j]]);
        if (ca === cb && a !== b) {
          if (colorLen[colors[i]] < a.length) { colorLen[colors[i]]++; changed = true; }
          if (colorLen[colors[j]] < b.length) { colorLen[colors[j]]++; changed = true; }
        }
      }
    }
  }
  for (const v of variants) {
    const size = skuClean(v.size) || "UNI";
    const col = skuClean(v.color).slice(0, colorLen[v.color]) || "UNI";
    let sku = `${base}-${size}-${col}`;
    let n = 2;
    while (used.has(sku)) { sku = `${base}-${size}-${col}${n++}`; }
    used.add(sku);
    out[v.key] = sku;
  }
  return out;
}

/** Clave estable de una combinación talla+color. */
export const variantKey = (size, color) => `${size}||${color}`;

/**
 * Matriz de variantes a partir de las tallas y colores elegidos. Si no se
 * eligió ninguna talla (o color) se usa "Única" ("Único"): prendas sin talla.
 * Orden: por color (en el orden elegido) y dentro de cada color por talla.
 */
export function buildVariantMatrix(sizes, colors) {
  const sz = sortSizes(sizes.length ? sizes : [NO_SIZE]);
  const cl = colors.length ? colors : [NO_COLOR];
  const rows = [];
  for (const color of cl) for (const size of sz) rows.push({ key: variantKey(size, color), size, color });
  return rows;
}

/** Nombre completo de la variante, lo que ven comprobantes e historial. */
export function variantName(baseName, size, color) {
  const parts = [squeeze(baseName)];
  if (size && size !== NO_SIZE) parts.push(size);
  if (color && color !== NO_COLOR) parts.push(color);
  return parts.join(" · ");
}

/** "M / Negro" (o "" si no es una prenda con variantes). */
export function variantLabel(p) {
  const bits = [p?.size, p?.color].filter(x => x && x !== NO_SIZE && x !== NO_COLOR);
  return bits.join(" / ");
}

/**
 * Búsqueda por nombre, SKU, talla, color, marca o categoría. Todas las
 * palabras de la consulta deben aparecer (en cualquier campo): "polo m negro"
 * encuentra "Polo Oversize · M · Negro" (y "polo l" NO encuentra la talla M).
 */
const searchIndex = new WeakMap();
export function matchesGarmentSearch(p, query) {
  const q = stripAccents(squeeze(query).toLowerCase());
  if (!q) return true;
  let hay = searchIndex.get(p);
  if (!hay) {
    hay = stripAccents(
    [p.name, p.baseName, p.sku, p.barcode, p.size, p.color, p.brand, p.category].filter(Boolean).join(" ").toLowerCase()
  );
    searchIndex.set(p,hay);
  }
  // Un carácter suelto ("l", "m") es casi siempre una TALLA: debe coincidir con una
  // palabra completa; si no, "polo l" encontraría cualquier prenda con una "l"
  // en el nombre ("po-l-o"). Desde 2 caracteres se busca como subcadena.
  const words = q.split(" ").some(t=>t.length===1) && hay.split(/[^a-z0-9ñ]+/);
  return q.split(" ").every(tok => (tok.length === 1 ? words.includes(tok) : hay.includes(tok)));
}

/**
 * Siguiente SKU base ("001", "002"...). Mira el número inicial del SKU de
 * AMBOS catálogos (piso y almacén): una misma prenda lleva el mismo número en
 * los dos, y los SKU de variante ("002-M-NEG") cuentan por su "002".
 */
export function nextStyleSku(...catalogs) {
  let max = 0;
  for (const list of catalogs) {
    for (const p of list || []) {
      const m = /^(\d+)(?:-|$)/.exec(p.sku || "");
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
  }
  return String(max + 1).padStart(3, "0");
}

/** UUID v4 (el navegador lo trae; fallback para entornos de prueba). */
export function newStyleId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Agrupa filas de products/warehouse_products por prenda (styleId). */
export function groupByStyle(items) {
  const map = new Map();
  for (const p of items || []) {
    const key = p.styleId || p.id; // productos viejos sin variantes → grupo de 1
    if (!map.has(key)) map.set(key, { key, styleId: p.styleId || null, baseName: p.baseName || p.name, items: [] });
    map.get(key).items.push(p);
  }
  return [...map.values()];
}

/**
 * Índice de variantes de AMBOS catálogos, para buscar una prenda una sola vez
 * y comprarla/clasificarla hacia Piso de venta o Almacén.
 *  · Se empareja por (styleId, talla, color); las filas viejas sin styleId no
 *    se emparejan entre catálogos (quedan como entradas sueltas).
 *  · floorStock = products.stock; whStock = suma de warehouse_stock.
 * Devuelve [{ key, name, baseName, sku, size, color, photos, floor, wh, floorStock, whStock }].
 */
export function buildVariantIndex(products, warehouseProducts, warehouseStock) {
  const whQty = {};
  for (const s of warehouseStock || []) whQty[s.productId] = (whQty[s.productId] || 0) + (Number(s.qty) || 0);
  const map = new Map();
  const keyOf = (p, tag) => (p.styleId ? `${p.styleId}|${p.size || ""}|${p.color || ""}` : `legacy:${tag}:${p.id}`);
  const ensure = (p, tag) => {
    let key = keyOf(p, tag);
    const prior=map.get(key);
    if(prior && (tag==="p" || prior.wh || !compatible(p,prior.floor))) key+="|"+tag+":"+p.id;
    if (!map.has(key)) {
      map.set(key, {
        key, name: p.name, baseName: p.baseName || p.name, sku: p.sku || "",
        size: p.size || "", color: p.color || "", photos: p.photos || [],
        floor: null, wh: null, floorStock: 0, whStock: 0,
      });
    }
    return map.get(key);
  };
  for (const p of products || []) { const e = ensure(p, "p"); e.floor = p; e.floorStock = Number(p.stock) || 0; }
  for (const p of warehouseProducts || []) { const e = ensure(p, "w"); e.wh = p; e.whStock = whQty[p.id] || 0; }
  return [...map.values()];
}

/** Costo extra opcional de una compra (se suma al total). */
export const EXTRA_COST_TYPES = {
  viaticos: { label: "Viáticos", hint: "Voy a comprar presencialmente" },
  envio:    { label: "Envío / Delivery", hint: "Pido por internet" },
};
export const extraCostLabel = (type) => EXTRA_COST_TYPES[type]?.label || "Costo extra";
