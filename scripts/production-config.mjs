import {envText,projectConfig,paymentsReady,invoiceReady} from "../api/_runtimeConfig.js";
import { Buffer } from "node:buffer";
// Devuelve solo diagnósticos. Nunca imprime valores de configuración.
export function checkProduction(env,{build=false}={}) {
  const errors = [], warnings = [];
  const get = key => String(env[key] || "").trim();
  const {publicUrl,serverUrl,consistent}=projectConfig(env);
  if (!publicUrl) errors.push("VITE_SUPABASE_URL debe ser la URL HTTPS del proyecto.");
  else if(!consistent) {
    const message=serverUrl?"SUPABASE_URL y VITE_SUPABASE_URL apuntan a proyectos distintos.":"SUPABASE_URL no es una URL de proyecto válida.";
    if(build && publicUrl==="https://ovotyjuhvwvfmbifzvtn.supabase.co")
      warnings.push(message+" API privada bloqueada hasta corregir SUPABASE_URL.");
    else errors.push(message);
  }
  const client = get("VITE_SUPABASE_ANON_KEY"), server = envText(env.SUPABASE_SERVICE_ROLE_KEY) || envText(env.SUPABASE_SECRET_KEY);
  if (!client || !server || client === server) errors.push("Faltan las claves diferenciadas de Supabase.");
  function role(key) {
    try { return JSON.parse(Buffer.from(key.split(".")[1],"base64url")).role; }
    catch { return null; }
  }
  if (!client.startsWith("sb_publishable_") && role(client) !== "anon") errors.push("Revisa VITE_SUPABASE_ANON_KEY.");
  if (!server.startsWith("sb_secret_") && role(server) !== "service_role") errors.push("Revisa SUPABASE_SERVICE_ROLE_KEY o SUPABASE_SECRET_KEY.");
  const allowed = new Set(["VITE_SUPABASE_URL","VITE_SUPABASE_ANON_KEY","VITE_CULQI_PUBLIC_KEY","VITE_APP_RELEASE"]);
  if (Object.keys(env).some(k => k.startsWith("VITE_") && !allowed.has(k) && get(k)))
    errors.push("Revisa las variables VITE_ adicionales antes de exponerlas al cliente.");
  const integrations=build?warnings:errors;
  if (!paymentsReady(env)) {
    const keys=[];
    if(!/^pk_live_[a-zA-Z0-9_-]+$/.test(env.VITE_CULQI_PUBLIC_KEY||"")) keys.push("VITE_CULQI_PUBLIC_KEY");
    if(!/^sk_live_[a-zA-Z0-9_-]+$/.test(env.CULQI_SECRET_KEY||"")) keys.push("CULQI_SECRET_KEY");
    integrations.push("Cobros desactivados. Revisa "+keys.join(" y ")+" de producción.");
  }
  if (!invoiceReady(env)) {
    const keys=[];
    if(!/^[a-f0-9]{64}$/i.test(envText(env.EINVOICE_ENCRYPTION_KEY)||"")) keys.push("EINVOICE_ENCRYPTION_KEY (64 caracteres hexadecimales)");
    if(!/^[a-zA-Z0-9_-]{1,16}$/.test(envText(env.EINVOICE_ENCRYPTION_KEY_ID)||"k1")) keys.push("EINVOICE_ENCRYPTION_KEY_ID (1 a 16 caracteres)");
    integrations.push("Emisión electrónica desactivada. Revisa "+keys.join(" y ")+".");
  }
  if (!get("RESEND_API_KEY") || !get("RESEND_FROM")) warnings.push("Revisa el envío de correos de reclamaciones.");
  if (!get("ALERT_WEBHOOK_URL")) warnings.push("No se configuraron alertas externas.");
  if (get("COUNTRY_CHECK_MODE") && get("COUNTRY_CHECK_MODE") !== "enforce") warnings.push("Revisa el control de país en pagos.");
  return {errors,warnings};
}
