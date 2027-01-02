import "./setup.mjs";
import test,{afterEach} from "node:test";
import assert from "node:assert/strict";
import {render,screen,fireEvent,cleanup,waitFor} from "@testing-library/react";
import SuppliersModule from "../../src/modules/SuppliersModule";
import PurchasePage from "../../src/components/suppliers/PurchasePage";
import {buildVariantIndex} from "../../src/utils/apparel";
afterEach(()=>{cleanup();delete globalThis.__auth;delete globalThis.__fakeSupabase;});

test("Buscar devolución, separar homónimos, ignorar inactivos y separar importes",()=>{
 globalThis.__auth={companyCurrency:{currencySymbol:"S/"}};
 const suppliers=["a","b","c"].map(id=>({id,name:"Textil",contact:id,status:id==="c"?"Inactivo":"Activo"}));
 const sales=["Entregado","Pendiente","Cancelado"].map((status,i)=>({status,product:"Polo",id:status,supplierId:"a",supplier:"Textil",qty:1,total:[12,23,44][i]}));
 render(<SuppliersModule companyId="prueba" canManageSuppliers canViewFinance suppliers={suppliers} products={[{id:"a",name:"Vestido",stock:5}]} supplierSales={sales} warehouseStock={[]} warehouseProducts={[]} warehouseLocations={[]}/>);
 fireEvent.click(screen.getByRole("button",{name:/Devolución/}));
 fireEvent.change(screen.getByPlaceholderText(/Buscar por nombre/),{target:{value:"Vest"}});
 screen.getByText("Vestido");
 assert.deepEqual(screen.getAllByRole("option",{name:/Textil/}).map(el=>el.value),["a","b"]);
 assert.match(screen.getByText("Importe entregado").parentElement.textContent,/12\.00/);
 assert.match(screen.getByText("Importe pendiente").parentElement.textContent,/23\.00/);
 assert.match(screen.getByText("Importe cancelado").parentElement.textContent,/44\.00/);
});

test("Órdenes por proveedor y fecha, 25 visibles y una fila de control",async()=>{
 const reads=[];
 globalThis.__fakeSupabase={from(table){
   const req={table};
   return {select(){return this;},eq(k,v){req[k]=v;return this;},order(){return this;},
    range(start,end){Object.assign(req,{start,end});return this;},abortSignal(){
      reads.push(req);return {data:Array.from({length:req.start?1:26},(_,i)=>({id:i+req.start}))};
    }};
 }};
 render(<PurchasePage companyId="c" supplierId="s">{rows=><span>Inicio {rows[0].id} · {rows.length}</span>}</PurchasePage>);
 await screen.findByText("Inicio 0 · 25");
 fireEvent.click(screen.getByText("Siguiente"));
 await screen.findByText("Inicio 25 · 1");
 assert.equal(screen.getByText("Siguiente").disabled,true);
 fireEvent.change(screen.getByLabelText("Fecha"),{target:{value:"2027-01-02"}});
 await waitFor(()=>assert.deepEqual(reads.at(-1),{table:"vf_read_transactions",company_id:"c",supplier_id:"s",type:"compra",date:"2027-01-02",start:0,end:25}));
});
test("No unir prendas con códigos contradictorios",()=>{
 const p={id:"f",styleId:"s",name:"Polo",size:"M",color:"Gris",barcode:"12"};
 assert.equal(buildVariantIndex([p],[{...p,id:"w",barcode:"13"}],[]).length,2);
});
