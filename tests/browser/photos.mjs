// Fotos sintéticas. Sin cuentas, tráfico externo ni fotografías de clientes.
import {build} from "vite";
import {resolve} from "node:path";
import {writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import {startServer} from "./server.mjs";
const dir=resolve("node_modules/.cache/vf-photos");
await build({configFile:false,publicDir:false,logLevel:"error",build:{outDir:dir,emptyOutDir:true,
  rollupOptions:{input:resolve("src/utils/imageUpload.js"),preserveEntrySignatures:"strict",output:{entryFileNames:"codec.js"}}}});
writeFileSync(resolve(dir,"index.html"),"<!DOCTYPE html><title>Fotos</title>");
const server=await startServer({port:4633,vercelJson:"vercel.json",publicDir:dir});
let browser;
try{
  browser=await puppeteer.launch({executablePath:await chromium.executablePath(),headless:"shell",
    args:["--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--ignore-certificate-errors"]});
  const page=await browser.newPage();
  let workers=0;
  page.on("workercreated",()=>workers++);
  await page.goto("https://localhost:4633");
  const results=await page.evaluate(async()=>{
    const {compressImage}=await import("/codec.js");
    const items=[];
    const canvas=document.createElement("canvas");
    const ctx=canvas.getContext("2d");
    let seed=9;
    const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)>>>16)/65536;
    for(const [w,h,noise] of [[2400,3200,20],[3200,2400,70],[1800,1800,150]]){
      canvas.width=w;canvas.height=h;
      const data=ctx.createImageData(w,h);
      for(let i=0;i<w*h;i++){
        const x=i%w,y=Math.floor(i/w);
        const v=(rand()-.5)*noise+((x+y)%27<12?20:0)+Math.sin(x/80+y/120)*36;
        data.data[4*i]=155+v;data.data[4*i+1]=80+v;data.data[4*i+2]=101+v;data.data[4*i+3]=255;
      }
      ctx.putImageData(data,0,0);
      const jpeg=q=>new Promise(r=>canvas.toBlob(r,"image/jpeg",q));
      const file=await jpeg(.94);
      const image=await createImageBitmap(file);
      canvas.width=Math.round(1000*w/Math.max(w,h));canvas.height=Math.round(1000*h/Math.max(w,h));
      ctx.drawImage(image,0,0,canvas.width,canvas.height);image.close();
      const before=await jpeg(.82);
      const [a,b]=await Promise.all([compressImage(file),compressImage(file)]);
      const small=await createImageBitmap(a.thumb),final=await createImageBitmap(a.blob);
      items.push({w,h,original:file.size,jpeg:before.size,optimized:a.blob.size,type:a.blob.type,
        width:final.width,height:final.height,thumb:Math.max(small.width,small.height),shared:a===b});
      small.close();final.close();
    }
    canvas.width=60;canvas.height=80;
    const png=await new Promise(r=>canvas.toBlob(r));
    const worker=window.Worker;
    window.Worker=undefined;
    const small=await compressImage(png);
    window.Worker=worker;
    const transparent=await createImageBitmap(small.blob);
    ctx.drawImage(transparent,0,0);
    const white=ctx.getImageData(10,10,1,1).data[0];
    return {items,white,size:[transparent.width,transparent.height]};
  });
  console.log(JSON.stringify({...results,workers}));
  assert.equal(workers,1);
  for(const o of results.items){
    assert.equal(o.type,"image/webp");
    assert.ok(o.shared && o.thumb===144 && Math.max(o.width,o.height)<=960 && Math.abs(o.width/o.height-o.w/o.h)<.01);
  }
  assert.ok(results.white>245);assert.deepEqual(results.size,[60,80]);
  assert.ok(results.items.reduce((s,i)=>s+i.optimized-i.jpeg,0)<0);
}finally{await browser?.close();server.close();}
