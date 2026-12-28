import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {render,fireEvent,waitFor,cleanup} from "@testing-library/react";
import MovementsModule from "../../src/modules/MovementsModule";
import {cartStore} from "../../src/ops/recovery";

test("POS recupera un borrador y resuelve una venta sin respuesta tras recargar sin volver a enviarla",async()=>{
 const store=cartStore("c","u");
 store.save([{id:"p",qty:1,presentationId:"legacy_unidad"}]);
 const ctx={held:{},list:()=>[],reload:()=>{},revision:1};
 const products=[{id:"p",name:"Polo azul",stock:2,sku:"P1",price:50}];
 globalThis.__auth={currentUser:{uid:"u"},userProfile:{id:"u",companyId:"c"},companyCurrency:{currencySymbol:"S/"}};
 let sends=0;
 globalThis.__fakeSupabase={rpc:async(name,args)=>{
   if (name==="caja_operar") return {data:{id:"turno"}};
   if (name==="vf_resolver_venta") return {data:"confirmed"};
   if (args.p_action==="quote") return {data:{total:50,lines:[]}};
   if (args.p_action==="sale") {sends++;return {error:{message:"Network error"}};}
   throw Error(name);
 }};
 const mount=()=>render(<MovementsModule companyId="c" ctx={ctx} canSell products={products} userName="Operador"/>);
 try{
   const ui=mount();
   fireEvent.click(ui.getByText("Recuperar carrito"));
   const button=ui.getByRole("button",{name:"Confirmar Venta"});
   await waitFor(()=>assert.equal(button.disabled,false));
   fireEvent.click(button);
   await ui.findByText("Verificar venta");
   ui.unmount();
   const retry=mount();
   fireEvent.click(retry.getByText("Verificar venta"));
   await retry.findByText(/Venta registrada. No vuelvas a cobrar/);
   assert.equal(sends,1);
   assert.equal(store.read(),null);
 }finally{cleanup();}
});
