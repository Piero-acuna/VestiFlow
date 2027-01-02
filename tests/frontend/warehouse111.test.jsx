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
test("SKU existente con otro nombre se selecciona sin duplicar",()=>{
 open([{id:"x",name:"Otro nombre",sku:"ves-m-neg",stock:4}]);
 assert.ok(screen.getByDisplayValue("Otro nombre"));
 assert.equal(screen.queryByText("Nueva Prenda"),null);
});
test("Sin permiso de creación no se ofrece el alta",()=>{
 open([],false);
 assert.equal(screen.queryByText("Nueva Prenda"),null);
});
