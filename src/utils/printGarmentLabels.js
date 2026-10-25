// ─────────────────────────────────────────────────────────────────────────────
// src/utils/printGarmentLabels.js
// Etiquetas para colgar en las prendas: nombre, talla/color, código de barras
// (CODE128, el mismo que lee el escáner del punto de venta) y precio.
// Pensado para impresoras de etiquetas de 50 × 30 mm (también sale bien en
// A4 con "varias páginas por hoja" desde el diálogo de impresión).
// ─────────────────────────────────────────────────────────────────────────────
import JsBarcode from "jsbarcode";
import { variantLabel } from "./apparel";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** SVG (texto) del código de barras, sin dibujar el número (va debajo, en la etiqueta). */
function barcodeSvg(value) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  JsBarcode(svg, String(value), {
    format: "CODE128", width: 1.6, height: 38, displayValue: true, fontSize: 11,
    margin: 0, textMargin: 1, font: "monospace", background: "#ffffff", lineColor: "#000000",
  });
  svg.setAttribute("style", "width:100%;height:auto;max-height:12mm");
  return svg.outerHTML;
}

/**
 * @param {Array<{ name, baseName?, size?, color?, barcode, price?, copies }>} items
 * @param {{ symbol?: string, showPrice?: boolean }} opts
 * @returns {{ html: string, count: number, skipped: string[] }}
 *   skipped = prendas sin código de barras (no se imprimen).
 */
export function buildLabelsHtml(items, { symbol = "S/", showPrice = true } = {}) {
  const skipped = [];
  const labels = [];
  for (const it of items) {
    const copies = Math.min(Math.max(Math.floor(Number(it.copies) || 0), 0), 500);
    if (copies === 0) continue;
    if (!it.barcode) { skipped.push(it.name); continue; }
    let svg;
    try { svg = barcodeSvg(it.barcode); } catch { skipped.push(it.name); continue; }
    const variant = variantLabel(it);
    const price = showPrice && Number(it.price) > 0 ? `${esc(symbol)} ${Number(it.price).toFixed(2)}` : "";
    const html = `<section class="l">
      <div class="n">${esc(it.baseName || it.name)}</div>
      ${variant ? `<div class="v">${esc(variant)}</div>` : ""}
      <div class="b">${svg}</div>
      ${price ? `<div class="p">${price}</div>` : ""}
    </section>`;
    for (let i = 0; i < copies; i++) labels.push(html);
  }
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas</title><style>
    @page { size: 50mm 30mm; margin: 0 }
    * { box-sizing: border-box; font-family: Arial, Helvetica, sans-serif }
    body { margin: 0 }
    .l { width: 50mm; height: 30mm; padding: 1.6mm 2.2mm; page-break-after: always; overflow: hidden;
         display: flex; flex-direction: column; justify-content: space-between }
    .n { font-size: 8.5pt; font-weight: 700; line-height: 1.1; max-height: 2.3em; overflow: hidden }
    .v { font-size: 8pt; color: #111 }
    .b { text-align: center }
    .p { font-size: 11pt; font-weight: 800; text-align: right; line-height: 1 }
  </style></head><body>${labels.join("")}</body></html>`;
  return { html, count: labels.length, skipped };
}

/** Abre el diálogo de impresión con las etiquetas (iframe oculto: no lo bloquean los pop-ups). */
export function printGarmentLabels(items, opts) {
  const { html, count, skipped } = buildLabelsHtml(items, opts);
  if (count === 0) return { count, skipped };
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  frame.onload = () => {
    try { frame.contentWindow.focus(); frame.contentWindow.print(); }
    finally { setTimeout(() => frame.remove(), 60000); }
  };
  frame.srcdoc = html;
  return { count, skipped };
}
