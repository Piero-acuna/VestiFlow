import {getSellablePresentations} from "../utils/packaging";
import {lineLimit} from "../utils/availability";
import {newRequestId} from "../utils/requestId";
import {supabase} from "../lib/supabaseClient";

export function cartStore(company,user) {
  const key = "vf.cart.1."+company+"."+user;
  function read() {
    try {
      const raw=localStorage.getItem(key);
      if (!raw) return null;
      const record=JSON.parse(raw);
      if (!Array.isArray(record.lines)) throw new Error();
      if (!record.request && Date.now()-record.time>8*3600000) return null;
      return record;
    } catch { return {blocked:true}; }
  }
  function save(cart,hold,request=null) {
    if (!company || !user) throw new Error("Vuelve a iniciar sesión.");
    const current=read();
    if (current?.request || current?.blocked) throw new Error("Revisa la venta pendiente antes de continuar.");
    if (!cart.length) {localStorage.removeItem(key);return;}
    const lines=cart.map(({id,presentationId,qty})=>({id,presentationId,qty}));
    const entry={lines,time:Date.now(),hold:hold||null,request};
    localStorage.setItem(key,JSON.stringify(entry));
    return entry;
  }
  function finish(request,keep=false) {
    const current=read();
    if (!request || current?.request!==request) return;
    if (keep) localStorage.setItem(key,JSON.stringify({...current,request:null,time:Date.now()}));
    else localStorage.removeItem(key);
  }
  async function resolve(request) {
    const rpc=supabase.rpc("vf_resolver_venta",{p_company:company,p_request:request});
    const {data,error}=await timedRequest(rpc);
    if (error || !["confirmed","closed"].includes(data)) throw new Error("No pudimos verificar la venta. Vuelve a intentarlo sin repetir el cobro.");
    finish(request,data==="closed");
    return data;
  }
  async function begin(cart,hold) {
    const claim=()=>save(cart,hold,newRequestId());
    if (!navigator.locks?.request) return claim();
    return navigator.locks.request(key,{ifAvailable:true},lock=>{
      if (!lock) throw new Error("Hay una venta en otra pestaña. Verifica su estado.");
      return claim();
    });
  }
  return {key,read,save,finish,resolve,begin};
}

export function rebuildCart(lines,products) {
  const catalog=new Map(products.map(p=>[p.id,p]));
  const result=[];
  for (const line of lines) {
    const p=catalog.get(line?.id);
    if (!p) continue;
    const pres=getSellablePresentations(p).find(x=>x.id===line.presentationId);
    if (!pres || !(Number(pres.multiplier)>0)) continue;
    const maximum=lineLimit(result,p.id,pres.id,p.stock,Number(pres.multiplier),p.unitType);
    const qty=Math.min(Number(line.qty),maximum);
    if (!Number.isFinite(qty) || qty<=0 || (p.unitType!=="peso" && !Number.isInteger(qty))) continue;
    result.push({id:p.id,name:p.name,sku:p.sku,description:p.description,photos:p.photos||[],
      stock:p.stock,unitType:p.unitType||"unidad",presentationId:pres.id,presentationName:pres.name,
      multiplier:Number(pres.multiplier),price:Number(pres.price),qty});
  }
  return result;
}

export async function timedRequest(rpc,ms=20000) {
  let timer;
  const controller=new AbortController();
  const operation=rpc.abortSignal ? rpc.abortSignal(controller.signal) : rpc;
  const timeout=new Promise((_,reject)=>{
    timer=setTimeout(()=>{
      reject(new Error("Tiempo de espera agotado. Verifica la operación antes de repetirla."));
      controller.abort();
    },ms);
  });
  try {return await Promise.race([operation,timeout]);}
  finally {clearTimeout(timer);}
}
