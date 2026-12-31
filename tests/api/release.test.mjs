import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {matches,version,steps,fingerprint,summary} from "../../scripts/evidence.mjs";

test("VF-05 exige los controles de la misma versión y contenido",()=>{
  const root=mkdtempSync(join(tmpdir(),"vf-release-"));
  try {
    writeFileSync(join(root,"index.html"),"original");
    const sha256=fingerprint(root);
    const report={schema:1,version,sha256,status:"passed",production:"pending",results:Object.fromEntries(steps.map(k=>[k,k==="test:db"?{passed:true,count:43,recovery:true}:{passed:true,count:1}]))};
    assert.ok(matches(report,sha256));
    assert.ok(!matches({...report,version:"old"},sha256));
    writeFileSync(join(root,"index.html"),"edited");
    assert.ok(!matches(report,fingerprint(root)));
    delete report.results["test:db"];
    assert.ok(!matches(report,sha256));
  } finally {rmSync(root,{recursive:true,force:true});}
});
test("VF-05 descarta registros crudos, omisiones y pruebas incompletas",()=>{
  const output="dato-privado\nℹ pass 5\nℹ pass 7\n";
  assert.deepEqual(summary("test:ui",output,true),{passed:true,count:12});
  assert.equal(summary("test:ui",output+"ℹ skipped 1",true).passed,false);
  assert.equal(summary("test:api",output,false).passed,false);
  assert.equal(summary("test:db","",true).passed,false);
  assert.equal(summary("test:browser","══ RESUMEN E2E: 2/2 OK",true).passed,false);
});
import {inventory,digest,inspectDeploy} from "../../scripts/evidence.mjs";
test("VF-05 conserva la verificación tras cambiar el fin de línea y señala código distinto",()=>{
  const root=mkdtempSync(join(tmpdir(),"vf-check-"));
  try {
    const file=join(root,"index.html");
    writeFileSync(file,"prueba\n");
    const files=inventory(root,true);
    const report={schema:1,version,sha256:fingerprint(root),status:"passed",production:"pending",results:Object.fromEntries(steps.map(k=>[k,k==="test:db"?{passed:true,count:43,recovery:true}:{passed:true,count:1}])),deploy:{files,sha256:digest(files)}};
    writeFileSync(file,"prueba\r\n");
    writeFileSync(join(root,".npmrc"),"audit=false");
    assert.deepEqual(inspectDeploy(inventory(root,true),report),[]);
    writeFileSync(file,"cambio");
    assert.deepEqual(inspectDeploy(inventory(root,true),report),["Cambió index.html"]);
    assert.ok(inspectDeploy(files,null).length);
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("VF-RECUPERACION exige la prueba privada y acepta tablas adicionales",()=>{
 const marker="VF-RECUPERACION OK 0075\n";
 const line="Restauración local verificada. Tablas comparadas ";
 assert.equal(summary("test:db",line+43,true).passed,false);
 assert.equal(summary("test:db",marker+line+41,true).passed,false);
 assert.equal(summary("test:db",marker+line+43,false).passed,false);
 assert.equal(summary("test:db",marker+line+44,true).passed,true);
});
