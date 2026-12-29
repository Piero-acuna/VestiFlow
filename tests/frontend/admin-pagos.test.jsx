import "./setup.mjs";
import test,{afterEach} from "node:test";
import assert from "node:assert/strict";
import {render,screen,cleanup} from "@testing-library/react";
import Business from "../../src/ops/Business.jsx";
afterEach(()=>{cleanup();delete globalThis.__fakeSupabase;});
test("Administración distingue prueba pagada por anticipado, plan programado y pendiente antiguo",async()=>{
  const future="2099-01-01T12:00:00Z";
  const data={companies:[{id:"c",name:"Boutique",status:"active",trial_ends_at:future,
    paid_until:"2099-01-31T12:00:00Z",periods:[{tier:"pro",addon:true,at:future}],review:1}],
    reviewPayments:[{company_id:"c",id:"referencia-pago",status:"pending",amount_cents:12400,created_at:"2026-01-01T14:00:00Z"}]};
  globalThis.__fakeSupabase={rpc:async()=>({data})};
  render(<Business page="admin" ctx={{uid:"test",company:"c",records:[]}}/>);
  assert.ok(await screen.findByText("Max (prueba)"));
  assert.ok(screen.getByText("Pro + SUNAT"));
  assert.ok(screen.getByText("referencia-pago"));
  assert.ok(screen.getByText("S/ 124.00"));
  assert.match(screen.getByRole("alert").textContent,/Pagos por revisar · 1/);
});
