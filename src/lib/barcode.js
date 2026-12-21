// ─────────────────────────────────────────────────────────────────────────────
// src/lib/barcode.js
// Helpers puros (sin React) para generar códigos de barras/SKU.
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
// ─────────────────────────────────────────────────────────────────────────────

// ─── BARCODE HELPERS ─────────────────────────────────────────────────────────

// Genera código simple compatible con CODE128
function generateBarcode() {
  const prefix = "INV";
  const random = Math.floor(Math.random() * 1000000000).toString().padStart(9, "0");
  return `${prefix}${random}`;
}

export { generateBarcode };
