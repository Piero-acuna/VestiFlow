import test from "node:test";
import assert from "node:assert/strict";
import { unitsToRestock, replenishmentList, replenishmentRows } from "../../src/utils/replenishment.js";
import { aggregateByPeriod, parseDate } from "../../src/utils/historyPeriods.js";

test("sugiere salir de stock bajo y excluye kilos", () => {
  assert.equal(unitsToRestock({stock: 0, minStock: 0}), 1);
  assert.equal(unitsToRestock({stock: 3, minStock: 3}), 1);
  assert.equal(unitsToRestock({stock: 7, minStock: 2}), 0);
  assert.equal(unitsToRestock({stock: 1, minStock: 2, unitType: "peso"}), 0);
});

test("prioriza agotadas sin mutar y exporta sin costos", () => {
  const source = [{stock: 2, minStock: 8}, {stock: 0, minStock: 2, size: "L", cost: 80}, {stock: 5}];
  const list = replenishmentList(source);
  assert.deepEqual(list, [source[1], source[0]]);
  const rows = replenishmentRows(list);
  assert.equal(rows[0].Talla, "L");
  assert.equal(rows[0]["Unidades a reponer"], 3);
  assert.ok(!Object.values(rows[0]).includes(80));
});

test("preserva fecha local y rechaza fechas inexistentes", () => {
  assert.equal(parseDate("01/06/2026").getDate(), 1);
  assert.equal(parseDate("2026-06-01").getMonth(), 5);
  assert.equal(parseDate("31/02/2026"), null);
  assert.equal(parseDate({toDate: () => new Date(2026,5,1)}).getDay(), 1);
});

for (const period of ["daily","weekly","monthly"]) {
  test("domingo a lunes, cambio de mes y devoluciones en " + period, () => {
    const data = aggregateByPeriod([
      {date:"31/05/2026", type:"venta", amount:10},
      {date:"01/06/2026", type:"venta", amount:24},
      {date:"2026-06-01", type:"devolucion_cliente", amount:4},
      {date:"01/06/2026", type:"venta_proveedor", amount:100, status:"Cancelado"},
    ], period, 2, new Date(2026,5,1,23,50));
    assert.deepEqual(data.map(x => x.ingresos), [10,20]);
  });
}
