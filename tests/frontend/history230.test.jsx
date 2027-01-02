import {blankFilters,filterHistory} from "../../src/utils/historyFilter";
import {historyBounds,historyPage} from "../../src/hooks/useHistoryPages";
import "./setup.mjs";
import test,{afterEach} from "node:test";
import assert from "node:assert/strict";
import {render,screen,fireEvent,cleanup} from "@testing-library/react";
import {movementTime,anniversary,limaDay,windowDates,readSales,salesCsv} from "../../src/utils/historyRetention";
import {availability,ruleMinimum} from "../../src/ops/promoTime";
import {Promos} from "../../src/ops/Retail";
import HistoryReminder from "../../src/components/HistoryReminder";
afterEach(()=>{cleanup();delete globalThis.__fakeSupabase;});
test("El aviso inicia al quinto mes en Lima y el sexto retira el movimiento, incluso a fin de mes",()=>{
  assert.equal(limaDay(new Date("2027-01-01T04:59:59Z")),"2026-12-31");
  assert.equal(anniversary("2026-08-31",6),"2027-02-28");
  assert.equal(anniversary("2023-08-31",6),"2024-02-29");
  assert.equal(windowDates("2027-02-28").from,"2026-09-01T00:00:00-05:00");
  assert.equal(windowDates("2027-02-27").from,"2026-08-28T00:00:00-05:00");
  assert.equal(windowDates("2027-02-28").until,"2026-10-01T00:00:00-05:00");
  assert.equal(windowDates("2026-12-28").until,"2026-07-29T00:00:00-05:00");
});
function client(rows,count=rows.length){
  return {from(){return {select(){return this;},eq(){return this;},gte(){return this;},lt(){return this;},in(){return this;},order(){return this;},
    range(a,b){return {data:rows.slice(a,b+1),count};}};}};
}
test("Descarga todas las páginas y rechaza resultados incompletos",async()=>{
  const rows=Array.from({length:1201},(_,id)=>({id,created_at:"2026-04-02T12:00:00Z",product:'=1+"prenda"'}));
  const out=await readSales(client(rows),"a","vf_read_transactions","a","b");
  assert.equal(out.length,1201);
  assert.ok(salesCsv(out).includes(`"'=1+""prenda"""`));
  await assert.rejects(readSales(client(rows,1205),"a","vf_read_transactions","a","b"));
});
test("El dueño ve la fecha de salida y el botón de descarga",async()=>{
  globalThis.__fakeSupabase=client([{created_at:"2026-08-31T16:00:00Z"}]);
  render(<HistoryReminder company="a" />);
  assert.ok(await screen.findByText(/28\/02\/2027/));
  assert.ok(screen.getByText("Descargar movimientos CSV"));
});
test("2×1 y 3×2 respetan el horario peruano y el mínimo real",()=>{
  const d={mode:"2x1",qty:"1",start:"2026-12-28",end:"2026-12-29",startHour:"23:45",endHour:"23:59"};
  assert.equal(ruleMinimum(d),2);
  assert.equal(ruleMinimum({...d,mode:"3x2"}),3);
  assert.equal(availability(d,"active",new Date("2026-12-29T03:55Z")),"Comienza a las 23:45");
  assert.equal(availability(d,"active",new Date("2026-12-29T04:46Z")),"En horario");
});
test("Crear 2×1 sin límites ocultos y probar el descuento sin venta",async()=>{
  const saved=globalThis.FormData;
  try{
    globalThis.FormData=window.FormData;
    let payload;
    globalThis.__fakeSupabase={rpc:async(name,params)=>{
      assert.equal(params.p_action,"quote");
      return {data:{promo:"Ejemplo",gross:100,discount:50,total:50}};
    }};
    render(<Promos ctx={{company:"a",list:()=>[],send:(action,b)=>{payload=b;return false;}}}
      products={[{id:"p",name:"Polo",sku:"123"}]}/>);
    fireEvent.change(screen.getByLabelText(/Regla/),{target:{value:"2x1"}});
    assert.ok(screen.getByText(/Lleva 2/));
    fireEvent.submit(screen.getByText("Activar promoción").closest("form"));
    assert.equal(payload.qty,2);
    assert.equal(payload.idle,undefined);
    assert.equal(payload.startHour,undefined);
    fireEvent.change(screen.getByLabelText(/Prenda de prueba/),{target:{value:"p"}});
    assert.ok(await screen.findByText(/Ahorras S\/ 50.00/));
  }finally{globalThis.FormData=saved;}
});
test("Buscar por fecha recupera un día antiguo o un intervalo, sin corte semestral",()=>{
  const today="2026-12-28";
  const rows=[{date:"2024-02-28"},{date:"2024-02-29"},{date:"2024-03-01"}];
  for(const field of ["from","to"]){
    const filters={...blankFilters,period:"Personalizado",[field]:"2024-02-29"};
    assert.deepEqual(historyBounds(filters,today),{from:"2024-02-29",to:"2024-02-29"});
    assert.deepEqual(filterHistory(rows,filters),[rows[1]]);
  }
  const range={...blankFilters,period:"Personalizado",from:"2024-02-28",to:"2024-02-29"};
  assert.deepEqual(filterHistory(rows,range),rows.slice(0,2));
  assert.deepEqual(historyBounds(range,today),{from:range.from,to:range.to});
});
test("El cambio de mes en Lima reinicia todas las fuentes y la búsqueda vacía",async()=>{
  const seen=[];
  globalThis.__fakeSupabase={from(table){return {
    select(){return this;},eq(){return this;},order(){return this;},in(){return this;},
    gte(column,date){seen.push([table,column,date]);return this;},
    lte(column,date){assert.equal(date,"2027-01-01");return this;},
    range(){return {data:[]};}
  };}};
  const today=limaDay(new Date("2027-01-01T05:00:00Z"));
  const {from,to}=historyBounds(blankFilters,today);
  assert.equal(from,"2027-01-01");
  for(const table of ["transactions","product_history","warehouse_movements"]){
    await historyPage(table,"empresa",from,to,"",0);
  }
  assert.deepEqual(seen,["vf_read_transactions","vf_read_product_history","warehouse_movements"].map(t=>[t,"date",from]));
  assert.deepEqual(historyBounds({...blankFilters,period:"Personalizado",garment:" "},"2024-02-29"),{from:"2024-02-01",to:"2024-02-29"});
});
test("El nombre consulta otras fechas en servidor y recupera las líneas del ticket",async()=>{
  const filters={...blankFilters,period:"Personalizado",garment:"polo"};
  const rows=[{id:"1",product:"Polo azul",ticket_id:"t",date:"2024-01-03"},{id:"2",product:"Falda",ticket_id:"t",date:"2024-01-03"}];
  assert.deepEqual(historyBounds(filters,"2027-01-01"),{from:null,to:null});
  globalThis.__fakeSupabase={from(){let batch;return {
    select(){return this;},eq(k,v){assert.equal(v,"empresa");return this;},order(){return this;},
    ilike(k,v){assert.equal(k,"product");assert.equal(v,"%polo%");batch=rows.slice(0,1);return this;},
    in(k,v){assert.equal(k,"ticket_id");assert.deepEqual(v,["t"]);batch=rows;return this;},
    range(){return {data:batch};}
  };}};
  const page=await historyPage("transactions","empresa",null,null,"",0,"polo");
  assert.equal(page.rows.length,2);
  assert.equal(filterHistory(page.rows,filters).length,1);
  assert.equal(filterHistory(page.rows,blankFilters,new Date(2027,0,1)).length,0);
  assert.equal(filterHistory(page.rows,{...filters,from:"2024-01-04"}).length,0);
});
test("La hora registrada tiene prioridad y la de respaldo se convierte a Lima",()=>{
  assert.equal(movementTime({time:"14:35:20"}),"14:35");
  assert.equal(movementTime({createdAt:"2027-01-01T04:59:00Z"}),"23:59");
  assert.equal(movementTime({}),"");
  assert.ok(salesCsv([{created_at:"2027-01-01T05:00:00Z"}]).includes('"00:00"'));
});
import HistoryFilters from "../../src/components/HistoryFilters";
test("La pantalla cambia a consulta histórica y vuelve al mes actual al limpiar",()=>{
  let filters=blankFilters;
  function view(){
    return <HistoryFilters rows={[]} filters={filters} count={0} labels={{}} onChange={next=>{filters=next;}}/>;
  }
  const ui=render(view());
  assert.equal(screen.getByText("Este mes").getAttribute("aria-pressed"),"true");
  fireEvent.click(screen.getByText("Buscar por fecha o prenda"));
  ui.rerender(view());
  fireEvent.change(screen.getByLabelText("Nombre de la prenda"),{target:{value:"Vestido"}});
  assert.equal(filters.garment,"");
  fireEvent.click(screen.getByText("Buscar"));
  assert.equal(filters.garment,"Vestido");
  assert.deepEqual(historyBounds(filters,"2026-12-28"),{from:null,to:null});
  fireEvent.click(screen.getByText("Limpiar filtros"));
  assert.deepEqual(historyBounds(filters,"2026-12-28"),{from:"2026-12-01",to:"2026-12-28"});
});

