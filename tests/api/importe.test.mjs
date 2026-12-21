import test from "node:test";
import assert from "node:assert/strict";
import { lineAmounts } from "../../api/_sunatValidation.js";
import { saleTotal } from "../../api/_sunatPayload.js";
test("Los importes de cada línea, base e IGV cuadran en céntimos", () => {
  for (const igvIncluded of [true,false]) {
    const lines = [0.01, 0.25, 1.75, 10.75, 19.99, 137.48].map(total => ({qty:3,total}));
    let cents = 0;
    for (const line of lines) {
      const a = lineAmounts({...line,igvIncluded});
      const base = Math.round(line.total*100);
      const expected = igvIncluded ? base : base + Math.round(base*18/100);
      assert.equal(Math.round(a.total*100),expected);
      assert.equal(Math.round((a.igv+a.mtoValorVenta)*100),expected);
      cents += expected;
    }
    assert.equal(saleTotal(lines,igvIncluded),cents/100);
  }
});
