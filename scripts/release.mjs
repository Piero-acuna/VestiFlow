import {mkdirSync,writeFileSync,renameSync,existsSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {digest,inventory,fingerprint,version,steps,summary,proof} from "./evidence.mjs";
const report={schema:1,version,production:"pending",status:"running",results:{},node:process.version};
mkdirSync("release",{recursive:true});
function save() {
  writeFileSync(proof+".tmp",JSON.stringify(report,null,2)+"\n");
  renameSync(proof+".tmp",proof);
}
save();
try {
  if ([".env",".env.local",".env.production",".env.production.local",".env.test",".env.test.local"].some(f=>existsSync(f))) {
    console.error("Ejecuta la verificación en una copia limpia sin archivos de entorno.");
    throw new Error();
  }
  report.sha256=fingerprint();
  const env={};
  for(const k of ["PATH","HOME","LANG","TMPDIR","USER","SHELL","SystemRoot"]) if(process.env[k]) env[k]=process.env[k];
  env.NO_COLOR="1";
  for(const name of steps) {
    const child=spawnSync("npm",["run",name],{env,encoding:"utf8",timeout:600000,maxBuffer:16*1024*1024});
    const result=summary(name,(child.stdout||"")+"\n"+(child.stderr||""), child.status===0);
    report.results[name]=result;
    save();
    console.log(name,result.passed?"OK":"REVISAR",result.count??"");
    if (!result.passed) {
      if(name==="test:db") console.error("VF-RECUPERACION: restauración sin validar. Publicación bloqueada.");
      console.error("Revisa el paso por separado en la copia de pruebas con npm run "+name);
      throw new Error();
    }
  }
  if(report.sha256!==fingerprint()) throw new Error();
  const files=inventory(".",true);
  report.deploy={files,sha256:digest(files)};
  report.status="passed";
} catch {
  report.status="failed";
  process.exitCode=1;
} finally {
  report.finished=new Date().toISOString();
  save();
  console.log("Verificación técnica",version,report.status,"· Configuración de producción pendiente");
}
