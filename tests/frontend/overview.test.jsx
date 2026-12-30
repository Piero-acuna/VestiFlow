import test from "node:test";
import assert from "node:assert/strict";
import {warehouseSummary} from "../../src/utils/finance";
import {filterHistory,negativeFlow} from "../../src/utils/historyFilter";
import {quotePlan,PLAN_DAYS} from "../../src/config/pricing";

test("Planes mensuales con SUNAT opcional o incluida",()=>{
  assert.deepEqual([quotePlan("start").amount,quotePlan("start",true).amount,quotePlan("pro").amount,quotePlan("pro",true).amount,quotePlan("max").amount,PLAN_DAYS],[49,74,99,124,149,30]);
});
test("Almacén distingue costo y referencia, y cuenta cada ubicación una vez",()=>{
  const summary=warehouseSummary([{id:"a",cost:12,unitPrice:20},{id:"b"},{id:"c"}],
    {a:[{qty:"2",locationId:"1"},{qty:"3",locationId:"1"}],b:[{qty:1,locationId:"1"}]},[{id:"1"},{id:"2"}]);
  assert.deepEqual(summary,{value:60,reference:100,profit:null,margin:null,missing:1,unpriced:1,outCount:1,occupied:1,total:3,locations:2});
});
const now=new Date(2026,11,18,23,50);
const rows=["11/12/2026","12/12/2026","17/12/2026","2026-12-18"].map((date,i)=>({
 date,product:"Polo de algodón",type:"venta",source:"Inventario",paymentMethod:i===3?"Yape":"Efectivo",
 raw:{createdBy:"Ana"}
}));
test("Fechas locales y ambos extremos del rango",()=>{
  assert.equal(filterHistory(rows,{period:"Hoy"},now).length,1);
  assert.equal(filterHistory(rows,{period:"Ayer"},now)[0].date,"17/12/2026");
  assert.equal(filterHistory(rows,{period:"Últimos 7 días"},now).length,3);
  assert.equal(filterHistory(rows,{period:"Personalizado",from:"2026-12-12",to:"2026-12-17"}).length,2);
  assert.equal(filterHistory(rows,{period:"Personalizado",from:"2026-12-17",to:"2026-12-12"}).length,0);
});
test("Combina criterios de pago, personal, producto, operación y fuente",()=>{
  assert.deepEqual(filterHistory(rows,{search:"algodon",actor:"Ana",source:"Inventario",kind:"venta",method:"Yape"}),[rows[3]]);
  assert.equal(filterHistory(rows,{actor:"Luis"}).length,0);
  assert.equal(filterHistory(rows,{kind:"cancel"}).length,0);
  assert.equal(negativeFlow({type:"devolucion_cliente"}),true);
});
test("Resumen de almacén según precios registrados",()=>{
 const s=warehouseSummary([{id:"a",cost:41332,unitPrice:116366.60}],{a:[{qty:1}]},[]);
 assert.equal(s.profit,75034.60);
 assert.equal(s.margin.toFixed(2),"64.48");
 assert.equal(warehouseSummary([],{},[]).margin,null);
});

test("Se conserva cada nivel y su adicional hasta el inicio del siguiente",async()=>{
 const {planAt}=await import("../../src/config/pricing");
 const sub={periods:[{tier:"start",at:"2027-01-01T00:00Z",addon:true},{tier:"pro",at:"2027-01-31T00:00Z",addon:false}]};
 assert.equal(planAt(sub,Date.parse("2026-12-31")).pending.length,2);
 assert.equal(planAt(sub,Date.parse("2027-01-30T23:59Z")).amount,74);
 assert.equal(planAt(sub,Date.parse("2027-01-31")).sunat,false);
 assert.equal(planAt(sub,Date.parse("2027-01-31")).users,4);
});
import {catalogWarning} from "../../src/config/pricing";
test("Start 200, Pro 400 y cuatro usuarios, Max sin tope de variantes",()=>{
 const start=quotePlan("start"),pro=quotePlan("pro"),max=quotePlan("max");
 assert.deepEqual([start.users,pro.users,max.users],[2,4,10]);
 const rows=Array.from({length:400},(_,i)=>({sku:"SKU-"+i}));
 assert.equal(catalogWarning(start,[],[],rows.slice(0,200)),"");
 assert.match(catalogWarning(start,[],[],rows.slice(0,201)),/200/);
 assert.equal(catalogWarning(pro,rows,[],[{sku:"sku-1",destination:"almacen"}]),"");
 assert.match(catalogWarning(pro,rows,[],[{sku:"otra",destination:"almacen"}]),/400/);
 assert.equal(catalogWarning(max,rows,[],rows),"");
});
