import { verifyBearerToken, supabaseAdmin } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { isDni, isRuc } from "../src/utils/sunatValidation.js";

export default async function documento(req,res) {
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST") return res.status(405).json({});
  try {
    const user=await verifyBearerToken(req);
    const {data:profile,error:profileError}=await supabaseAdmin().from("users").select("company_id,active,role,permissions").eq("id",user.id).maybeSingle();
    if(profileError) return res.status(503).json({error:"No se pudo verificar el perfil en Supabase."});
    if(!profile?.company_id || profile.company_id!==req.body?.companyId || user.id!==req.body?.actorId || profile.active!==true || user.user_metadata?.must_change_password || !(profile.role==="owner" || profile.permissions?.registrar_ventas===true || profile.permissions?.gestionar_proveedores===true)) return res.status(403).json({});
    const number=req.body?.number;
    if(typeof number!=="string" || !(isDni(number)||isRuc(number))) return res.status(400).json({});
    const token=(req.env?.DECOLECTA_TOKEN || process.env.DECOLECTA_TOKEN || "").trim().replace(/^Bearer\s+/i,"");
    if(!token) return res.status(503).json({error:"Falta configurar DECOLECTA_TOKEN en los secretos de ejecución de Vercel."});
    if(await rateLimited(req,res,{identity:user.id,keyPrefix:"consulta-documento",maxHits:20,failOpen:false})) return;

    const dni=isDni(number);
    const upstream=await fetch("https://api.decolecta.com/v1/"+(dni?"reniec/dni":"sunat/ruc")+"?numero="+number,{
      headers:{Authorization:"Bearer "+token},redirect:"manual",signal:AbortSignal.timeout(7000)
    });
    if(!upstream.ok) return res.status(upstream.status===404?404:502).json({error:([401,403].includes(upstream.status)?"Decolecta rechazó la credencial o el acceso a esta consulta.":upstream.status===404?"Documento no encontrado.":upstream.status===429?"Cuota de consultas agotada.":"El proveedor de documentos no respondió correctamente.")});
    const data=await upstream.json();
    const name=dni?data.full_name:data.razon_social;
    if(typeof name!=="string" || !name.trim() || String(dni?data.document_number:data.numero_documento)!==number) return res.status(404).json({});
    // Solo datos necesarios para esta operación. No guardar en el padrón global.
    const address = data.direccion ?? data.address;
    const result={name:name.trim().slice(0,200),
      address:!dni && typeof address==="string" && address.trim()!=="-" ? address.trim().slice(0,250) : null};
    if(!dni){
      for(const key of ["departamento","provincia","distrito"]){
        const value=data[key];
        if(typeof value==="string" && value.trim() && value.trim()!=="-")result[key]=value.trim().slice(0,60);
      }
      const code=String(data.ubigeo_sunat ?? data.ubigeo ?? "");
      if(/^\d{6}$/.test(code) && code!=="000000")result.ubigeo=code;
    }
    return res.json(result);
  } catch(err){
    const expired=err?.status===401;
    const timeout=["TimeoutError","AbortError"].includes(err?.name);
    return res.status(expired?401:timeout?504:503).json({error:expired?"Vuelve a iniciar sesión.":timeout?"La consulta tardó demasiado.":"Consulta del documento no disponible."});
  }
}
