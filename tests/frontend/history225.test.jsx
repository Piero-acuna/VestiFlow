import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {historyPage} from "../../src/hooks/useHistoryPages";
import {matchesGarmentSearch} from "../../src/utils/apparel";

test("Historial usa fechas, empresa y tipo en la vista segura y completa el ticket en el corte",async()=>{
 const calls=[];
 const rows=Array.from({length:105},(_,id)=>({id,ticket_id:id>=99 ? "sale" : null}));
 globalThis.__fakeSupabase={from(source){
   assert.equal(source,"vf_read_transactions");
   let batch=rows;
   return {
    select(){return this;},
    eq(k,v){calls.push([k,v]);if(k==="ticket_id")batch=rows.filter(x=>x.ticket_id===v);return this;},
    order(){return this;},gte(k,v){calls.push([k,v]);return this;},lte(k,v){calls.push([k,v]);return this;},
    range(a,b){return {data:batch.slice(a,b+1)};}
   };
 }};
 const first=await historyPage("transactions","c","2026-01-01","2026-01-31","venta",0);
 assert.equal(first.more,true);
 assert.deepEqual(calls,[["company_id","c"],["date","2026-01-01"],["date","2026-01-31"],["type","venta"],["company_id","c"],["date","2026-01-01"],["date","2026-01-31"],["ticket_id","sale"]]);
 assert.equal(first.rows.length,105);
 assert.equal(new Set(first.rows.map(r=>r.id)).size,105);
 const last=await historyPage("transactions","c",null,null,"",100);
 assert.equal(last.more,false);
 assert.equal(last.rows.length,5);
});
test("El buscador combina talla, color, SKU, marca y código de barras",()=>{
 const row={name:"Blusa",size:"M",color:"Ámbar",sku:"B01",barcode:"823476",brand:"Luna"};
 assert.ok(matchesGarmentSearch(row,"blusa m ambar b01 8234 luna"));
 assert.equal(matchesGarmentSearch(row,"blusa l"),false);
});
test("Las páginas conservan el filtro al avanzar y usan únicamente los ajustes de inventario",async()=>{
 const calls=[];
 globalThis.__fakeSupabase={from(source){
  assert.equal(source,"vf_read_product_history");
  return {select(){return this;},eq(k,v){calls.push([k,v]);return this;},
   in(k,v){calls.push([k,v]);return this;},order(){return this;},
   range(a,b){calls.push([a,b]);return {data:[]};}};
 }};
 const page=await historyPage("product_history","c",null,null,"",500);
 assert.deepEqual(calls,[["company_id","c"],["action",["Ajuste +","Ajuste -"]],[500,600]]);
 assert.equal(page.more,false);
});
