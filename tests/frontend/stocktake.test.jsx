import "./setup.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import StocktakeModal from "../../src/components/inventory/StocktakeModal.jsx";

afterEach(cleanup);
const products = [
  { id: "p1", name: "Polo · M · Negro", baseName: "Polo", size: "M", color: "Negro", sku: "001-M-NEG", stock: 10, category: "Polos" },
  { id: "p2", name: "Polo · L · Negro", baseName: "Polo", size: "L", color: "Negro", sku: "001-L-NEG", stock: 4, category: "Polos" },
  { id: "p3", name: "Jean · 32 · Azul", baseName: "Jean", size: "32", color: "Azul", sku: "002-32-AZU", stock: 7, category: "Jeans" },
];
let calls;
beforeEach(() => {
  calls = [];
  globalThis.__svc = { recordStocktake: async (companyId, payload) => { calls.push({ companyId, ...payload }); return globalThis.__stocktakeResult ?? { adjusted: 1, unchanged: 0, units_plus: 0, units_minus: 2, conflicts: [] }; } };
  globalThis.__stocktakeResult = undefined;
});
const count = (name, v) => fireEvent.change(screen.getByLabelText(`Contado ${name}`), { target: { value: v } });
const apply = () => fireEvent.click(screen.getByRole("button", { name: /Aplicar conteo/ }));
const mount = () => render(<StocktakeModal companyId="C1" userName="Ana" products={products} onClose={() => {}} />);

test("muestra la diferencia contra el sistema y los totales sobran/faltan", () => {
  mount();
  count("Polo · M · Negro", "8");   // -2
  count("Polo · L · Negro", "6");   // +2
  assert.equal(screen.getAllByText("-2").length, 2);   // la fila y el total "faltan -2"
  assert.equal(screen.getAllByText("+2").length, 2);   // la fila y el total "sobran +2"
  assert.ok(screen.getByText(/Contadas:/).textContent.includes("con diferencia: 2"));
});

test("solo envía las prendas contadas, con lo que se vio (expected) y lo contado", async () => {
  mount(); count("Polo · M · Negro", "8"); apply();
  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0].items, [{ productId: "p1", expected: 10, counted: 8 }]);
  assert.equal(calls[0].userName, "Ana");
});

test("cantidades inválidas (decimal o negativa) no se envían", async () => {
  mount(); count("Polo · M · Negro", "2.5"); apply();
  await waitFor(() => assert.ok(screen.getByText(/cantidades inválidas/)));
  count("Polo · M · Negro", "-1"); apply();
  await waitFor(() => assert.ok(screen.getByText(/cantidades inválidas/)));
  assert.equal(calls.length, 0);
});

test("sin ninguna prenda contada no llama al servidor", async () => {
  mount();
  assert.equal(screen.getByRole("button", { name: /Aplicar conteo/ }).disabled, true);
  assert.equal(calls.length, 0);
});

test("una prenda que cambió mientras se contaba se informa y queda para recontar", async () => {
  globalThis.__stocktakeResult = { adjusted: 0, unchanged: 0, units_plus: 0, units_minus: 0, conflicts: [{ productId: "p1", name: "Polo · M · Negro", expected: 10, current: 9 }] };
  mount(); count("Polo · M · Negro", "8"); apply();
  await waitFor(() => assert.ok(screen.getByText(/cambiaron mientras contabas/)));
  assert.ok(screen.getByText(/viste 10, ahora 9/));
  assert.equal(screen.getByLabelText("Contado Polo · M · Negro").value, "8");   // se conserva para recontar
});

test("filtra por categoría y por texto (talla/color)", () => {
  mount();
  fireEvent.change(screen.getByLabelText("Categoría"), { target: { value: "Jeans" } });
  assert.ok(screen.queryByLabelText("Contado Polo · M · Negro") === null);
  assert.ok(screen.getByLabelText("Contado Jean · 32 · Azul"));
  fireEvent.change(screen.getByLabelText("Categoría"), { target: { value: "" } });
  fireEvent.change(screen.getByPlaceholderText(/Nombre, talla/), { target: { value: "polo l negro" } });
  assert.ok(screen.getByLabelText("Contado Polo · L · Negro"));
  assert.ok(screen.queryByLabelText("Contado Polo · M · Negro") === null);
});

test("El conteo conserva la cantidad vista aunque llegue una venta y evita el doble envío",async()=>{
 const view=mount();
 count("Polo · M · Negro","8");
 view.rerender(<StocktakeModal companyId="C1" userName="Ana" products={[{...products[0],stock:9}]} onClose={()=>{}}/>);
 apply();apply();
 await waitFor(()=>assert.equal(calls.length,1));
 assert.equal(calls[0].items[0].expected,10);
});
test("Ajuste manual respeta existencias, presentaciones y peso",async()=>{
 const {adjustmentError}=await import("../../src/utils/stockQuantity");
 const p={stock:8,unitType:"unidad"};
 assert.match(adjustmentError(p,"remove",15),/insuficiente/);
 assert.match(adjustmentError(p,"remove",3,3),/insuficiente/);
 assert.match(adjustmentError(p,"add",0.5),/entera/);
 assert.equal(adjustmentError(p,"remove",8),"");
 assert.equal(adjustmentError({...p,unitType:"peso"},"add",0.125),"");
});
