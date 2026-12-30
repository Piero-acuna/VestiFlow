import {createClient} from "npm:@supabase/supabase-js@2.112.3";

// El aviso no contiene identificadores ni criterios de selección.
// La autorización solo existe en la orden privada aprobada por el administrador.
Deno.serve(async req=>{
  const accepted=()=>new Response(null,{status:202});
  if(req.method!=="POST" || req.headers.has("x-vf-job") || req.headers.has("x-vf-order"))
    return new Response(null,{status:400});
  const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    {auth:{persistSession:false,autoRefreshToken:false}});
  let session:{p_uid:string,p_token:string}|undefined;
  try {
    const {data:job,error}=await db.rpc("vf_next_trial_job",{});
    if(error) throw new Error();
    if(!job) return accepted();
    const {uid,paths,token}=job;
    if(!/^[a-f0-9]{64}$/.test(token)||!/^[a-f0-9-]{36}$/.test(uid)) throw new Error();
    session={p_uid:uid,p_token:token};
    if(!Array.isArray(paths)||!paths.every((p:string)=>typeof p==="string" &&
      p.startsWith(uid+"/") && !p.includes("..") && /^[a-zA-Z0-9_./-]+$/.test(p))) throw new Error();
    for(let n=0;n<paths.length;n+=100){
      const checkpoint=await db.rpc("vf_trial_checkpoint",session);
      if(checkpoint.error||checkpoint.data!==paths.length-n) throw new Error();
      const batch=await db.storage.from("product-photos").remove(paths.slice(n,n+100));
      if(batch.error) throw new Error();
    }
    const check=await db.rpc("vf_finish_trial_close",session);
    if(check.error||check.data!==true) throw new Error();
  } catch {
    if(session) {
      try {
        const result=await db.rpc("vf_fail_trial_job",session);
        if(result.error) throw new Error();
      } catch { console.error("VF75: no se pudo guardar el estado de la operación"); }
    } else console.error("VF75: no se pudo consultar la cola privada");
  }
  return accepted();
});
