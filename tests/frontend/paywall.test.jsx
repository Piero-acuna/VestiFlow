import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import PaywallScreen from "../../src/components/PaywallScreen.jsx";

for (const embedded of [true,false]) {
  test("Culqi pendiente conserva referencia y evita repetir el cargo, panel=" + embedded, async () => {
    const old = globalThis.fetch;
    let count = 0;
    globalThis.fetch = async () => {
      count++;
      return new Response(JSON.stringify({ ok: false, reference: "abcd2345" }), { status: 502 });
    };
    window.Culqi = { settings() {}, options() {}, token: { id: "tkn_test_dummy" },
      open() { window.culqi(); window.culqi(); } };
    try {
      render(<PaywallScreen isOwner companyId="dummy" getIdToken={async () => "test"} embedded={embedded}/>);
      const button = screen.getByRole("button",{name:/Pagar S/});
      fireEvent.click(button);
      await waitFor(() => assert.ok(screen.getByText(/abcd2345/)));
      assert.ok(button.disabled);
      assert.equal(count, 1);
    } finally {
      cleanup();
      delete window.Culqi;
      globalThis.fetch = old;
    }
  });
}

test("Start y Pro con SUNAT opcional, Max incluye SUNAT",()=>{
 try{
 render(<PaywallScreen isOwner companyId="dummy" embedded/>);
 const pay=amount=>assert.ok(screen.getByRole("button",{name:new RegExp("Pagar S/ "+amount.toFixed(2))}));
 pay(119.9);
 fireEvent.click(screen.getByRole("checkbox")); pay(149.8);
 fireEvent.click(screen.getByRole("button",{name:"Elegir Start"}));pay(59.9);
 fireEvent.click(screen.getByRole("checkbox"));pay(89.8);
 fireEvent.click(screen.getByRole("button",{name:"Elegir Max"}));pay(189.9);
 assert.equal(screen.queryByRole("checkbox"),null);
 }finally{cleanup();}
});

test("Una tienda anterior mantiene sus precios al bajar de Max a Start",async()=>{
 const {PlanContext}=await import("../../src/components/planContext.js");
 const {planAt}=await import("../../src/config/pricing.js");
 const current=planAt({legacyPricing:true,periods:[{tier:"max",at:"2020-01-01"},{tier:"start",at:"2099-01-01"}]},Date.parse("2026-12-31"));
 assert.equal(current.amount,149);
 try{
 render(<PlanContext.Provider value={current}><PaywallScreen isOwner companyId="dummy" embedded/></PlanContext.Provider>);
 fireEvent.click(screen.getByRole("button",{name:"Elegir Start"}));
 assert.ok(screen.getByRole("button",{name:/Pagar S\/ 49.00/}));
 fireEvent.click(screen.getByRole("checkbox"));
 assert.ok(screen.getByRole("button",{name:/Pagar S\/ 74.00/}));
 }finally{cleanup();}
});
