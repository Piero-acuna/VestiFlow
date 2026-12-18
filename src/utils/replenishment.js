// La alerta se mantiene mientras stock <= mínimo. Una unidad más la resuelve.
// El cálculo solo cubre prendas del piso de venta, nunca kilos ni reservas.
export function unitsToRestock(product) {
  const stock = Number(product.stock ?? 0);
  const minimum = Number(product.minStock ?? 0);
  if (product.unitType === "peso" || !Number.isFinite(stock) || !Number.isFinite(minimum)) return 0;
  return Math.max(0, Math.floor(Math.max(0, minimum) - stock) + 1);
}

export function replenishmentList(products) {
  return products.filter(p => unitsToRestock(p) > 0).sort((a, b) =>
    Number(b.stock <= 0) - Number(a.stock <= 0) ||
    unitsToRestock(b) - unitsToRestock(a) ||
    String(a.name).localeCompare(String(b.name), "es"));
}

export function replenishmentRows(products) {
  return products.map(p => ({
    Prenda: p.baseName || p.name, SKU: p.sku || "", Categoría: p.category || "",
    Marca: p.brand || "", Talla: p.size || "", Color: p.color || "",
    Stock: Number(p.stock ?? 0), Mínimo: Number(p.minStock ?? 0),
    "Unidades a reponer": unitsToRestock(p),
  }));
}
