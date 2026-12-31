import {createHash} from "node:crypto";
import {readFileSync,readdirSync,lstatSync,existsSync} from "node:fs";
import {join} from "node:path";

export const steps = ["lint","test:api","test:ui","test:startup","test:browser","test:db"];
export const proof = "release/verification.json";
export const version = JSON.parse(readFileSync("package.json")).version;
export const productionRecord = ".release/production.json";
export function inventory(root=".",deploy=false) {
  const files=Object.create(null);
  function add(name) {
    const path=join(root,name);
    const stat=lstatSync(path);
    if (stat.isDirectory()) {
      for (const item of readdirSync(path).sort()) {
        if (name==="supabase" && [".temp",".branches"].includes(item)) continue;
        add(name+"/"+item);
      }
    } else if (stat.isFile()) {
      const raw=readFileSync(path);
      const bytes=/\.(?:[cm]?[jt]sx?|css|html|json|webmanifest|svg|sql|sh|md)$/i.test(name)
        ? Buffer.from(raw.toString("utf8").replace(/\r\n/g,"\n")) : raw;
      files[name]=createHash("sha256").update(bytes).digest("hex");
    } else throw new Error("El paquete debe contener archivos normales.");
  }
  for (const name of readdirSync(root).sort()) {
    if (deploy && ["supabase","tests",".npmrc"].includes(name)) continue;
    if (["api","public","scripts","src","supabase","tests"].includes(name) ||
        /\.(?:json|jsx?|mjs|cjs|html|css|tsx?)$/.test(name) || name===".npmrc") add(name);
  }
  return files;
}
export function digest(files) {
  return createHash("sha256").update(JSON.stringify(Object.entries(files).sort(([a],[b])=>a<b?-1:a>b?1:0))).digest("hex");
}
export function fingerprint(root=".") {
  return digest(inventory(root));
}
export function matches(report, digest) {
  return report?.schema===1 && report.version===version && report.sha256===digest &&
    report.status==="passed" && report.production==="pending" &&
    steps.every(name=>report.results?.[name]?.passed===true) &&
    report.results["test:db"].recovery===true && report.results["test:db"].count>=43 &&
    ["test:api","test:ui","test:browser","test:db"].every(name=>Number.isSafeInteger(report.results[name].count)&&report.results[name].count>0);
}
export function inspectDeploy(files,report) {
  if (!report?.deploy || !matches(report,report.sha256) || !/^[a-f0-9]{64}$/.test(report.sha256) ||
      digest(report.deploy.files||{})!==report.deploy.sha256) return ["Registro incompleto o de otra versión en release/verification.json"];
  const expected=report.deploy.files, changes=[];
  for (const name of new Set([...Object.keys(expected),...Object.keys(files)])) {
    if(expected[name]===files[name]) continue;
    changes.push((!files[name]?"Falta ":!expected[name]?"Adicional ":"Cambió ")+name.replace(/[^a-zA-Z0-9_.\/-]/g,"_").slice(0,150));
  }
  return changes;
}
export function checkDeploy(files) {
  if(!existsSync(proof)) return ["Falta release/verification.json en la raíz del proyecto"];
  try {return inspectDeploy(files,JSON.parse(readFileSync(proof)));}
  catch {return ["No se pudo leer release/verification.json"];}
}
export function summary(name,output,ok) {
  const result={passed:ok};
  if (name==="test:api" || name==="test:ui") {
    result.count=[...output.matchAll(/^ℹ pass (\d+)/gm)].reduce((n,m)=>n+Number(m[1]),0);
    if (/^ℹ (?:skipped|cancelled|fail|todo) [1-9]/m.test(output)) result.passed=false;
  }
  if (name==="test:browser") {
    const runs=[...output.matchAll(/══ RESUMEN(?: E2E)?: (\d+)\/(\d+)(?: comprobaciones)? OK/g)];
    result.count=runs.reduce((n,m)=>n+Number(m[1]),0);
    if (runs.length!==2 || runs.some(m=>m[1]!==m[2] || m[1]==="0")) result.passed=false;
  }
  if(name==="test:db") {
    result.recovery=/^VF-RECUPERACION OK 0075$/m.test(output);
    result.count=Number(output.match(/Restauración local verificada\. Tablas comparadas\s+(\d+)/)?.[1]||0);
    if(!result.recovery || result.count<43) result.passed=false;
  }
  if (result.count===0) result.passed=false;
  return result;
}
