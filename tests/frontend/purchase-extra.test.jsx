import "./setup.mjs";
import { useState } from "react";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import SupplierPurchaseTab from "../../src/components/suppliers/SupplierPurchaseTab.jsx";

afterEach(cleanup);
beforeEach(() => { globalThis.__auth = { companyCurrency: { currencySymbol: "S/" } }; });

const product = { key: "k1", name: "Polo · M · Negro", sku: "POL-M-NEG", floor: { id: "p1", cost: 20 }, wh: null, floorStock: 5, whStock: 0 };
const KNOWN = { supplier: "Textiles Gamarra", product, dest: "piso", qty: "3", unitCost: "20", payment: "Efectivo", note: "", extraType: "viaticos", extraAmount: "" };
const LOT   = { supplier: "", what: "", qty: "", unitCost: "", payment: "Efectivo", note: "", extraType: "viaticos", extraAmount: "" };
const purchase = (over = {}) => ({ id: "t1", type: "compra", product: "Polo · M · Negro", qty: 3, total: 75, date: "2026-12-07", time: "10:00", supplier: "Textiles Gamarra", target: "piso", paymentMethod: "Efectivo", ...over });

function Harness({ purchases = [], onSubmitKnown = () => {}, initial = KNOWN }) {
  const [kForm, setKForm] = useState(initial);
  const [lForm, setLForm] = useState(LOT);
  return (
    <SupplierPurchaseTab
      suppliers={[{ id: "s1", name: "Textiles Gamarra" }]} warehouseLocations={[]} variantIndex={[product]}
      purchases={purchases} lots={[]} mode="known" setMode={() => {}}
      kForm={kForm} setKForm={setKForm} lForm={lForm} setLForm={setLForm}
      saving={false} success={false} error="" msg=""
      onSubmitKnown={() => onSubmitKnown(kForm)} onSubmitLot={() => {}} onClassify={() => {}} onCancelLot={() => {}}
      canDelete canManageSuppliers canViewFinance />
  );
}
const toggle = () => screen.getByRole("button", { name: /Agregar viáticos o costo de envío/ });

test("la sección es opcional y viene cerrada; el total es solo prendas", () => {
  render(<Harness />);
  assert.equal(toggle().getAttribute("aria-expanded"), "false");
  assert.equal(screen.queryByLabelText(/Monto \(S\/\)/), null);
  assert.ok(screen.getByText("S/ 60.00"));          // 3 × 20
  assert.equal(screen.queryByText(/Subtotal prendas/), null);
});

test("al abrir: elige Viáticos o Envío / Delivery e ingresa el monto en S/", () => {
  render(<Harness />);
  fireEvent.click(toggle());
  const tipos = within(screen.getByRole("group", { name: "Tipo de costo extra" }));
  const viaticos = tipos.getByRole("button", { name: /Viáticos/ });
  const envio = tipos.getByRole("button", { name: /Envío \/ Delivery/ });
  assert.equal(viaticos.getAttribute("aria-pressed"), "true");     // por defecto
  fireEvent.click(envio);
  assert.equal(envio.getAttribute("aria-pressed"), "true");
  assert.equal(viaticos.getAttribute("aria-pressed"), "false");
  fireEvent.change(screen.getByLabelText(/Monto \(S\/\)/), { target: { value: "12.5" } });
  assert.ok(screen.getByText("Subtotal prendas")); assert.ok(screen.getByText("+ S/ 12.50"));
  assert.ok(screen.getByText("S/ 72.50"));          // 60 + 12.50
});

test("cerrar la sección descarta el monto (no queda un costo oculto)", () => {
  render(<Harness />);
  fireEvent.click(toggle());
  fireEvent.change(screen.getByLabelText(/Monto \(S\/\)/), { target: { value: "15" } });
  assert.ok(screen.getByText("S/ 75.00"));
  fireEvent.click(screen.getByRole("button", { name: /Viáticos o costo de envío/ }));
  assert.ok(screen.getByText("S/ 60.00"));
  assert.equal(screen.queryByText(/Subtotal prendas/), null);
});

test("el formulario entrega tipo y monto al registrar", () => {
  let sent;
  render(<Harness onSubmitKnown={(f) => { sent = f; }} />);
  fireEvent.click(toggle());
  fireEvent.click(screen.getByRole("button", { name: /Envío \/ Delivery/ }));
  fireEvent.change(screen.getByLabelText(/Monto \(S\/\)/), { target: { value: "30" } });
  fireEvent.click(screen.getByRole("button", { name: "Registrar Compra" }));
  assert.equal(sent.extraType, "envio"); assert.equal(sent.extraAmount, "30");
});

test("monto negativo deshabilita Registrar", () => {
  render(<Harness />);
  fireEvent.click(toggle());
  fireEvent.change(screen.getByLabelText(/Monto \(S\/\)/), { target: { value: "-4" } });
  assert.equal(screen.getByRole("button", { name: "Registrar Compra" }).disabled, true);
});

test("Últimas compras: total ya incluye el extra y se ve la etiqueta", () => {
  render(<Harness purchases={[purchase({ total: 75, extraCost: 15, extraCostType: "viaticos" })]} />);
  assert.ok(screen.getByText("- S/ 75.00"));
  assert.ok(screen.getByText(/Incluye viáticos S\/ 15\.00/));
});

test("Últimas compras: sin extra no muestra etiqueta", () => {
  render(<Harness purchases={[purchase({ total: 60, extraCost: 0, extraCostType: null })]} />);
  assert.equal(screen.queryByText(/Incluye/), null);
});
