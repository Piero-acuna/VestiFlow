import "./setup.mjs";
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import InventoryModule from "../../src/modules/InventoryModule";
import TransactionHistory from "../../src/components/TransactionHistory";

beforeEach(() => {
  globalThis.__auth = { companyCurrency: { currencySymbol: "S/" } };
});
afterEach(cleanup);

for (const canViewFinance of [false,true]) {
  test("editar una prenda solo reenvía el costo con permiso financiero = " + canViewFinance, async () => {
    const product = {id:"p1", name:"Polo", sku:"P01", price:120, cost:83.41, stock:5, minStock:2, status:"Disponible", barcode:"001234"};
    let payload;
    globalThis.__svc = {
      saveVariantIdentity: async () => ({failed:[]}),
      updateProduct: async (_companyId,_id,data) => { payload = data; },
    };
    const {container} = render(<InventoryModule companyId="c" products={[product]} canEdit canViewFinance={canViewFinance}/>);
    fireEvent.click(screen.getByRole("button",{name:"Agrupar por prenda"}));
    fireEvent.click(screen.getByRole("button",{name:"Editar producto"}));
    assert.equal(Boolean(screen.queryByText(/^Costo de Compra/)),canViewFinance);
    assert.equal(Boolean(screen.queryByDisplayValue("83.41")),canViewFinance);
    if (!canViewFinance) assert.doesNotMatch(container.textContent,/Ganancia por|% margen/);
    fireEvent.click(screen.getByRole("button",{name:"Guardar Cambios"}));
    await waitFor(() => assert.ok(payload));
    assert.equal(Object.hasOwn(payload,"cost"),canViewFinance);
    if (canViewFinance) assert.equal(payload.cost,product.cost);
    assert.equal(payload.price,120);
  });
}

test("el historial de un comprador sin acceso financiero muestra unidades sin totales ni comprobantes del proveedor", () => {
  const transactions = [{id:"c1", type:"compra", qty:3, product:"Camisa", total:872.25, extraCost:41.35, date:"2026-01-09"}];
  const supplierSales = [{id:"s1", product:"Blusa", qty:1, total:185.33, date:"2026-01-10"}];
  const {container} = render(<TransactionHistory companyId="c" transactions={transactions} supplierSales={supplierSales} canPurchase canViewFinance={false} billing={{razonSocial:"Tienda"}}/>);
  fireEvent.click(screen.getByText("Buscar por fecha o prenda"));
  fireEvent.change(screen.getByLabelText("Desde"),{target:{value:"2026-01-09"}});
  fireEvent.change(screen.getByLabelText("Hasta"),{target:{value:"2026-01-10"}});
  fireEvent.click(screen.getByText("Buscar"));
  assert.ok(screen.getByText("Camisa"));
  assert.ok(screen.getByText("Blusa"));
  assert.doesNotMatch(container.textContent,/872\.25|41\.35|185\.33|Ganancia bruta/i);
  assert.equal(screen.queryByRole("button",{name:/comprobante|térmica/i}),null);
});
