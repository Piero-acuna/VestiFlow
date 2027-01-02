import "./setup.mjs";
import test,{afterEach} from "node:test";
import assert from "node:assert/strict";
import {render,screen,fireEvent,cleanup,waitFor} from "@testing-library/react";
import {Promos} from "../../src/ops/Retail";
import {availability,campaignWindow} from "../../src/ops/promoTime";
afterEach(()=>{cleanup();delete globalThis.__fakeSupabase;});
test("Horarios de Lima incluyen el último minuto completo y se vuelve a cotizar solo al cruzar el límite",()=>{
 const d={start:"2027-01-02",end:"2027-01-02",startHour:"22:00",endHour:"23:59"};
 const list=[{state:"active",id:"oferta",data:d}];
 assert.equal(campaignWindow(list,new Date("2027-01-03T02:59:59Z")),"");
 assert.equal(campaignWindow(list,new Date("2027-01-03T03:00:00Z")),"oferta");
 assert.equal(availability(d,"active",new Date("2027-01-03T04:59:59Z")),"En horario");
 assert.equal(campaignWindow(list,new Date("2027-01-03T05:00:00Z")),"");
});
test("Dos variantes, simulación sin ventas y finalizadas solo bajo demanda",async()=>{
 const calls=[];
 globalThis.__fakeSupabase={rpc:async(_,p)=>{
   calls.push(p);
   return {data:p.p_action==="read"?{records:[{id:"old",state:"expired",data:{name:"Antigua",mode:"percent",value:10}}]}:{gross:120,total:40,promo:"Dúo",discount:80}};
 }};
 const ctx={company:"demo",revision:1,list:()=>[{id:"x",state:"active",used:2,data:{mode:"combo",limit:5,name:"Dúo",start:"2000-01-01",end:"2099-12-31"}}]};
 render(<Promos ctx={ctx} products={[{id:"a",name:"Vestido"},{id:"b",name:"Blusa"}]}/>);
 assert.equal(calls.length,0);
 screen.getByText(/Usos disponibles 3 de 5/);
 fireEvent.change(screen.getByLabelText(/Prenda de prueba 1/),{target:{value:"a"}});
 fireEvent.click(screen.getByText("+ Agregar otra prenda"));
 fireEvent.change(screen.getByLabelText(/Prenda de prueba 2/),{target:{value:"b"}});
 fireEvent.change(screen.getByLabelText(/Unidades de prueba 2/),{target:{value:"2"}});
 await waitFor(()=>assert.equal(calls.length,1));
 assert.equal(calls[0].p_action,"quote");
 assert.deepEqual(calls[0].p_data.cart,[{id:"a",qty:2},{id:"b",qty:2}]);
 await screen.findByText(/Ahorras/);
 fireEvent.click(screen.getByText("Finalizadas"));
 await screen.findByText("Antigua");
 assert.equal(calls[1].p_data.scope,"past_promos");
});
