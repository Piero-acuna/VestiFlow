import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { apparelTemplate, catalogRows, parseApparelImportRows } from "../../src/utils/importApparel";
import { readExcelRows } from "../../src/utils/importExcel";
const locations=[{id:"A",name:"Estante A"},{id:"B",name:"Estante B"}];
const item = {id:"P",name:"Polo",baseName:"Polo",sku:"001-M-AZU",barcode:"000123",size:"M",color:"Azul",price:95,unitPrice:95,cost:36,stock:7,photos:["https://example.org/foto.jpg"]};
async function excel(rows,mask=false) {
  const sheet=XLSX.utils.json_to_sheet(rows);
  if(mask)sheet.A2={t:"n",v:123,z:"000000"};
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,sheet,"Datos");
  return readExcelRows({arrayBuffer:async()=>XLSX.write(wb,{type:"array",bookType:"xlsx"})});
}
test("Las dos plantillas se leen en XLSX y rechazan un destino equivocado",async()=>{
  for (const destination of ["piso","almacen"]) {
    const {examples}=apparelTemplate(destination,locations);
    const data=await excel(examples);
    const parsed=parseApparelImportRows(data,{locations,destination});
    assert.ok(parsed.every(r=>r.ok));
    assert.equal(parsed[0].values.barcode,"00012345");
    assert.ok(parseApparelImportRows(data,{locations,destination:destination==="piso"?"almacen":"piso"}).every(r=>!r.ok));
  }
});
test("Almacén conserva dos ubicaciones con un único SKU, costo y fotos",async()=>{
  const rows=catalogRows([item],{destination:"almacen",canViewFinance:true,locations,stockByProduct:{P:[{locationId:"A",qty:3},{locationId:"B",qty:5}]}});
  const parsed=parseApparelImportRows(await excel(rows),{destination:"almacen",locations});
  assert.equal(parsed.length,1);
  const v=parsed[0].values;
  assert.deepEqual([v.stock,v.sku,v.barcode,v.cost,v.photos],[8,item.sku,item.barcode,36,item.photos]);
  assert.deepEqual(v.locations.map(p=>p.qty),[3,5]);
});
test("Tienda separa reservas y oculta costos sin permiso",async()=>{
  const [row]=catalogRows([item],{destination:"piso",held:{P:2}});
  assert.equal(row.Disponible,5);
  assert.equal(row.Stock,7);
  assert.ok(!("Costo" in row));
  assert.ok(!("Ubicación (solo Almacén)" in row));
  const [r]=parseApparelImportRows(await excel([row]),{destination:"piso"});
  assert.equal(r.values.sku,item.sku);
});
test("Respeta máscaras numéricas de Excel y evita códigos duplicados",async()=>{
  const data=await excel([{"Código de barras":123,Nombre:"Casaca","Precio de Venta":55}],true);
  assert.equal(data[0]["Código de barras"],"000123");
  const [r]=parseApparelImportRows(data,{destination:"piso",products:[item]});
  assert.match(r.error,/barras repetido/);
});
