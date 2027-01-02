import "./setup.mjs";
import test,{afterEach} from "node:test";
import assert from "node:assert/strict";
import {render,screen,fireEvent,cleanup,waitFor} from "@testing-library/react";
import MovimientoTab from "../../src/components/warehouse/MovimientoTab";
const wh={id:"w",name:"Vestido · M · Negro",sku:"VES-M-NEG",styleId:"style",baseName:"Vestido",size:"M",color:"Negro",unitPrice:95,cost:27,barcode:"12345",packQty:1,packName:"Prenda"};
afterEach(()=>{cleanup();delete globalThis.__auth;delete globalThis.__svc;});
function open(storeProducts=[],canCreate=true){
 globalThis.__auth={companyCurrency:{currencySymbol:"S/"}};
 render(<MovimientoTab companyId="c" userName="Ana" locations={[{id:"l",name:"Zona B"}]} warehouseProducts={[wh]} storeProducts={storeProducts}
 stockByProduct={{w:[{locationId:"l",qty:7}]}} canCreate={canCreate} canViewFinance/>);
 fireEvent.click(screen.getByText("Enviar a Tienda"));
 fireEvent.change(screen.getByPlaceholderText("Buscar por nombre o SKU…"),{target:{value:"VES"}});
 fireEvent.click(screen.getByRole("button",{name:/Vestido/}));
}
test("Nueva Prenda crea sin unidades y conserva el traslado para confirmación",async()=>{
 let payload;const sends=[];
 globalThis.__svc={createGarment:async(_,data)=>{payload=data;return {createdRows:[{id:"dest",name:wh.name,sku:wh.sku}]};},
 sendWarehouseToInventory:async(_,data)=>sends.push(data)};
 open();
 fireEvent.change(screen.getByRole("combobox"),{target:{value:"l"}});
 fireEvent.change(screen.getByPlaceholderText("Ej: 3"),{target:{value:"2"}});
 fireEvent.click(screen.getByText("Nueva Prenda"));
 assert.ok(screen.getByRole("dialog",{name:"Nueva Prenda"}));
 assert.ok(screen.getByDisplayValue("95"));
 assert.ok(screen.getByDisplayValue("VES-M-NEG").disabled);
 fireEvent.click(screen.getByText("Cancelar"));
 assert.equal(payload,undefined);
 fireEvent.click(screen.getByText("Nueva Prenda"));
 fireEvent.click(screen.getByText("Guardar Prenda"));
 await waitFor(()=>assert.ok(!screen.queryByRole("dialog")));
 assert.equal(payload.destination,"piso");
 assert.equal(payload.styleId,wh.styleId);
 assert.equal(payload.registerAsPurchase,false);
 assert.deepEqual(payload.variants.map(x=>[x.sku,x.barcode,x.qty,x.size,x.color]),[[wh.sku,wh.barcode,0,"M","Negro"]]);
 assert.equal(sends.length,0);
 fireEvent.click(screen.getByRole("button",{name:/Registrar Enviar/}));
 await waitFor(()=>assert.equal(sends.length,1));
 assert.equal(sends[0].storeProductId,"dest");
 assert.equal(sends[0].locationId,"l");
 assert.equal(sends[0].packCount,2);
});
test("SKU ocupado por otro modelo propone uno libre",()=>{
 open([{id:"x",name:"Otro nombre",sku:"ves-m-neg",stock:4}]);
 assert.equal(screen.queryByDisplayValue("Otro nombre"),null);
 fireEvent.click(screen.getByText("Nueva Prenda"));
 assert.ok(screen.getByDisplayValue("001"));
});
test("Códigos contradictorios no se vinculan ni crean duplicados",()=>{
 open([{...wh,id:"x",barcode:"56789"}]);
 assert.ok(screen.getByRole("alert"));
 assert.equal(screen.queryByText("Nueva Prenda"),null);
});
test("Se elige una variante compatible y se conserva la solicitud al reintentar",async()=>{
 const attempts=[];
 globalThis.__svc={sendWarehouseToInventory:async(_,data)=>{attempts.push(data.requestId);if(attempts.length===1) throw new Error("Sin conexión");}};
 open([{...wh,id:"x",stock:0}]);
 fireEvent.change(screen.getByRole("combobox"),{target:{value:"l"}});
 fireEvent.change(screen.getByPlaceholderText("Ej: 3"),{target:{value:"2"}});
 const send=screen.getByRole("button",{name:/Registrar Enviar/});
 fireEvent.click(send);
 await waitFor(()=>assert.equal(send.disabled,false));
 fireEvent.click(send);
 await waitFor(()=>assert.equal(attempts.length,2));
 assert.ok(attempts[0]);
 assert.equal(attempts[0],attempts[1]);
 assert.equal(screen.queryByText("Nueva Prenda"),null);
});
test("Sin permiso de creación no se ofrece el alta",()=>{
 open([],false);
 assert.equal(screen.queryByText("Nueva Prenda"),null);
});
