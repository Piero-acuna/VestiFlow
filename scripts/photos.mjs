import {createClient} from "@supabase/supabase-js";
import {backup,verify} from "./photo-copy.mjs";
const [action,dir,dest]=process.argv.slice(2);
try {
  if(!dir || !["backup","verify","restore"].includes(action) || (action==="restore"&&!dest)) throw Error();
  let count;
  if(action==="backup") {
    const url=new URL(process.env.SUPABASE_URL);
    if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/$/.test(url.href)) throw Error();
    const key=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
    const client=createClient(url.origin,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    count=await backup(client.storage.from("product-photos"),dir,url.hostname);
  } else count=await verify(dir,action==="restore"?dest:undefined);
  console.log("Operación completada",action,"· Fotografías verificadas",count);
} catch {
  console.error("Operación incompleta. Revisa la configuración, la integridad de la copia y que el destino sea una carpeta nueva fuera del proyecto. No uses una copia sin verificar.");
  process.exitCode=1;
}
