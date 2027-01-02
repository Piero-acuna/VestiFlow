import {limaDay} from "../utils/historyRetention";
import {useEffect, useRef, useState, useMemo} from "react";
import {supabase, rowsToCamel, subscribeToChannel, uniqueChannelName} from "../services/firestore/shared";
import {blankFilters,dateWindow} from "../utils/historyFilter";

const size = 100;
const localDate = d => d && [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
const empty = {supplier_sales:[],transactions:[],product_history:[],warehouse_movements:[]};

export async function historyPage(table, companyId, from, to, kind, offset, garment="", productIds=[], {signal,productId}={}) {
  const source = table === "warehouse_movements" ? table : "vf_read_" + table;
  const query = () => {
    let q=supabase.from(source).select("*").eq("company_id",companyId);
    if (from) q=q.gte("date",from);
    if (to) q=q.lte("date",to);
    if (signal) q=q.abortSignal(signal);
    return q;
  };
  let q = query();
  if(garment){
    if(table==="product_history"){
      if(!productIds.length) return {rows:[],more:false};
      q=q.in("product_id",productIds);
    }else{
      const literal=garment.replace(/[\\%_]/g,"\\$&").replaceAll("*","_");
      q=q.ilike(table==="warehouse_movements"?"product_name":"product","%"+literal+"%");
    }
  }

  if (productId) q=q.eq("product_id",productId);
  else if (table === "product_history") q = q.in("action",["Ajuste +","Ajuste -"]);
  if (table === "transactions" && kind) q = q.eq("type",kind);
  const {data,error} = await q.order("created_at",{ascending:false}).order("id").range(offset,offset+size);
  if (error) throw error;
  const rows = data.slice(0,size);
  const more = data.length > size;
  // El cursor cuenta solo las filas de la página. Completar la venta para reimprimirla.
  if(garment && table==="transactions"){
    // Incluir las demás líneas del ticket para reimpresión. La tabla filtra por prenda.
    const ids=[...new Set(rows.map(r=>r.ticket_id).filter(Boolean))];
    for(let i=0;i<ids.length;i+=50){
      for(let start=0;;start+=size){
        const result=await query().in("ticket_id",ids.slice(i,i+50)).order("id").range(start,start+size-1);
        if(result.error) throw result.error;
        rows.push(...result.data);
        if(result.data.length<size) break;
      }
    }
  }else if (more && table === "transactions") {
    const ticket = rows.at(-1).ticket_id;
    if (ticket && ticket === data[size].ticket_id) {
      for (let start=0;;start+=size) {
        const result = await query().eq("ticket_id",ticket).order("id").range(start,start+size-1);
        if (result.error) throw result.error;
        rows.push(...result.data);
        if (result.data.length < size) break;
      }
    }
  }
  return {rows:rowsToCamel([...new Map(rows.map(r=>[r.id,r])).values()]),more};
}

export function historyBounds(filters,today){
  const [from,to]=dateWindow(filters,new Date(today+"T12:00:00")).map(localDate);
  // Un periodo ausente o desconocido nunca habilita por sí solo el historial completo.
  if(!from && !to && !filters.garment?.trim()) return {from:today.slice(0,8)+"01",to:today};
  return {from,to};
}

export function useHistoryPages(companyId, input, canWarehouse, canViewFinance, products=[], {suppliers=false,productId=null}={}) {
  const filters={...blankFilters,...input};
  const [today,setToday]=useState(()=>limaDay(new Date()));
  useEffect(()=>{
    const check=()=>setToday(limaDay(new Date()));
    const timer=setInterval(check,60000);
    window.addEventListener("focus",check);
    return ()=>{clearInterval(timer);window.removeEventListener("focus",check);};
  },[]);
  const {from,to}=historyBounds(filters,today);
  const garment=(filters.garment || "").trim();
  const ids=useMemo(()=>garment && filters.source!=="Almacén" ? products.filter(p=>p.name?.toLowerCase().includes(garment.toLowerCase())).map(p=>p.id).join(",") : "",[products,garment,filters.source]);
  const kind = ["compra","venta","devolucion_cliente"].includes(filters.kind) ? filters.kind : "";
  const supplier = suppliers && (!filters.source || filters.source==="Proveedores") && !kind;
  const warehouse = canWarehouse && (!filters.source || filters.source === "Almacén") && !kind;
  const inventory = !productId && filters.source !== "Almacén";
  const adjustments = Boolean(productId) || (inventory && filters.source !== "Proveedores" && !kind);
  const key = JSON.stringify([companyId,from,to,warehouse,inventory,adjustments,kind,canViewFinance,garment,ids,supplier,productId]);
  const [state,set] = useState(null);
  const load = useRef(null);
  useEffect(()=>{
    const tables = [];
    if (supplier) tables.push("supplier_sales");
    if (inventory) tables.push("transactions");
    if (adjustments) tables.push("product_history");
    if (warehouse) tables.push("warehouse_movements");
    const requests=tables.flatMap(table=>{
      if(table!=="product_history" || !garment) return [{table,id:table}];
      const matches=ids?ids.split(","):[];
      return Array.from({length:Math.ceil(matches.length/80)},(_,i)=>({
        table,id:table+i,products:matches.slice(i*80,i*80+80)
      }));
    });
    let controller, revision=0, timer, busy=false, disposed=false;
    let snapshot = empty;
    let offsets = {};
    async function request(reset) {
      if (disposed || (busy && !reset)) return;
      controller?.abort();
      controller=new AbortController();
      const {signal}=controller;
      busy=true;
      const token=++revision;
      if (reset) {snapshot=empty; offsets={};}
      // Una página por fuente, incluso cuando una búsqueda coincide con muchos lotes de IDs.
      const pending=[];
      for(const t of requests){
        if(offsets[t.id]!==null && !pending.some(item=>item.table===t.table)) pending.push(t);
      }
      set({key,...snapshot,loading:true,more:true});
      try {
        const pages=await Promise.all(pending.map(t=>
          historyPage(t.table,companyId,from,to,kind,offsets[t.id] || 0,garment,t.products,{signal,productId})));
        if (revision!==token) return;
        snapshot={...snapshot};
        pending.forEach(({table:t,id},i)=>{
          const page=pages[i];
          const byId=new Map(snapshot[t].map(r=>[r.id,r]));
          for (const row of page.rows) byId.set(row.id,row);
          snapshot[t]=[...byId.values()];
          offsets[id]=page.more ? (offsets[id] || 0)+size : null;
        });
        set({key,...snapshot,more:requests.some(t=>offsets[t.id]!==null)});
      } catch {
        if (revision===token) set({key,...snapshot,error:true,more:true});
      } finally {
        if (revision===token) busy=false;
      }
    }
    load.current=()=>request(false);
    const refetch=event=>{
      // Un UPDATE puede sacar de la ventana una fila que ya se ve.
      if(event?.eventType==="INSERT"){
        const row=event.new;
        if(row?.date && ((from && row.date<from) || (to && row.date>to))) return;
        if(productId && row?.product_id && row.product_id!==productId) return;
      }
      clearTimeout(timer);
      timer=setTimeout(()=>request(true),250);
    };
    function buildChannel() {
      const channel=supabase.channel(uniqueChannelName("history:"+companyId));
      for(const table of tables) channel.on("postgres_changes",{event:"*",schema:"public",table,filter:"company_id=eq."+companyId},refetch);
      let subscribed=false;
      return channel.subscribe(status=>{
        if (status!=="SUBSCRIBED") return;
        if (subscribed) refetch();
        subscribed=true;
      });
    }
    let stop;
    request(true);
    if(tables.length) stop=subscribeToChannel({buildChannel,refetch});
    return ()=>{disposed=true;revision++;controller?.abort();load.current=null;clearTimeout(timer);stop?.();};
  },[key,companyId,from,to,kind,warehouse,inventory,adjustments,garment,ids,supplier,productId]);
  return {from,to,...(state?.key===key ? state : {...empty,loading:true}),loadMore:()=>load.current?.()};
}
