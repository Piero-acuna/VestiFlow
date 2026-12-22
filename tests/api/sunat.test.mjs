import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../../api/sunat.js";

const companyId = "aaaaaaaa-0000-4000-8000-000000000001";
const other = "bbbbbbbb-0000-4000-8000-000000000002";
const profile = {provider:"apisperu", environment:"beta"};
async function request(body,role="owner",sunat=true){
  const filters = {};
  const user = {id:companyId, company_id:companyId, active:true, role};
  const admin = {
    rpc:async()=>({data:sunat}),
    from(table){
      return {
        select(){return this;}, delete(){this.data=[{company_id:companyId}];return this;},
        eq(key,val){if(table!=="users")filters[key]=val;return this;},
        maybeSingle(){return {data:table==="users"?user:{...profile,company_id:companyId,api_token:"private-token",sol_pass_enc:"private-pass",cert_pfx_enc:"private-cert"}};}
      };
    }
  };
  const handler=createHandler({getAdmin:()=>admin,verify:async()=>user,limit:async()=>false});
  const res={filters,setHeader(){},status(n){this.code=n;return this;},json(data){this.body=data;}};
  await handler({method:"POST",body:{companyId,...profile,...body}},res);
  return res;
}
test("Configuración privada por empresa y rol",async()=>{
  assert.equal((await request({action:"settings_get",companyId:other})).code,403);
  assert.equal((await request({action:"settings_delete"},"employee")).code,403);
  const res=await request({action:"settings_get"});
  assert.equal(res.code,200);
  assert.equal(res.body.settings.hasToken,true);
  assert.doesNotMatch(JSON.stringify(res.body),/private-/);
});
test("Eliminar requiere proveedor y ambiente y solo afecta a la empresa activa",async()=>{
  const res=await request({action:"settings_delete"});
  assert.equal(res.code,200);
  assert.deepEqual(res.filters,{company_id:companyId,...profile});
  assert.equal((await request({action:"settings_delete",environment:null})).code,400);
  assert.equal((await request({action:"settings_delete",provider:"facturalibre"})).code,400);
});
test("Sin SUNAT el estado queda apagado y se bloquea la emisión incluso al dueño",async()=>{
 const status=await request({action:"status"},"owner",false);
 assert.equal(status.body.enabled,false);
 for(const action of ["settings_get","emit","note","void","settings_save"]){
   const result=await request({action},"owner",false);
   assert.equal(result.code,403);
   assert.match(result.body.error,/SUNAT/);
 }
});
