import "./setup.mjs";
import test,{afterEach} from "node:test";
import assert from "node:assert/strict";
import {render,screen,fireEvent,cleanup} from "@testing-library/react";
import {Promos} from "../../src/ops/Retail.jsx";
import {Checkout} from "../../src/ops/Pos.jsx";
afterEach(cleanup);
test("Campañas conserva el nombre y la acción de cada promoción",()=>{
 const promo={id:"promo1",state:"active",data:{name:"Moda de verano",mode:"percent",value:5,qty:1,start:"2020-01-01",end:"2099-01-01"}};
 let last;
 render(<Promos ctx={{list:()=>[promo],send:(...args)=>{last=args;}}} products={[]} />);
 assert.ok(screen.getByText("Moda de verano"));
 fireEvent.click(screen.getByText("Pausar"));
 assert.deepEqual(last,["toggle",{id:"promo1"}]);
});
test("Al cobrar solo se resta el adelanto real de la reserva",()=>{
 const hold={id:"h",state:"active",data:{product:"p",reference:"Ana",qty:1,paid:31}};
 render(<Checkout ctx={{list:()=>[hold]}} options={{id:"h"}} products={[{id:"p",name:"Vestido"}]} price={{quote:{total:90.25}}} payment="Efectivo"/>);
 assert.ok(screen.getByText("Por cobrar S/ 59.25"));
 assert.ok(!screen.queryByText(/Vale de cambio/i));
});
test("Venta normal sin selector de reservas ni cupón",()=>{
 const hold={id:"h",state:"active",data:{product:"p",reference:"Ana",qty:1,paid:31}};
 render(<Checkout ctx={{owner:true,list:()=>[hold]}} options={{}} price={{quote:{total:95}}} payment="Efectivo"/>);
 assert.ok(!screen.queryByText(/Aplicar reserva del carrito|Cupón|Sin reserva/i));
 assert.ok(screen.getByLabelText("Descuento manual %"));
 assert.ok(screen.getByText("Actualizar promociones"));
 assert.ok(screen.getByText("Por cobrar S/ 95.00"));
 assert.equal(screen.getAllByRole("combobox").length,1);
});
