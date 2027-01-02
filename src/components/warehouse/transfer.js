import {useRef} from "react";
import {newStyleId} from "../../utils/apparel";

export {compatible,counterpart,normalize} from "../../utils/variantMatch";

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
