import {build} from "vite";
import {mkdirSync,writeFileSync} from "node:fs";
import {fingerprint,version,verified,productionRecord} from "./evidence.mjs";
import {checkProduction} from "./production-config.mjs";
const production=process.env.VERCEL_ENV==="production" || process.argv.includes("--production");
if (!production) {
  await build();
} else {
  const record={version,tests:false,configuration:false,build:false};
  mkdirSync(".release",{recursive:true});
  try {
    record.sha256=fingerprint();
    record.tests=verified(record.sha256);
    const {errors,warnings}=checkProduction(process.env);
    record.configuration=errors.length===0;
    record.errors=errors;
    record.warnings=warnings;
    if (!record.tests) console.error("Falta una verificación vigente del paquete. Ejecuta npm run test:release antes de publicar.");
    if(record.tests && record.configuration) {
      await build({envDir:false});
      record.build=fingerprint()===record.sha256;
    }
  } catch {
    console.error("No se pudo completar la compilación de producción.");
  } finally {
    record.finished=new Date().toISOString();
    const safe=JSON.stringify(record);
    writeFileSync(productionRecord,safe+"\n");
    console.log("VF-05",safe);
    if(!record.build) process.exitCode=1;
  }
}
