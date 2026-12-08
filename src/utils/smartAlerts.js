// ─────────────────────────────────────────────────────────────────────────────
// src/utils/smartAlerts.js
//
// Alertas inteligentes de la app: UNA sola fuente de verdad para el aviso del
// encabezado y para la tarjeta "Alertas" del Inicio. Respeta los permisos: cada
// alerta solo aparece si el usuario puede ver ese módulo.
//
// Cada alerta: { id, kind, tone, nav, count, label, items: [{ key, name, detail }] }
//   · count  → cuántos avisos aporta (lo que suma el globito del encabezado)
//   · nav    → pestaña a la que lleva ("inventory" | "warehouse" | "suppliers")
//   · items  → el detalle (qué prendas / lotes / ventas), para mostrarlo completo
// ─────────────────────────────────────────────────────────────────────────────
const plural = (n, one, many) => (n === 1 ? one : many);

export function buildSmartAlerts({
  perms = {}, products = [], warehouseProducts = [], warehouseStock = [],
  supplierSales = [], assortedLots = [],
}) {
  const alerts = [];

  // Lotes surtidos con prendas sin clasificar (plata gastada pero sin stock visible)
  if (perms.verProveedores) {
    const pending = assortedLots.filter(l => l.status === "pendiente");
    if (pending.length > 0) {
      const units = pending.reduce((s, l) => s + (l.qtyTotal - l.qtyClassified), 0);
      alerts.push({
        id: "lots", kind: "lots", tone: "sky", nav: "suppliers", count: pending.length,
        label: `${pending.length} lote${plural(pending.length, "", "s")} surtido${plural(pending.length, "", "s")} por clasificar (${units} prenda${plural(units, "", "s")} sin ubicación)`,
        items: pending.map(l => ({
          key: l.id, name: l.description || "Lote surtido",
          detail: `${l.qtyTotal - l.qtyClassified} sin clasificar`,
        })),
      });
    }
  }

  // Piso de venta: agotadas y stock bajo
  if (perms.verInventario) {
    const out = products.filter(p => p.status === "Agotado");
    const low = products.filter(p => p.status === "Stock Bajo");
    if (out.length > 0) {
      alerts.push({
        id: "out", kind: "out", tone: "red", nav: "inventory", count: out.length,
        label: `${out.length} prenda${plural(out.length, "", "s")} agotada${plural(out.length, "", "s")} en el piso de venta`,
        items: out.map(p => ({ key: p.id, name: p.name, detail: "Agotado" })),
      });
    }
    if (low.length > 0) {
      alerts.push({
        id: "low", kind: "low", tone: "amber", nav: "inventory", count: low.length,
        label: `${low.length} prenda${plural(low.length, "", "s")} con stock bajo en el piso de venta`,
        items: low.map(p => ({ key: p.id, name: p.name, detail: `Stock: ${p.stock ?? 0}` })),
      });
    }
  }

  // Almacén: productos sin ningún empaque en stock
  if (perms.verAlmacen) {
    const packsOf = {};
    warehouseStock.forEach(s => { packsOf[s.productId] = (packsOf[s.productId] || 0) + (s.qty || 0); });
    const empty = warehouseProducts.filter(p => (packsOf[p.id] || 0) === 0);
    if (empty.length > 0) {
      alerts.push({
        id: "wh", kind: "wh", tone: "amber", nav: "warehouse", count: empty.length,
        label: `${empty.length} prenda${plural(empty.length, "", "s")} sin stock en almacén`,
        items: empty.map(p => ({ key: p.id, name: p.name, detail: "Sin stock" })),
      });
    }
  }

  // Proveedores: ventas a proveedor pendientes
  if (perms.verProveedores) {
    const pend = supplierSales.filter(s => s.status === "Pendiente");
    if (pend.length > 0) {
      alerts.push({
        id: "ss", kind: "ss", tone: "sky", nav: "suppliers", count: pend.length,
        label: `${pend.length} venta${plural(pend.length, "", "s")} a proveedor pendiente${plural(pend.length, "", "s")}`,
        items: pend.map(s => ({ key: s.id, name: s.product || "Venta a proveedor", detail: s.supplier || "" })),
      });
    }
  }
  return alerts;
}

/** Suma de avisos (lo que muestra el globito del encabezado). */
export const countAlerts = (alerts) => alerts.reduce((s, a) => s + a.count, 0);
