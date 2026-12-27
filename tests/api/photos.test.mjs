import test from "node:test";
import assert from "node:assert/strict";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mkdtemp,rm,readFile,writeFile} from "node:fs/promises";
import {backup,verify} from "../../scripts/photo-copy.mjs";
const png=await readFile("public/icon-192.png");
function store(n=1) {
  return {
    async list(folder,{offset,limit}) {
      return {data:folder?Array.from({length:n},(_,i)=>({name:i+".png",id:String(i)})).slice(offset,offset+limit):[{name:"empresa",id:null}]};
    },
    async download(){return {data:new Blob([png])};}
  };
}
test("Copia y recuperación local de fotos paginadas sin sobrescribir archivos",async t=>{
  const root=await mkdtemp(join(tmpdir(),"vf-photo-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,"backup"),out=join(root,"salida");
  assert.equal(await backup(store(101),dir,"test"),101);
  assert.equal(await verify(dir,out),101);
  assert.deepEqual(await readFile(join(out,"empresa/100.png")),png);
  await assert.rejects(verify(dir,out));
  await writeFile(join(dir,"0.bin"),"cambio");
  await assert.rejects(verify(dir));
});
test("Rechaza descargas fallidas, rutas no válidas y copias vacías o cambiantes",async t=>{
  const root=await mkdtemp(join(tmpdir(),"vf-photo-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let i=0, calls=0;
  for(const b of [store(0),{...store(),download:async()=>({error:true})},{list:async()=>({data:[{name:"../x",id:null}]})},{...store(),list:async (...args)=>store(calls++<2?1:2).list(...args)}]){
    await assert.rejects(backup(b,join(root,"test"+i++),"test"));
  }
});
