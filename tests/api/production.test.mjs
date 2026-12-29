import test from "node:test";
import assert from "node:assert/strict";
import { checkProduction } from "../../scripts/production-config.mjs";
const env = {VITE_SUPABASE_URL:"https://test.supabase.co",VITE_SUPABASE_ANON_KEY:"sb_publishable_fixture",
  SUPABASE_SERVICE_ROLE_KEY:"sb_secret_fixture",VITE_CULQI_PUBLIC_KEY:"pk_live_fixture",
  CULQI_SECRET_KEY:"sk_live_fixture",EINVOICE_ENCRYPTION_KEY:"ab".repeat(32)};
test("Configuración de producción con parámetros simulados",()=>{
  assert.deepEqual(checkProduction(env).errors,[]);
});
test("Rechaza mezcla de proyectos, credenciales privadas en cliente y entornos de prueba sin imprimir valores",()=>{
  for(const patch of [{SUPABASE_URL:"https://otra.supabase.co"},{VITE_SUPABASE_ANON_KEY:env.SUPABASE_SERVICE_ROLE_KEY},
    {CULQI_SECRET_KEY:"sk_test_fixture"},{VITE_EXTRA:"fixture"},{EINVOICE_ENCRYPTION_KEY:"fixture"}]){
    const result=checkProduction({...env,...patch});
    assert.ok(result.errors.length>0);
    assert.ok(!JSON.stringify(result).includes("fixture"));
  }
});
test("La compilación distingue servicios ausentes de credenciales parciales e inválidas",()=>{
 const base={...env,VITE_CULQI_PUBLIC_KEY:"",CULQI_SECRET_KEY:"",EINVOICE_ENCRYPTION_KEY:""};
 assert.equal(checkProduction(base,{build:true}).errors.length,0);
 assert.equal(checkProduction(base).errors.length,2);
 for(const extra of [{CULQI_SECRET_KEY:"sk_live_x"},{EINVOICE_ENCRYPTION_KEY:"error"}]) {
   assert.equal(checkProduction({...base,...extra},{build:true}).errors.length,0);
   assert.ok(checkProduction({...base,...extra}).errors.length);
 }
 for(const extra of [{VITE_SUPABASE_ANON_KEY:"sb_secret_x"},{SUPABASE_SERVICE_ROLE_KEY:""}])
   assert.ok(checkProduction({...base,...extra},{build:true}).errors.length);
});
import {projectConfig,projectOrigin,invoiceReady,paymentsReady} from "../../api/_runtimeConfig.js";
test("Vercel normaliza URL y separa cobros y facturación del inventario",()=>{
 const values={...env,VITE_SUPABASE_URL:' "https://test.supabase.co/" ',SUPABASE_URL:"https://test.supabase.co/rest/v1/",VITE_CULQI_PUBLIC_KEY:"pk_test_example",EINVOICE_ENCRYPTION_KEY_ID:"id inválido"};
 assert.equal(projectConfig(values).consistent,true);
 assert.equal(projectConfig(values).publicUrl,"https://test.supabase.co");
 assert.equal(paymentsReady(values),false);
 assert.equal(invoiceReady(values),false);
 assert.equal(checkProduction(values,{build:true}).errors.length,0);
 assert.equal(checkProduction(values).errors.length,2);
 for (const url of ["http://test.supabase.co","https://test.supabase.co/path","https://u:p@test.supabase.co","https://test.supabase.co/?q=x"]) assert.equal(projectOrigin(url),null);
});
test("Conflicto de proyectos mantiene bloqueada la conexión privada",async()=>{
 const values={...env,VITE_SUPABASE_URL:"https://ovotyjuhvwvfmbifzvtn.supabase.co",SUPABASE_URL:"https://otro.supabase.co"};
 assert.equal(projectConfig(values).consistent,false);
 assert.equal(checkProduction(values,{build:true}).errors.length,0);
 assert.ok(checkProduction(values,{build:true}).warnings.some(m=>m.includes("API privada bloqueada")));
 assert.ok(checkProduction(values).errors.length);
 const prev={...process.env};
 try {
   Object.assign(process.env,values);
   const {supabaseAdmin}=await import("../../api/_supabaseAdmin.js");
   assert.throws(()=>supabaseAdmin(),{code:"VF_URL"});
 } finally {process.env=prev;}
});
test("Las claves privadas copiadas con espacios o comillas conservan su valor",()=>{
 const copy={...env,SUPABASE_SERVICE_ROLE_KEY:'"sb_secret_fixture"',EINVOICE_ENCRYPTION_KEY:' "'+env.EINVOICE_ENCRYPTION_KEY+'" ',EINVOICE_ENCRYPTION_KEY_ID:' k1 '};
 assert.equal(invoiceReady(copy),true);
 assert.deepEqual(checkProduction(copy).errors,[]);
});
test("FE01 reconoce el mismo proyecto en formatos alternativos y conserva su origen HTTPS",()=>{
 const ref="abcdefghijklmnopqrst";
 const url="https://"+ref+".supabase.co";
 for(const server of [undefined,ref,ref+".supabase.co","https://supabase.com/dashboard/project/"+ref+"/settings/api",url+"/functions/v1/",url+"/rest/v1"]){
  const config=projectConfig({VITE_SUPABASE_URL:url,SUPABASE_URL:server});
  assert.equal(config.consistent,true);
  assert.equal(config.serverUrl,url);
 }
 for(const server of ["https://supabase.com/dashboard/project/"+ref+"x","https://supabase.com.invalid/dashboard/project/"+ref,"http://"+ref+".supabase.co","https://otro.supabase.co","https://usuario@"+ref+".supabase.co/functions/v1","postgres://local"]){
  assert.equal(projectConfig({VITE_SUPABASE_URL:url,SUPABASE_URL:server}).consistent,false);
 }
});
