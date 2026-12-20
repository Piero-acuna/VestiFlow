import "./setup.mjs";
import test, {afterEach} from "node:test";
import assert from "node:assert/strict";
import {render,screen,fireEvent,cleanup} from "@testing-library/react";
import {Holds} from "../../src/ops/Retail.jsx";
afterEach(()=>{cleanup();delete globalThis.__fakeSupabase;});
const ctx={company:"a",list:()=>[],owner:true};
test("Una instalación antigua no permite recibir adelantos",()=>{
  render(<Holds ctx={ctx} products={[]} />);
  assert.match(screen.getByRole("alert").textContent,/vf_ops/);
  assert.equal(screen.queryByText("Reservar"),null);
});
test("La reserva muestra 59.25 pendientes con 5% de promoción y 31 de adelanto",async()=>{
  globalThis.__fakeSupabase={rpc:async fn=>({data:fn==="caja_operar"?{id:"turno"}:{discount:4.75,total:90.25}})};
  render(<Holds ctx={{...ctx,canReserve:true}} products={[{id:"p",name:"Vestido",price:95,stock:1}]} />);
  fireEvent.change(screen.getByLabelText(/Prenda/),{target:{value:"p"}});
  fireEvent.change(screen.getByLabelText(/Adelanto en efectivo/),{target:{value:"31"}});
  assert.ok(await screen.findByText("S/ 59.25"));
  assert.ok(screen.getByText(/Total de hoy S\/ 90.25/));
  assert.equal(screen.getByText("Reservar y registrar adelanto").disabled,false);
});
