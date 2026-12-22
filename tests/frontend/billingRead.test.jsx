import test,{afterEach} from "node:test";
import assert from "node:assert/strict";
import {getEinvoiceSettings,getEinvoiceStatus} from "../../src/services/sunat";
const original=globalThis.fetch;
afterEach(()=>{globalThis.fetch=original;delete globalThis.__fakeSupabase;});
test("Sin proveedor el panel y la caja no invocan la API privada",async()=>{
 let posts=0;
 globalThis.fetch=async()=>{posts++;throw Error("503");};
 globalThis.__fakeSupabase={auth:{getSession:async()=>({data:{session:{user:{id:"owner"}}}})},rpc:async(name,args)=>{
  assert.equal(name,"vf_billing_read");
  assert.equal(args.p_company,"a");
  return {data:args.p_mode==="status"?{enabled:false}:{actorId:"owner",companyId:"a",settings:{exists:false,provider:args.p_provider||"sunat"}}};
 }};
 assert.equal((await getEinvoiceSettings("a")).exists,false);
 assert.equal((await getEinvoiceSettings("a",{provider:"apisperu",environment:"beta"})).provider,"apisperu");
 assert.deepEqual(await getEinvoiceStatus("a"),{enabled:false});
 assert.equal(posts,0);
 globalThis.__fakeSupabase.auth.getSession=async()=>({data:{session:{user:{id:"other"}}}});
 await assert.rejects(getEinvoiceSettings("a"),/sesión/);
});
test("Un error de lectura no se confunde con un perfil vacío",async()=>{
 globalThis.__fakeSupabase={rpc:async()=>({error:new Error("sin acceso")})};
 await assert.rejects(getEinvoiceSettings("a"),/sin acceso/);
 await assert.rejects(getEinvoiceStatus("a"),/sin acceso/);
});
