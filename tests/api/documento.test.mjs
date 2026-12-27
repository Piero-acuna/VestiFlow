import test, { beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { CID, OTHER, makeReq, makeRes } from "./helpers.mjs";

let auth, access, quota, calls, provider;
mock.module(new URL("../../api/_supabaseAdmin.js", import.meta.url).href, {namedExports:{
  verifyBearerToken: () => auth(),
  supabaseAdmin: () => ({rpc:async(name,params)=>{
    calls.rpc.push({name,params});
    return access;
  }}),
}});
mock.module(new URL("../../api/_rateLimit.js", import.meta.url).href, {namedExports:{
  rateLimited: async (_req,res,opts)=>{
    calls.limits.push(opts);
    if (!quota) return false;
    res.status(quota).json({error:"Consulta limitada."});
    return true;
  },
}});
const {default: handler} = await import("../../api/documento.js");
const doc = "01234567";
const originalFetch = globalThis.fetch;
const originalToken = process.env.DECOLECTA_TOKEN;
beforeEach(()=>{
  auth=async()=>({id:OTHER});
  access={data:true};
  calls={rpc:[],limits:[],provider:[]};
  quota=0;
  provider=Response.json({full_name:" Prueba ",document_number:doc,direccion:"omitida",secret:"omitido"});
  process.env.DECOLECTA_TOKEN="Bearer private-test";
  globalThis.fetch=async(url,options)=>{
    calls.provider.push({url,options});
    return provider;
  };
});
afterEach(()=>{
  globalThis.fetch=originalFetch;
  if (originalToken===undefined) delete process.env.DECOLECTA_TOKEN;
  else process.env.DECOLECTA_TOKEN=originalToken;
});

async function request(patch={},method="POST"){
  const res=makeRes();
  await handler(makeReq({companyId:CID,actorId:OTHER,number:doc,...patch},method),res);
  assert.equal(res.headers["Cache-Control"],"no-store");
  assert.doesNotMatch(JSON.stringify(res.body),/Supabase|Vercel|DECOLECTA_TOKEN|private-test|omitid[oa]/i);
  return res;
}
test("DNI interno comprueba actor y empresa con la RPC privada y respeta el límite compartido",async()=>{
  const res=await request();
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.body,{name:"Prueba",address:null});
  assert.deepEqual(calls.rpc,[{name:"vf_can_lookup_document",params:{p_company:CID,p_actor:OTHER}}]);
  assert.deepEqual(calls.limits,[{identity:OTHER,keyPrefix:"consulta-documento",maxHits:20,failOpen:false}]);
  assert.equal(calls.provider.length,1);
  assert.match(calls.provider[0].url,/reniec\/dni\?numero=01234567$/);
  assert.equal(calls.provider[0].options.headers.Authorization,"Bearer private-test");
});
test("RUC devuelve únicamente datos mínimos del documento solicitado",async()=>{
  const number="20100070970";
  provider=Response.json({numero_documento:number,razon_social:"Empresa",direccion:"Calle",ubigeo:"140101",provincia:"Chiclayo",secret:"omitido"});
  const res=await request({number});
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.body,{name:"Empresa",address:"Calle",ubigeo:"140101",provincia:"Chiclayo"});
  assert.match(calls.provider[0].url,/sunat\/ruc\?numero=20100070970$/);
});
test("Solicitudes no autorizadas o inválidas no consumen consultas",async()=>{
  assert.equal((await request({},"GET")).statusCode,405);
  for(const args of [{actorId:CID},{companyId:"inválida"},{companyId:[CID]}]){
    assert.equal((await request(args)).statusCode,403);
  }
  for(const number of [null,"012","20100070971",12345678]) assert.equal((await request({number})).statusCode,400);
  auth=async()=>({id:OTHER,user_metadata:{must_change_password:true}});
  assert.equal((await request()).statusCode,403);
  for(const status of [401,403]){
    auth=async()=>{throw Object.assign(new Error("private-test"),{status});};
    assert.equal((await request()).statusCode,status);
  }
  assert.deepEqual(calls,{rpc:[],limits:[],provider:[]});
});
test("Perfil sin autorización o decisión no verificable se rechaza antes del proveedor",async()=>{
  for (const data of [false,null,{},1,"true"]){
    access={data};
    assert.equal((await request()).statusCode,403);
  }
  access={data:true,error:{message:"private-test"}};
  assert.equal((await request()).statusCode,503);
  assert.equal(calls.limits.length,0);
  assert.equal(calls.provider.length,0);
});
test("Cuota excedida, contador caído o credencial ausente no generan consumo externo",async()=>{
  for (quota of [429,503]) assert.equal((await request()).statusCode,quota);
  quota=0;
  delete process.env.DECOLECTA_TOKEN;
  assert.equal((await request()).statusCode,503);
  assert.equal(calls.provider.length,0);
});
test("Proveedor sin respuesta válida no divulga datos ni errores privados",async()=>{
  for (const status of [401,403,404,429,500]){
    provider=Response.json({error:"private-test"},{status});
    assert.equal((await request()).statusCode,status===404?404:502);
  }
  provider=Response.json({document_number:"12345678",full_name:"omitida"});
  assert.equal((await request()).statusCode,404);
  globalThis.fetch=async()=>{throw new DOMException("private-test","TimeoutError");};
  assert.equal((await request()).statusCode,504);
});
