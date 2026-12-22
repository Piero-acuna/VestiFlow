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
