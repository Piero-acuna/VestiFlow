import {projectConfig,paymentsReady,invoiceReady} from "../api/_runtimeConfig.js";
import {build} from "vite";
import {mkdirSync,writeFileSync} from "node:fs";
import {inventory,digest,version,checkDeploy,productionRecord} from "./evidence.mjs";
import {checkProduction} from "./production-config.mjs";
const production=process.env.VERCEL_ENV==="production" || process.argv.includes("--production");
if (!production) {
  await build();
} else {
  const record={version,tests:false,configuration:false,build:false};
  mkdirSync(".release",{recursive:true});
  try {
    const files=inventory(".",true);
    record.sha256=digest(files);
    const changes=checkDeploy(files);
    record.tests=changes.length===0;
    for(const key of Object.keys(process.env)) if(key.startsWith("VITE_VERCEL_")) delete process.env[key];
    const {errors,warnings}=checkProduction(process.env,{build:true});
    const project=projectConfig(process.env);
    record.configuration=errors.length===0;
    record.services={privateApi:project.consistent && record.configuration,
      payments:project.consistent && paymentsReady(process.env),
      invoicing:project.consistent && invoiceReady(process.env)};
    record.errors=errors;
    record.warnings=warnings;
    for(const message of changes.slice(0,12)) console.error("VF-05 paquete ·",message);
    for(const message of errors) console.error("VF-05 configuración ·",message);
    for(const message of warnings) console.warn("VF-05 aviso ·",message);
    if(record.tests && record.configuration) {
      process.env.VITE_SUPABASE_URL=project.publicUrl;
      process.env.VITE_SUPABASE_ANON_KEY=process.env.VITE_SUPABASE_ANON_KEY.trim();
      if (!record.services.payments) process.env.VITE_CULQI_PUBLIC_KEY="";
      await build({envDir:false});
      record.build=digest(inventory(".",true))===record.sha256;
    }
  } catch {
    console.error("No se pudo completar la compilación de producción.");
  } finally {
    record.finished=new Date().toISOString();
    const safe=JSON.stringify(record);
    writeFileSync(productionRecord,safe+"\n");
    console.log("VF-05",version,"pruebas",record.tests,"configuración",record.configuration,"compilación",record.build);
    if(!record.build) process.exitCode=1;
  }
}
