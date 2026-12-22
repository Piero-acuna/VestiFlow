import {supabase} from "../lib/supabaseClient";
export async function requireAdvanced(companyId) {
  const {data,error}=await supabase.rpc("vf_advanced",{c:companyId});
  if(error || data!==true) throw new Error("Verifica tu conexión y que tu plan sea Pro o Max.");
  return true;
}
