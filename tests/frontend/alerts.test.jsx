import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { buildSmartAlerts, countAlerts } from "../../src/utils/smartAlerts.js";
import AlertsMenu from "../../src/components/shared/AlertsMenu.jsx";

afterEach(cleanup);
const ALL = { verInventario: true, verAlmacen: true, verProveedores: true };
const data = {
  products: [
    { id: "p1", name: "Polo M Negro", status: "Agotado", stock: 0 },
    { id: "p2", name: "Jean 32", status: "Stock Bajo", stock: 2 },
    { id: "p3", name: "Casaca L", status: "Stock Bajo", stock: 1 },
    { id: "p4", name: "Short S", status: "En Stock", stock: 20 },
  ],
  warehouseProducts: [{ id: "w1", name: "Chompa M" }, { id: "w2", name: "Falda S" }],
  warehouseStock: [{ productId: "w2", qty: 5 }],
  supplierSales: [{ id: "s1", status: "Pendiente", product: "Polos", supplier: "Gamarra" }, { id: "s2", status: "Pagada" }],
  assortedLots: [{ id: "l1", status: "pendiente", description: "Fardo polos", qtyTotal: 12, qtyClassified: 4 }],
};

test("reúne TODAS las alertas: lotes, agotadas, stock bajo, almacén y ventas a proveedor", () => {
  const a = buildSmartAlerts({ perms: ALL, ...data });
  assert.deepEqual(a.map(x => x.id).sort(), ["lots", "low", "out", "ss", "wh"]);
  assert.equal(countAlerts(a), 1 + 1 + 2 + 1 + 1);
  const low = a.find(x => x.id === "low");
  assert.deepEqual(low.items.map(i => i.name), ["Jean 32", "Casaca L"]);       // detalle completo, no solo el conteo
  assert.equal(a.find(x => x.id === "lots").items[0].detail, "8 sin clasificar");
  assert.equal(a.find(x => x.id === "wh").items[0].name, "Chompa M");
});

test("respeta permisos: sin Proveedores no ve lotes ni ventas a proveedor", () => {
  const a = buildSmartAlerts({ perms: { verInventario: true }, ...data });
  assert.deepEqual(a.map(x => x.id).sort(), ["low", "out"]);
});

test("sin alertas → lista vacía y el aviso no se muestra", () => {
  assert.deepEqual(buildSmartAlerts({ perms: ALL }), []);
  const { container } = render(<AlertsMenu alerts={[]} onNavigate={() => {}} />);
  assert.equal(container.innerHTML, "");
});

test("menú del encabezado: total, detalle de cada alerta y navegación", () => {
  const navs = [];
  render(<AlertsMenu alerts={buildSmartAlerts({ perms: ALL, ...data })} onNavigate={(t) => navs.push(t)} />);
  const btn = screen.getByRole("button", { name: /alertas? inteligentes?/i });
  assert.ok(btn.textContent.includes("6"));
  fireEvent.click(btn);
  assert.ok(screen.getByText("Jean 32")); assert.ok(screen.getByText("Casaca L")); assert.ok(screen.getByText("Polo M Negro"));
  assert.ok(screen.getByText("Fardo polos")); assert.ok(screen.getByText("Chompa M")); assert.ok(screen.getByText("Polos"));
  fireEvent.click(screen.getByRole("button", { name: /con stock bajo/ }));
  assert.deepEqual(navs, ["inventory"]);
  assert.equal(screen.queryByRole("menu"), null);          // se cierra al navegar
});

test("Escape cierra el menú", () => {
  render(<AlertsMenu alerts={buildSmartAlerts({ perms: ALL, ...data })} onNavigate={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /alertas? inteligentes?/i }));
  assert.ok(screen.getByRole("menu"));
  fireEvent.keyDown(document, { key: "Escape" });
  assert.equal(screen.queryByRole("menu"), null);
});
