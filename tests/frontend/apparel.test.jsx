import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSize, normalizeColor, sortSizes, buildVariantMatrix, buildVariantSkus, variantName, variantLabel,
  matchesGarmentSearch, nextStyleSku, groupByStyle, buildVariantIndex, addUnique,
} from "../../src/utils/apparel";
import { parseApparelImportRows, APPAREL_IMPORT_EXAMPLE, APPAREL_IMPORT_HEADERS } from "../../src/utils/importApparel";
import { buildLabelsHtml } from "../../src/utils/printGarmentLabels";

test("normaliza tallas (mayúsculas) y colores (primera mayúscula, sin espacios de más)", () => {
  assert.equal(normalizeSize("  xl "), "XL");
  assert.equal(normalizeColor("  azul   MARINO "), "Azul marino");
  assert.equal(normalizeColor("   "), "");
  assert.deepEqual(addUnique(["Negro"], "negro"), ["Negro"]);
});

test("ordena tallas: XS→XXL, luego numéricas, luego el resto", () => {
  assert.deepEqual(sortSizes(["XL", "S", "38", "M", "Única", "30"]), ["S", "M", "XL", "30", "38", "Única"]);
});

test("matriz de variantes: color × talla, y 'Única/Único' si falta alguna", () => {
  const m = buildVariantMatrix(["M", "S"], ["Negro", "Blanco"]);
  assert.equal(m.length, 4);
  assert.deepEqual(m.map(v => `${v.color}/${v.size}`), ["Negro/S", "Negro/M", "Blanco/S", "Blanco/M"]);
  assert.equal(buildVariantMatrix([], []).length, 1);
});

test("SKU de variante: 002-M-NEG, y colores que chocan se alargan; sin duplicados", () => {
  const m = buildVariantMatrix(["M"], ["Negro", "Azul marino", "Azul claro"]);
  const skus = buildVariantSkus("002", m);
  assert.equal(skus["M||Negro"], "002-M-NEG");
  assert.notEqual(skus["M||Azul marino"], skus["M||Azul claro"]);
  assert.equal(new Set(Object.values(skus)).size, 3);
});

test("nombre y etiqueta de variante; las prendas sin talla/color no muestran 'Única'", () => {
  assert.equal(variantName("Polo", "M", "Negro"), "Polo · M · Negro");
  assert.equal(variantName("Gorro", "Única", "Único"), "Gorro");
  assert.equal(variantLabel({ size: "M", color: "Negro" }), "M / Negro");
  assert.equal(variantLabel({ size: "Única", color: "Único" }), "");
});

test("búsqueda: todas las palabras en cualquier campo, sin tildes ni mayúsculas", () => {
  const p = { name: "Camisa Lino · M · Azul", sku: "004-M-AZU", size: "M", color: "Azul", brand: "Báscis" };
  assert.ok(matchesGarmentSearch(p, "camisa m azul"));
  assert.ok(matchesGarmentSearch(p, "bascis"));
  assert.ok(matchesGarmentSearch(p, "004"));
  assert.ok(!matchesGarmentSearch(p, "camisa rojo"));
  assert.ok(matchesGarmentSearch(p, "   "));
});

test("búsqueda: una letra suelta es una TALLA (palabra completa), no cualquier letra del nombre", () => {
  const m = { name: "Polo · M · Negro", sku: "001-M-NEG", size: "M", color: "Negro" };
  const l = { name: "Polo · L · Negro", sku: "001-L-NEG", size: "L", color: "Negro" };
  assert.ok(matchesGarmentSearch(l, "polo l")); assert.ok(!matchesGarmentSearch(m, "polo l"));
  assert.ok(matchesGarmentSearch(m, "polo m")); assert.ok(!matchesGarmentSearch(l, "polo m"));
  assert.ok(matchesGarmentSearch({ name: "Jean · 32 · Azul", size: "32", color: "Azul" }, "jean 32"));
  assert.ok(matchesGarmentSearch(l, "xl") === false && matchesGarmentSearch({ name: "Polo", size: "XL", color: "Negro" }, "xl"));
  assert.ok(matchesGarmentSearch(l, "001"));   // SKU parcial: 2+ caracteres siguen siendo subcadena
});

test("siguiente SKU base: cuenta el número inicial de AMBOS catálogos y de SKU de variante", () => {
  assert.equal(nextStyleSku([], []), "001");
  assert.equal(nextStyleSku([{ sku: "002-M-NEG" }, { sku: "001" }], [{ sku: "007" }, { sku: "ABC" }]), "008");
});

test("agrupa por styleId; los productos viejos sin styleId quedan solos", () => {
  const g = groupByStyle([{ id: "1", styleId: "A", name: "x" }, { id: "2", styleId: "A", name: "x" }, { id: "3", name: "viejo" }]);
  assert.equal(g.length, 2);
  assert.equal(g.find(x => x.styleId === "A").items.length, 2);
});

