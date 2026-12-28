import {useEffect, useRef, useState} from "react";
import {supabase, rowsToCamel, subscribeToChannel, uniqueChannelName} from "../services/firestore/shared";
import {dateWindow} from "../utils/historyFilter";

const size = 100;
const localDate = d => d && [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
const empty = {transactions:[],product_history:[],warehouse_movements:[]};

export async function historyPage(table, companyId, from, to, kind, offset) {
  const source = table === "warehouse_movements" ? table : "vf_read_" + table;
  const query = () => supabase.from(source).select("*").eq("company_id",companyId);
  let q = query();
  if (from) q = q.gte("date",from);
  if (to) q = q.lte("date",to);
  if (table === "product_history") q = q.in("action",["Ajuste +","Ajuste -"]);
  if (table === "transactions" && kind) q = q.eq("type",kind);
  const {data,error} = await q.order("created_at",{ascending:false}).order("id").range(offset,offset+size);
  if (error) throw error;
  const rows = data.slice(0,size);
  const more = data.length > size;
  // El cursor cuenta solo las filas de la página. Completar la venta para reimprimirla.
  if (more && table === "transactions") {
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

export function useHistoryPages(companyId, filters, canWarehouse, canViewFinance) {
  const [from,to] = dateWindow(filters).map(localDate);
  const kind = ["compra","venta","devolucion_cliente"].includes(filters.kind) ? filters.kind : "";
  const warehouse = canWarehouse && (!filters.source || filters.source === "Almacén") && !kind;
  const inventory = filters.source !== "Almacén";
  const adjustments = inventory && filters.source !== "Proveedores" && !kind;
  const key = JSON.stringify([companyId,from,to,warehouse,inventory,adjustments,kind,canViewFinance]);
  const [state,set] = useState(null);
  const load = useRef(null);
  useEffect(()=>{
    const tables = [];
    if (inventory) tables.push("transactions");
    if (adjustments) tables.push("product_history");
    if (warehouse) tables.push("warehouse_movements");
    let revision=0, timer, busy=false, disposed=false;
    let snapshot = empty;
    let offsets = {};
    async function request(reset) {
      if (disposed || (busy && !reset)) return;
      busy=true;
      const token=++revision;
      if (reset) {snapshot=empty; offsets={};}
      const pending=tables.filter(t=>offsets[t] !== null);
      set({key,...snapshot,loading:true,more:true});
      try {
        const pages=await Promise.all(pending.map(t=>historyPage(t,companyId,from,to,kind,offsets[t] || 0)));
        if (revision!==token) return;
        snapshot={...snapshot};
        pending.forEach((t,i)=>{
          const page=pages[i];
          const byId=new Map(snapshot[t].map(r=>[r.id,r]));
          for (const row of page.rows) byId.set(row.id,row);
          snapshot[t]=[...byId.values()];
          offsets[t]=page.more ? (offsets[t] || 0)+size : null;
        });
        set({key,...snapshot,more:tables.some(t=>offsets[t]!==null)});
      } catch {
        if (revision===token) set({key,...snapshot,error:true,more:true});
      } finally {
        if (revision===token) busy=false;
      }
    }
    load.current=()=>request(false);
    const refetch=()=>{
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
    request(true);
    const stop=tables.length ? subscribeToChannel({buildChannel,refetch}) : null;
    return ()=>{disposed=true;revision++;load.current=null;clearTimeout(timer);stop?.();};
  },[key,companyId,from,to,kind,warehouse,inventory,adjustments]);
  return {...(state?.key===key ? state : {...empty,loading:true}),loadMore:()=>load.current?.()};
}
