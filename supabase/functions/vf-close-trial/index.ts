// El cuerpo no acepta identificadores de empresas, rutas ni correos.
// Una orden de un solo uso emitida en postgres determina el alcance.
import {createClient} from "npm:@supabase/supabase-js@2.112.3";
Deno.serve(async req=>{
  const fail=(status:number,stage:string)=>Response.json({stage},{status});
  const token=req.headers.get("x-vf-order")||"";
  if(req.method!=="POST" || !/^[0-9a-f]{64}$/.test(token)) return fail(403,"unauthorized");
  let stage="claim";
  try {
    const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      {auth:{persistSession:false,autoRefreshToken:false}});
    const {data:job,error}=await db.rpc("vf_claim_trial_close",{p_token:token});
    if(error) return fail(500,stage);
    if(!job) return fail(403,"unauthorized");
    const {uid,paths}=job;
    if(!/^[a-f0-9-]{36}$/.test(uid)||!Array.isArray(paths)||
      !paths.every((p:string)=>p.startsWith(uid+"/") && !p.includes("..") && /^[a-zA-Z0-9_./-]+$/.test(p))) return fail(409,"scope");
    stage="storage";
    for(let n=0;n<paths.length;n+=100){
      const {error}=await db.storage.from("product-photos").remove(paths.slice(n,n+100));
      if(error) return fail(500,stage);
    }
    stage="verify";
    const check=await db.rpc("vf_finish_trial_close",{p_uid:uid,p_token:token});
    if(check.error||check.data!==true) return fail(409,stage);
    return Response.json({stage:"done",files:paths.length});
  } catch {return fail(500,stage);}
});