test("índice de variantes: empareja piso y almacén por (styleId, talla, color) y suma stock por ubicaciones", () => {
  const idx = buildVariantIndex(
    [{ id: "p1", styleId: "S", size: "M", color: "Negro", name: "Polo", stock: 5 }],
    [{ id: "w1", styleId: "S", size: "M", color: "Negro", name: "Polo" }, { id: "w2", styleId: "S", size: "L", color: "Negro", name: "Polo L" }],
    [{ productId: "w1", qty: 3 }, { productId: "w1", qty: 4 }],
  );
  assert.equal(idx.length, 2);
  const m = idx.find(v => v.size === "M");
  assert.equal(m.floorStock, 5); assert.equal(m.whStock, 7); assert.ok(m.floor && m.wh);
  assert.equal(idx.find(v => v.size === "L").floor, null);
});

const ctx = {
  canViewFinance: true, canPurchase: true,
  products: [{ sku: "001-S-NEG", styleId: "S1", baseName: "Camisa Lino", size: "S", color: "Negro", name: "x" }],
  warehouseProducts: [], locations: [{ id: "L1", name: "Estante A" }],
};

test("importar Excel: la plantilla de ejemplo es válida y agrupa por prenda", () => {
  const rows = parseApparelImportRows(APPAREL_IMPORT_EXAMPLE, ctx);
  assert.ok(rows.every(r => r.ok), JSON.stringify(rows.filter(r => !r.ok)));
  assert.equal(rows[0].values.styleId, rows[1].values.styleId);          // mismo Nombre → misma prenda
  assert.notEqual(rows[0].values.styleId, rows[2].values.styleId);
  assert.equal(rows[0].values.baseSku, "002");                            // 001 ya existe en el catálogo
  assert.equal(rows[2].values.destination, "almacen");
  assert.equal(rows[2].values.locationId, "L1");
  assert.ok(APPAREL_IMPORT_HEADERS.every(h => h in APPAREL_IMPORT_EXAMPLE[0]));
});

test("importar Excel: agrega variantes a una prenda existente y rechaza duplicados, decimales y ubicaciones inexistentes", () => {
  const out = parseApparelImportRows([
    { Nombre: "Camisa Lino", Talla: "m", Color: "negro", "Precio de Venta": 80, "Stock Inicial": 3 },
    { Nombre: "Camisa Lino", Talla: "S", Color: "Negro", "Precio de Venta": 80 },
    { Nombre: "Polo", Talla: "M", Color: "Rojo", "Precio de Venta": 50 },
    { Nombre: "Polo", Talla: "M", Color: "Rojo", "Precio de Venta": 50 },
    { Nombre: "Cinturón", "Precio de Venta": "25,50", "Stock Inicial": "2.5" },
    { Nombre: "Gorro", "Precio de Venta": 20, "Destino (Piso/Almacén)": "Almacén", "Ubicación (solo Almacén)": "Estante Z" },
    { Nombre: "", "Precio de Venta": 20 },
    { Nombre: "Sin precio" },
  ], ctx);
  assert.equal(out[0].ok, true); assert.equal(out[0].values.styleId, "S1"); assert.equal(out[0].values.sku, "001-M-NEG");
  assert.match(out[1].error, /Ya existe/);
  assert.equal(out[2].ok, true);
  assert.match(out[3].error, /repetida/);
  assert.match(out[4].error, /Stock Inicial/);
  assert.match(out[5].error, /no existe/);
  assert.match(out[6].error, /Nombre/);
  assert.match(out[7].error, /Precio/);
});

test("importar Excel: 'Registrar como compra' solo aplica con costo y stock", () => {
  const [a, b] = parseApparelImportRows([
    { Nombre: "Casaca", "Precio de Venta": 150, "Stock Inicial": 2, Costo: 70, "Registrar como compra (Sí/No)": "Sí" },
    { Nombre: "Chaleco", "Precio de Venta": 90, "Stock Inicial": 0, Costo: 40, "Registrar como compra (Sí/No)": "Sí" },
  ], ctx);
  assert.equal(a.values.registerAsPurchase, true);
  assert.equal(b.values.registerAsPurchase, false);
});

test("etiquetas: una por copia, escapa HTML, omite prendas sin código y no muestra 'Única'", () => {
  if (!globalThis.document?.createElementNS) return;
  const proto = globalThis.document.createElement("canvas").constructor.prototype;
  proto.getContext = () => ({ measureText: () => ({ width: 10 }), font: "" });
  const r = buildLabelsHtml([
    { name: "Polo · M · Negro", baseName: "Polo <b>", size: "M", color: "Negro", barcode: "7750001234567", price: 59.9, copies: 3 },
    { name: "Sin código", barcode: "", copies: 2 },
    { name: "Gorro", size: "Única", color: "Único", barcode: "ABC123", price: 0, copies: 1 },
  ], { symbol: "S/" });
  assert.equal(r.count, 4);
  assert.deepEqual(r.skipped, ["Sin código"]);
  assert.ok(r.html.includes("Polo &lt;b&gt;") && !r.html.includes("<b>"));
  assert.ok(r.html.includes("S/ 59.90") && r.html.includes("M / Negro") && !r.html.includes("Única"));
});
