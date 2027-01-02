import {useEffect,useState} from "react";
import {supabase,rowsToCamel} from "../../services/firestore/shared";

const PAGE=25;
export default function PurchasePage({companyId,supplierId,children,initialRows=[]}){
  const [page,setPage]=useState(0);
  const [date,setDate]=useState("");
  const [revision,reload]=useState(0);
  const [result,setResult]=useState(null);
  const key=JSON.stringify([companyId,supplierId,date,page,revision]);
  useEffect(()=>{
    if(!companyId) return;
    let active=true;
    const controller=new AbortController();
    async function load(){
      try{
        let q=supabase.from("vf_read_transactions")
          .select("id,date,time,product,sku,qty,unit_cost,total,target,location_name,description,supplier,payment_method,extra_cost,extra_cost_type,note")
          .eq("company_id",companyId).eq("type","compra");
        if(supplierId) q=q.eq("supplier_id",supplierId);
        if(date) q=q.eq("date",date);
        const {data,error}=await q.order("created_at",{ascending:false}).order("id")
          .range(page*PAGE,page*PAGE+PAGE).abortSignal(controller.signal);
        if(error) throw error;
        if(active) setResult({key,rows:rowsToCamel(data.slice(0,PAGE)),more:data.length>PAGE});
      }catch{
        if(active) setResult({key,error:true});
      }
    }
    load();
    return ()=>{active=false;controller.abort();};
  },[companyId,supplierId,date,page,revision,key]);
  if(!companyId) return children(initialRows);
  const busy=result?.key!==key;
  return <>
    <div className="flex flex-wrap items-center gap-3 mb-3 text-xs text-slate-300">
      <label>Fecha <input type="date" value={date} className="rounded-lg bg-slate-900 p-2" onChange={e=>{setPage(0);setDate(e.target.value);}}/></label>
      {date && <button onClick={()=>{setPage(0);setDate("");}}>Todas las fechas</button>}
      <button className="text-amber-300" disabled={busy} onClick={()=>reload(x=>x+1)}>{result?.error?"Reintentar":"Actualizar"}</button>
      <button disabled={!page||busy} className="disabled:opacity-40" onClick={()=>setPage(p=>p-1)}>Anterior</button>
      <span>Página {page+1}</span>
      <button disabled={!result?.more||busy} className="disabled:opacity-40" onClick={()=>setPage(p=>p+1)}>Siguiente</button>
    </div>
    {busy ? <p role="status">Cargando compras…</p> : result.error ? <p role="alert">No se pudieron cargar las compras.</p> :
      !result.rows.length && (date||page) ? <p>Sin compras para esta consulta.</p> : children(result.rows)}
  </>;
}
