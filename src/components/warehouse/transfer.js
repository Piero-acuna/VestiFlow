import {useRef} from "react";
import {newStyleId} from "../../utils/apparel";

export const normalize=value=>String(value || "").trim().toLowerCase();
export function compatible(w,p){
  if(!w || !p || !normalize(w.name) || normalize(w.name)!==normalize(p.name)) return false;
  if((normalize(w.size)||"única")!==(normalize(p.size)||"única") ||
    (normalize(w.color)||"único")!==(normalize(p.color)||"único") ||
    (w.unitType||"unidad")!==(p.unitType||"unidad")) return false;
  const barcode=String(w.barcode||"").trim(), other=String(p.barcode||"").trim();
  if(barcode && other && barcode!==other) return false;
  return !normalize(w.sku) || normalize(w.sku)===normalize(p.sku) ||
    Boolean(w.styleId && w.styleId===p.styleId) || Boolean(barcode && barcode===other);
}

export function counterpart(source,products){
  if(!source) return null;
  const matches=products.filter(p=>compatible(source,p));
  return matches.length===1 ? matches[0] : null;
}

// Un reintento del mismo formulario conserva su identificador hasta recibir confirmación.
export function useMovementRequest(){
  const pending=useRef(null);
  return async (submit,companyId,data)=>{
    const key=JSON.stringify([companyId,data]);
    if(pending.current?.busy) return;
    if(pending.current?.key!==key) pending.current={key,id:newStyleId()};
    const request=pending.current;
    request.busy=true;
    try{
      await submit(companyId,{...data,requestId:request.id});
      pending.current=null;
    } finally { request.busy=false; }
  };
}
