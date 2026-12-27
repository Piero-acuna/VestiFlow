import {createHash} from "node:crypto";
import {readFileSync,readdirSync,lstatSync,existsSync} from "node:fs";
import {join} from "node:path";

export const steps = ["lint","test:api","test:ui","test:startup","test:browser","test:db"];
export const proof = "release/verification.json";
export const version = JSON.parse(readFileSync("package.json")).version;
export const productionRecord = ".release/production.json";
export function fingerprint(root=".") {
  const hash=createHash("sha256");
  function add(name) {
    const path=join(root,name);
    const stat=lstatSync(path);
    if (stat.isDirectory()) {
      for (const item of readdirSync(path).sort()) {
        if (name==="supabase" && [".temp",".branches"].includes(item)) continue;
        add(name+"/"+item);
      }
    } else if (stat.isFile()) {
      const bytes=readFileSync(path);
      hash.update(JSON.stringify([name,bytes.length])).update(bytes);
    } else throw new Error("El paquete debe contener archivos normales.");
  }
  for (const name of readdirSync(root).sort()) {
    if (["api","public","scripts","src","supabase","tests"].includes(name) ||
        /\.(?:json|jsx?|mjs|cjs|html|css|tsx?)$/.test(name) || name===".npmrc") add(name);
  }
  return hash.digest("hex");
}
export function matches(report, digest) {
  return report?.schema===1 && report.version===version && report.sha256===digest &&
    report.status==="passed" && report.production==="pending" &&
    steps.every(name=>report.results?.[name]?.passed===true) &&
    ["test:api","test:ui","test:browser","test:db"].every(name=>Number.isSafeInteger(report.results[name].count)&&report.results[name].count>0);
}
export function verified(digest) {
  try { return existsSync(proof) && matches(JSON.parse(readFileSync(proof)),digest); }
  catch { return false; }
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
  if(name==="test:db") result.count=Number(output.match(/Restauración local verificada\. Tablas comparadas\s+(\d+)/)?.[1]||0);
  if (result.count===0) result.passed=false;
  return result;
}
