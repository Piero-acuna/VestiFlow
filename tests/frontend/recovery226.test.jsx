import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {renderHook,act,waitFor} from "@testing-library/react";
import {cartStore,rebuildCart,timedRequest} from "../../src/ops/recovery";
import {useConnection} from "../../src/ops/useConnection";
import {useQuote} from "../../src/ops/useQuote";

const cart=[{id:"p",presentationId:"legacy_unidad",qty:3,price:42,photos:["privada"],client:"cliente"}];
test("Recuperación aislada por usuario y empresa, sin fotos, datos de pago ni precios anteriores",()=>{
 const store=cartStore("a","u");
 store.save(cart);
 assert.equal(cartStore("b","u").read(),null);
 assert.equal(cartStore("a","v").read(),null);
 const draft=cartStore("a","u").read();
 assert.deepEqual(draft.lines,[{id:"p",presentationId:"legacy_unidad",qty:3}]);
 const restored=rebuildCart(draft.lines,[{id:"p",stock:2,price:50}]);
 assert.equal(restored[0].qty,2);
 assert.equal(restored[0].price,50);
 assert.equal(rebuildCart(draft.lines,[]).length,0);
 localStorage.setItem(store.key,JSON.stringify({...draft,time:Date.now()-9*3600000}));
 assert.equal(store.read(),null);
});
test("Tras recargar, resolver primero. Un error de red no autoriza repetir la venta",async()=>{
 const s=cartStore("a","u");
 const pending=await s.begin(cart);
 const after=cartStore("a","u");
 assert.equal(after.read().request,pending.request);
 await assert.rejects(()=>after.begin(cart));
 globalThis.__fakeSupabase={rpc:async(fn,args)=>{
  assert.equal(fn,"vf_resolver_venta");assert.equal(args.p_request,pending.request);
  return {error:{message:"sin conexión"}};
 }};
 await assert.rejects(()=>after.resolve(pending.request));
 assert.equal(s.read().request,pending.request);
 globalThis.__fakeSupabase={rpc:async()=>({data:"confirmed"})};
 assert.equal(await after.resolve(pending.request),"confirmed");
 assert.equal(after.read(),null);
});
test("El intento cerrado conserva el borrador y no borra una operación posterior",async()=>{
 const s=cartStore("a","u");
 const pending=await s.begin(cart,"hold");
 globalThis.__fakeSupabase={rpc:async()=>({data:"closed"})};
 await s.resolve(pending.request);
 assert.equal(s.read().hold,"hold");
 assert.equal(s.read().request,null);
 const next=await s.begin(cart);
 s.finish(pending.request);
 assert.equal(s.read().request,next.request);
 s.finish(next.request);
});
test("Espera limitada cancela la petición bloqueada",async()=>{
 let signal;
 await assert.rejects(timedRequest({abortSignal(s){signal=s;return new Promise(()=>{});}},15),/agotado/);
 assert.ok(signal.aborted);
});
test("Al recuperar conexión se cotiza de nuevo y nunca se envía la venta automáticamente",async()=>{
 let quotes=0;
 globalThis.__fakeSupabase={rpc:async(_,args)=>{
   assert.equal(args.p_action,"quote");
   return {data:{total:++quotes}};
 }};
 const hook=renderHook(()=>useQuote("c",cart,{online:useConnection()}));
 await waitFor(()=>assert.equal(hook.result.current.quote?.total,1));
 act(()=>window.dispatchEvent(new Event("offline")));
 assert.equal(hook.result.current.quote,undefined);
 act(()=>window.dispatchEvent(new Event("online")));
 await waitFor(()=>assert.equal(hook.result.current.quote?.total,2));
 hook.unmount();
});
