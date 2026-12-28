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
 for(const extra of [{CULQI_SECRET_KEY:"sk_live_x"},{EINVOICE_ENCRYPTION_KEY:"error"},{VITE_SUPABASE_ANON_KEY:"sb_secret_x"},{SUPABASE_SERVICE_ROLE_KEY:""}])
   assert.ok(checkProduction({...base,...extra},{build:true}).errors.length);
});
