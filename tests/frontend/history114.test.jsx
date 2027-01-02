import HistoryReminder from "../../src/components/HistoryReminder";
import "./setup.mjs";
import test,{afterEach} from "node:test";
import assert from "node:assert/strict";
import {cleanup,renderHook,act,waitFor,render,screen,fireEvent} from "@testing-library/react";
import {useHistoryPages} from "../../src/hooks/useHistoryPages";
import {blankFilters} from "../../src/utils/historyFilter";
import {movementLabel,limaDay} from "../../src/utils/historyRetention";
import {subscribeToCollection} from "../../src/services/firestore/shared";
import HistorySearch from "../../src/components/HistorySearch";

afterEach(()=>{cleanup();delete globalThis.__fakeSupabase;});
function trace(){
  const reads=[];
  globalThis.__fakeSupabase={
    channel(){return {on(){return this;},subscribe(){return this;}};},removeChannel(){},
    from(table){
      const q={table};
      return {
        select(cols){q.cols=cols;return this;},eq(k,v){q[k]=v;return this;},order(){return this;},
        abortSignal(signal){q.signal=signal;return this;},in(k,v){q[k]=v;return this;},
        gte(k,v){assert.equal(k,"date");q.from=v;return this;},lte(k,v){assert.equal(k,"date");q.to=v;return this;},
        ilike(k,v){q[k]=v;return this;},
        range(a,b){reads.push({...q,a,b});return {data:[]};}
      };
    }
  };
  return reads;
}
test("Todas las fuentes reciben límites en servidor y los cambios cancelan la consulta anterior",async()=>{
  const reads=trace();
  const products=Array.from({length:121},(_,id)=>({id:String(id),name:"Polo"}));
  const {result,rerender}=renderHook(f=>useHistoryPages("c",f,true,true,products,{suppliers:true}),{initialProps:blankFilters});
  await waitFor(()=>assert.ok(!result.current.loading));
  const today=limaDay(new Date());
  assert.equal(reads.length,4);
  for(const r of reads){
    assert.equal(r.from,today.slice(0,8)+"01");assert.equal(r.to,today);
    assert.equal(r.company_id,"c");assert.equal(r.b,100);
  }
  rerender({...blankFilters,period:"Personalizado",garment:"pOLo"});
  await waitFor(()=>assert.ok(result.current.more));
  assert.ok(reads[0].signal.aborted);
  assert.equal(reads.length,8);
  assert.equal(reads.find(r=>r.table==="vf_read_supplier_sales" && !r.from).product,"%pOLo%");
  assert.equal(reads.find(r=>r.product_id).product_id.length,80);
  await act(async()=>result.current.loadMore());
  assert.equal(reads.length,9);assert.equal(reads.at(-1).product_id.length,41);
  assert.ok(!result.current.more);
});
test("Ficha de prenda carga solo su ID y todas sus acciones en la fecha elegida",async()=>{
  const reads=trace();
  const {result}=renderHook(()=>useHistoryPages("c",{period:"Personalizado",to:"2024-02-29"},false,false,[],{productId:"id1"}));
  await waitFor(()=>assert.ok(!result.current.loading));
  assert.equal(reads.length,1);
  assert.equal(reads[0].product_id,"id1");assert.equal(reads[0].action,undefined);
  assert.equal(reads[0].from,"2024-02-29");assert.equal(reads[0].to,"2024-02-29");
});
test("Las alertas solo solicitan pendientes y no traen importes ni historiales de proveedores",async()=>{
  const reads=trace();
  const stop=subscribeToCollection("c","pendingSupplierSales",()=>{});
  try {
    await waitFor(()=>assert.equal(reads.length,1));
    assert.equal(reads[0].table,"vf_read_supplier_sales");
    assert.equal(reads[0].status,"Pendiente");assert.equal(reads[0].cols,"id,status,product,supplier,created_at");
  } finally {stop();}
});
test("El rango invertido y el formulario vacío no envían consultas",()=>{
  const calls=[];
  render(<HistorySearch filters={blankFilters} onApply={v=>calls.push(v)}/>);
  const submit=screen.getByText("Buscar");
  assert.ok(submit.disabled);
  fireEvent.change(screen.getByLabelText("Desde"),{target:{value:"2025-03-02"}});
  fireEvent.change(screen.getByLabelText("Hasta"),{target:{value:"2025-03-01"}});
  assert.ok(submit.disabled);assert.ok(screen.getByRole("alert"));assert.equal(calls.length,0);
});
test("La etiqueta usa la fecha comercial y la hora local de Lima incluso al cruzar el año",()=>{
  assert.equal(movementLabel({created_at:"2027-01-01T04:59:59Z"}),"31/12/2026 · 23:59");
  assert.equal(movementLabel({date:"2026-12-28",time:"14:32:12"}),"28/12/2026 · 14:32");
});
test("El acceso al CSV de seis meses no consulta el archivo al abrir Movimientos",()=>{
  const reads=trace();
  render(<HistoryReminder company="c" advanced showAlways/>);
  assert.ok(screen.getByText("Descargar movimientos CSV"));
  assert.equal(reads.length,0);
});
