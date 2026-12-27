import { verifyBearerToken, supabaseAdmin } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { isDni, isRuc } from "../src/utils/sunatValidation.js";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const unavailable = "No pudimos consultar el documento. Intenta nuevamente.";
const denied = "Tu cuenta no tiene acceso a esta consulta.";
const notFound = "Documento no encontrado.";

export default async function documento(req,res) {
  res.setHeader("Cache-Control","no-store");
  if (req.method !== "POST") return res.status(405).json({});
  try {
    const user = await verifyBearerToken(req);
    const {companyId, actorId, number} = req.body || {};
    if (!user?.id || user.id !== actorId || user.user_metadata?.must_change_password ||
        typeof companyId !== "string" || !uuid.test(companyId)) {
      return res.status(403).json({error:denied});
    }
    if (typeof number !== "string" || !(isDni(number) || isRuc(number))) {
      return res.status(400).json({error:"Revisa el DNI o RUC."});
    }

    // El identificador del actor siempre procede de la sesión verificada.
    const {data: allowed, error} = await supabaseAdmin().rpc("vf_can_lookup_document", {
      p_company:companyId, p_actor:user.id,
    });
    if (error) return res.status(503).json({error:unavailable});
    if (allowed !== true) return res.status(403).json({error:denied});

    const token = (req.env?.DECOLECTA_TOKEN || process.env.DECOLECTA_TOKEN || "").trim().replace(/^Bearer\s+/i,"");
    if (!token) return res.status(503).json({error:unavailable});
    if (await rateLimited(req,res,{identity:user.id,keyPrefix:"consulta-documento",maxHits:20,failOpen:false})) return;

    const dni = isDni(number);
    const upstream = await fetch("https://api.decolecta.com/v1/"+(dni?"reniec/dni":"sunat/ruc")+"?numero="+number,{
      headers:{Authorization:"Bearer "+token},redirect:"manual",signal:AbortSignal.timeout(7000)
    });
    if (upstream.status === 404) return res.status(404).json({error:notFound});
    if (!upstream.ok) return res.status(502).json({error:unavailable});

    const data = await upstream.json();
    const name = dni ? data.full_name : data.razon_social;
    if (typeof name !== "string" || !name.trim() || String(dni ? data.document_number : data.numero_documento) !== number) {
      return res.status(404).json({error:notFound});
    }
    // Solo datos necesarios para esta operación. No guardar en el padrón global.
    const address = data.direccion ?? data.address;
    const result = {
      name:name.trim().slice(0,200),
      address:!dni && typeof address==="string" && address.trim()!=="-" ? address.trim().slice(0,250) : null
    };
    if (!dni) {
      for (const key of ["departamento","provincia","distrito"]) {
        const value = data[key];
        if (typeof value==="string" && value.trim() && value.trim()!=="-") result[key]=value.trim().slice(0,60);
      }
      const code=String(data.ubigeo_sunat ?? data.ubigeo ?? "");
      if (/^\d{6}$/.test(code) && code!=="000000") result.ubigeo=code;
    }
    return res.json(result);
  } catch (err) {
    if (err?.status===401) return res.status(401).json({error:"Vuelve a iniciar sesión."});
    if (err?.status===403) return res.status(403).json({error:denied});
    if (["TimeoutError","AbortError"].includes(err?.name)) return res.status(504).json({error:"La consulta tardó demasiado."});
    return res.status(503).json({error:unavailable});
  }
}
