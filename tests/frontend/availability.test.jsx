import test from "node:test";
import assert from "node:assert/strict";
import {sellableProducts, lineLimit} from "../../src/utils/availability.js";

test("el stock físico se conserva y solo se libera la reserva elegida",()=>{
  const catalog=[{id:"p",stock:4},{id:"q",stock:2}];
  const held={p:3,q:2};
  assert.deepEqual(sellableProducts(catalog,held).map(p=>p.stock),[1,0]);
  assert.deepEqual(sellableProducts(catalog,held,{product:"p",qty:2}).map(p=>p.stock),[3,0]);
  assert.equal(catalog[0].stock,4);
});
test("unidad y pack comparten el mismo límite disponible",()=>{
  const cart=[{id:"p",presentationId:"pack",multiplier:3,qty:1},{id:"p",presentationId:"unit",multiplier:1,qty:2}];
  assert.equal(lineLimit(cart,"p","unit",5,1,"unidad"),2);
  assert.equal(lineLimit(cart,"p","pack",5,3,"unidad"),1);
  assert.equal(lineLimit(cart,"q","unit",0.35,1,"peso"),0.35);
});
