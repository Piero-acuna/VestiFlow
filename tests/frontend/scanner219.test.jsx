import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import JsBarcode from "jsbarcode";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { makeFastBarcodeReader } from "../../src/utils/fastBarcode";
import BarcodeScanner from "../../src/components/BarcodeScanner";
test("Lector rápido reconoce Code 128 normal e invertido y descarta un cuadro vacío",()=>{
  const obj={};
  JsBarcode(obj,"00012345",{format:"CODE128"});
  const bits="0".repeat(20)+obj.encodings.map(x=>x.data).join("")+"0".repeat(20);
  const scan=makeFastBarcodeReader();
  for (const sequence of [bits,bits.split("").reverse().join(""),"0".repeat(bits.length)]) {
    const line=Array.from(sequence,b=>Array(12).fill(b==="1"?0:255)).flat();
    const ctx={getImageData:()=>({data:Uint8Array.from([...line,...line,...line])})};
    assert.equal(scan(ctx,sequence.length*3,100),sequence.includes("1")?"00012345":"");
  }
});
test("Entrada manual del escáner mantiene ceros, exige confirmación y solo devuelve el código",()=>{
  const canvas=window.HTMLCanvasElement.prototype;
  const original=canvas.getContext;
  canvas.getContext=()=>({});
  try {
    const results=[];
    render(<BarcodeScanner onDetected={code=>results.push(code)} onClose={()=>{}}/>);
    fireEvent.change(screen.getByLabelText("Código de barras manual"),{target:{value:"00012345"}});
    assert.deepEqual(results,[]);
    fireEvent.click(screen.getByText("OK"));
    assert.deepEqual(results,["00012345"]);
  } finally { cleanup();canvas.getContext=original; }
});
test("La linterna solo se ofrece con soporte y la cámara se libera al cerrar",async()=>{
 const original=Object.getOwnPropertyDescriptor(navigator,"mediaDevices");
 const proto=window.HTMLVideoElement.prototype;
 const canvas=window.HTMLCanvasElement.prototype;
 const context=canvas.getContext;
 let light=false,stopped=false;
 const track={
   getCapabilities:()=>({torch:true}),getSettings:()=>({torch:light}),
   applyConstraints:async({advanced})=>{light=advanced[0].torch;},
   addEventListener(){},stop(){stopped=true;}
 };
 Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:async()=>({
  getTracks:()=>[track],getVideoTracks:()=>[track],
 })}});
 canvas.getContext=()=>({drawImage(){}});
 proto.play=async function(){
   for (const [k,value] of Object.entries({readyState:3,paused:false,videoWidth:1080,videoHeight:1920}))
     Object.defineProperty(this,k,{configurable:true,value});
 };
 try {
   const app=render(<BarcodeScanner onDetected={()=>{}} onClose={()=>{}}/>);
   const button=await app.findByRole("button",{name:"Linterna"});
   fireEvent.click(button);
   await app.findByRole("button",{name:"Linterna",pressed:true});
   assert.ok(light);
   fireEvent.click(app.getByLabelText("Cerrar escáner"));
   assert.ok(stopped);
 } finally {
   cleanup();
   delete proto.play;
   canvas.getContext=context;
   if(original) Object.defineProperty(navigator,"mediaDevices",original);
   else delete navigator.mediaDevices;
 }
});
