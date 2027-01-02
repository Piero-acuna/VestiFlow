import "./setup.mjs";
import test,{afterEach} from "node:test";
import assert from "node:assert/strict";
import {render,screen,fireEvent,cleanup,waitFor} from "@testing-library/react";
import WarehouseModule from "../../src/WarehouseModule";
import {Promos} from "../../src/ops/Retail";
import {availability} from "../../src/ops/promoTime";
import {saleLabels,filterHistory} from "../../src/utils/historyFilter";
afterEach(()=>{cleanup();delete globalThis.__fakeSupabase;delete globalThis.__auth;});

test("Almacén · pestañas, mes local, fecha y búsqueda de meses anteriores",async()=>{
 globalThis.__auth={companyCurrency:{currencySymbol:"S/"}};
 const calls=[];
 globalThis.__fakeSupabase={
  channel(){return {on(){return this;},subscribe(){return this;}};},removeChannel(){},
  from(table){
   const trace={table};
   return {abortSignal(){return this;},select(){return this;},eq(){return this;},order(){return this;},gte(k,v){trace.from=v;return this;},
    lte(k,v){trace.to=v;return this;},ilike(k,v){trace.search=v;return this;},
    range(){calls.push(trace);return {data:[{id:"1",product_name:"Vestido midi",qty:1,date:"2026-12-28",time:"12:30",type:"entrada"}]};}};
  }
 };
 render(<WarehouseModule companyId="a" canManage canViewFinance warehouseProducts={[{id:"p",name:"Vestido",sku:"V1",unitPrice:50,cost:20}]} locations={[{id:"l",name:"Zona A"}]} stock={[{id:"s",locationId:"l",productId:"p",qty:2}]}/>);
 assert.equal(screen.getByText("Variantes").nextElementSibling.textContent,"1");
 assert.ok(screen.getByText("1 variante"));
 for(const name of ["Mis variantes","Registrar movimiento","Mapa del almacén","Historial"])fireEvent.click(screen.getByRole("button",{name}));
 assert.ok(await screen.findByText("Vestido midi"));
 assert.equal(calls[0].table,"warehouse_movements");
 assert.match(calls[0].from,/-01$/);
 fireEvent.change(screen.getByLabelText("Desde"),{target:{value:"2026-12-28"}});
 fireEvent.click(screen.getByText("Buscar"));
 await waitFor(()=>assert.equal(calls.at(-1).to,"2026-12-28"));
 fireEvent.click(screen.getByText("Limpiar filtros"));
 fireEvent.change(screen.getByLabelText("Nombre de la prenda"),{target:{value:"Vestido"}});
 fireEvent.click(screen.getByText("Buscar"));
 await waitFor(()=>assert.equal(calls.at(-1).search,"%Vestido%"));
 assert.equal(calls.at(-1).from,undefined);
});
test("Vencidas fuera de la lista inicial y eliminación con confirmación",()=>{
 const data={start:"2001-01-01",end:"2001-01-02",name:"Azul",mode:"2x1",qty:2};
 const calls=[];
 render(<Promos ctx={{list:()=>[{id:"p",state:"paused",data}],send:(...args)=>calls.push(args)}} products={[]}/>);
 assert.equal(screen.queryByText("Azul"),null);
 fireEvent.click(screen.getByText("Finalizadas (1)"));
 assert.ok(screen.getByText("Azul"));
 assert.equal(screen.queryByText("Reactivar"),null);
 const confirm=window.confirm;
 try{
  const button=screen.getByRole("button",{name:"Eliminar promoción Azul"});
  window.confirm=()=>false;fireEvent.click(button);assert.equal(calls.length,0);
  window.confirm=()=>true;fireEvent.click(button);
  assert.deepEqual(calls,[["remove_promo",{id:"p"}]]);
 }finally{window.confirm=confirm;}
 assert.equal(availability({...data,endHour:"11:00"},"active",new Date("2001-01-01T17:00Z")),"Fuera de horario");
 assert.equal(availability({...data,endHour:"11:00"},"active",new Date("2001-01-02T17:00Z")),"Finalizada");
});
test("Reserva sin adelanto y oferta simultáneas, descuento manual y venta común",()=>{
 const raw={type:"venta",isReservation:true,hasPromotion:true,promotionName:"Verano"};
 assert.deepEqual(saleLabels(raw),["Promoción · Verano","Reserva"]);
 for(const search of ["reserva","promocion","verano"])assert.equal(filterHistory([{raw}],{search}).length,1);
 assert.deepEqual(saleLabels({type:"venta",promotionName:"Manual",hasPromotion:false}),["Descuento manual"]);
 assert.deepEqual(saleLabels({type:"venta",client:"Ana",paymentMethod:"Efectivo"}),[]);
});
