import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {subscribeToCollection} from "../../src/services/firestore/shared";
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function mock(rows){
 const reads=[];
 const db={
   from(table){reads.push(table);return {
     select(){return this;},eq(key,value){assert.equal(key,"company_id");assert.equal(value,"c");return this;},
     order(){return this;},in(key,ids){assert.equal(key,"id");return {data:rows.filter(row=>ids.includes(row.id))};},range(a,b){return {data:rows.slice(a,b+1)};}
   };},
   channel(){return {on(_,params,notify){db.table=params.table;db.notify=notify;return this;},subscribe(){return this;}};},
   removeChannel(){},
 };
 globalThis.__fakeSupabase=db;
 return {db,reads};
}
test("La lectura protegida pagina el catálogo sin incorporar costos enviados por eventos",async()=>{
 const rows=Array.from({length:1001},(_,id)=>({id,cost:null}));
 const {db,reads}=mock(rows);
 const results=[];
 const stop=subscribeToCollection("c","products",data=>results.push(data));
 try{
   await pause(10);
   assert.deepEqual(reads,Array(3).fill("vf_read_products"));
   assert.equal(results[0].length,1001);
   assert.equal(db.table,"products");
   rows[0].stock=9;
   for(let i=0;i<5;i++)db.notify({eventType:"UPDATE",new:{id:0,cost:555}});
   await pause(240);
   assert.equal(results.length,2);
   assert.equal(reads.length,4);
   assert.equal(results[1][0].stock,9);
   assert.equal(results[1][0].cost,null);
 }finally{stop();}
});
test("Las colecciones financieras consultan la vista y escuchan la tabla correspondiente",async()=>{
 for(const name of ["warehouseProducts","transactions","supplierSales","productHistory","suppliers","assortedLots","assortedLotItems"]){
  const {db,reads}=mock([]);
  const stop=subscribeToCollection("c",name,()=>{});
  const table=name.replace(/[A-Z]/g,c=>"_"+c.toLowerCase());
  assert.equal(db.table,table);
  assert.deepEqual(reads,["vf_read_"+table]);
  stop();
 }
});

test("Stock de almacén pagina, elimina por id y vuelve a consultar al reconectar",async()=>{
 const rows=Array.from({length:1002},(_,id)=>({id}));
 const {db,reads}=mock(rows);
 let result;
 const stop=subscribeToCollection("c","warehouseStock",data=>{result=data;});
 try{
  await pause(20);
  assert.equal(result.length,1002);
  rows.shift();
  db.notify({eventType:"DELETE",old:{id:0}});
  await pause(240);
  assert.equal(result.length,1001);
  assert.equal(reads.length,4);
  window.dispatchEvent(new Event("online"));
  await pause(20);
  assert.equal(reads.length,7);
 } finally {stop();}
 window.dispatchEvent(new Event("online"));
 assert.equal(reads.length,7);
});