test("La oferta solo identifica la prenda con descuento y conserva la reserva",async()=>{
 const {saleLabels,linePromotion}=await import("../../src/utils/historyFilter");
 const raw={type:"venta",hasPromotion:true,promotionName:"Oferta",discountAmount:0,isReservation:true};
 assert.deepEqual(saleLabels(raw),["Reserva"]);
 assert.deepEqual(saleLabels({...raw,discountAmount:50}),["Promoción · Oferta","Reserva"]);
 assert.equal(linePromotion(raw),"");
 assert.equal(filterHistory([{raw}],{search:"Oferta"}).length,0);
 assert.equal(salesCsv([{type:"venta",created_at:"2027-01-02T03:14:00Z",discount_amount:0,promotion_name:"Oferta"}]).includes("Oferta"),false);
});
test("Hora de devolución en Lima, sin restar dos veces ni alterar horas elegidas",()=>{
 const row={type:"devolucion_cliente",date:"2027-01-01",createdAt:"2027-01-02T03:14:00Z"};
 assert.equal(movementTime({...row,time:"03:14"}),"22:14");
 assert.equal(movementTime({...row,time:"22:14"}),"22:14");
 assert.equal(movementTime({...row,time:"10:30"}),"10:30");
 assert.equal(movementTime({...row,type:"compra",time:"03:14"}),"03:14");
});
