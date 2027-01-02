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

test("el segundo adelanto queda limitado al saldo con promoción",async()=>{
  globalThis.__fakeSupabase={rpc:async fn=>({data:fn==="caja_operar"?{id:"turno"}:{totals:{"p:1":90.25}}})};
  const hold={id:"h",state:"active",data:{reference:"Ana",product:"p",paid:31,qty:1}};
  render(<Holds ctx={{...ctx,canReserve:true,list:k=>k==="hold"?[hold]:[]}} products={[{id:"p",name:"Polo",price:95,stock:2}]} />);
  const input=await screen.findByLabelText(/Nuevo adelanto/);
  assert.equal(input.max,"59.25");
  fireEvent.change(input,{target:{value:"64"}});
  assert.equal(input.validity.rangeOverflow,true);
});
test("se confirma el importe del exceso antes de registrarlo",async()=>{
  globalThis.__fakeSupabase={rpc:async fn=>({data:fn==="caja_operar"?{id:"turno"}:{totals:{"p:1":90.25}}})};
  const hold={id:"h",state:"active",data:{reference:"Ana",product:"p",paid:95,qty:1}};
  const calls=[];
  const prior=globalThis.confirm;
  try {
    render(<Holds ctx={{...ctx,canReserve:true,send:(...args)=>calls.push(args),list:k=>k==="hold"?[hold]:[]}} products={[{id:"p",name:"Polo",price:95,stock:2}]} />);
    const button=await screen.findByText("Devolver exceso de S/ 4.75");
    globalThis.confirm=()=>false;
    fireEvent.click(button);
    assert.equal(calls.length,0);
    globalThis.confirm=()=>true;
    fireEvent.click(button);
    assert.deepEqual(calls,[["refund_excess",{id:"h",amount:"4.75"}]]);
  } finally {globalThis.confirm=prior;}
});

test("Start puede cerrar una reserva anterior sin admitir nuevos adelantos",async()=>{
  globalThis.__fakeSupabase={rpc:async fn=>({data:fn==="caja_operar"?{id:"turno"}:{totals:{"p:1":95}}})};
  const hold={id:"h",state:"active",data:{reference:"Ana",product:"p",paid:10,qty:1}};
  const calls=[];
  render(<Holds ctx={{...ctx,canReserve:false,closeOnly:true,list:()=>[hold]}}
    products={[{id:"p",name:"Polo",price:95,stock:1}]} go={(...args)=>calls.push(args)} />);
  assert.ok(await screen.findByText(/Saldo S\/ 85.00/));
  assert.equal(screen.queryByText("Nueva reserva"),null);
  assert.equal(screen.queryByText("Registrar adelanto"),null);
  assert.ok(screen.getByText("Cancelar y reembolsar"));
  fireEvent.click(screen.getByText("Ir a venta"));
  assert.deepEqual(calls,[["movements","h"]]);
});

test("una consulta de saldos, reembolsos con turno y prendas con precio",async()=>{
  let reads=0;
  globalThis.__fakeSupabase={rpc:async (fn,args)=>{
    if(fn==="caja_operar") return {data:null};
    if(args.p_data.scope==="hold_totals") reads++;
    return {data:{totals:{"p:1":80}}};
  }};
  const holds=[0,15,80].map(paid=>({id:String(paid),state:"active",data:{reference:"Ana",product:"p",paid,qty:1}}));
  render(<Holds ctx={{...ctx,canReserve:true,list:k=>k==="hold"?holds:[]}}
    products={[{id:"p",name:"Polo",price:95,stock:10,presentations:[{id:"u",multiplier:1,price:80}]},{id:"z",name:"Sin precio",price:0,stock:2}]} />);
  assert.ok(await screen.findByText(/Saldo S\/ 65.00/));
  assert.equal(reads,1);
  assert.ok(screen.getAllByText("Cancelar y reembolsar").every(el=>el.disabled));
  assert.equal(screen.getByText("Cancelar reserva").disabled,false);
  assert.ok(screen.getByText(/Sin precio/).disabled);
  fireEvent.change(screen.getByLabelText(/Prenda/),{target:{value:"p"}});
  assert.equal(screen.getByLabelText(/Adelanto en efectivo/).max,"80");
});
