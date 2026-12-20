import test from "node:test";
import assert from "node:assert/strict";
import { metrics } from "../../src/ops/metrics";
const sale = {
  type: "venta",
  total: 90,
  qty: 2,
  commission: 5,
  unit_cost: 18,
  discount_amount: 10,
};
test("margen y comisión netos después de una devolución y gastos", () => {
  const r = metrics(
    [
      sale,
      {
        ...sale,
        type: "devolucion_cliente",
        qty: 1,
        total: 45,
        discount_amount: 0,
      },
    ],
    5,
  );
  assert.equal(r.net, 45);
  assert.equal(r.cost, 18);
  assert.equal(r.commission, 2.25);
  assert.equal(r.operating, 19.75);
  assert.equal(r.margin, 60);
});
test("no presume rentabilidad si falta el costo al vender", () => {
  assert.equal(metrics([{ ...sale, unit_cost: null }]).gross, null);
});
test("las compras de mercadería no descuentan el costo dos veces", () => {
  assert.equal(metrics([sale, { type: "compra", total: 40 }]).gross, 54);
});
