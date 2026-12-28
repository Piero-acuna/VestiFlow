import { Buffer } from "node:buffer";
// Devuelve solo diagnósticos. Nunca imprime valores de configuración.
export function checkProduction(env,{build=false}={}) {
  const errors = [], warnings = [];
  const get = key => String(env[key] || "").trim();
  const publicUrl = get("VITE_SUPABASE_URL");
  const serverUrl = get("SUPABASE_URL") || publicUrl;
  function origin(value) {
    try {
      const u = new URL(value);
      if (u.protocol === "https:" && u.pathname === "/" && !u.search && !u.hash && !u.username && !u.password)
        return u.origin;
    } catch { /* URL ausente o inválida */ }
    return null;
  }
  if (!origin(publicUrl) || origin(publicUrl) !== origin(serverUrl))
    errors.push("Revisa que las dos URL de Supabase correspondan al mismo proyecto HTTPS.");
  const client = get("VITE_SUPABASE_ANON_KEY"), server = get("SUPABASE_SERVICE_ROLE_KEY") || get("SUPABASE_SECRET_KEY");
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
  if (build && !env.VITE_CULQI_PUBLIC_KEY && !env.CULQI_SECRET_KEY)
    warnings.push("Sin VITE_CULQI_PUBLIC_KEY ni CULQI_SECRET_KEY. El pago en línea queda desactivado.");
  else if (!/^pk_live_.+/.test(get("VITE_CULQI_PUBLIC_KEY")) || !/^sk_live_.+/.test(get("CULQI_SECRET_KEY")))
    errors.push("Revisa VITE_CULQI_PUBLIC_KEY y CULQI_SECRET_KEY de producción.");
  if (build && !env.EINVOICE_ENCRYPTION_KEY && !env.EINVOICE_ENCRYPTION_KEY_ID)
    warnings.push("Falta EINVOICE_ENCRYPTION_KEY. Revisar facturación antes de emitir.");
  else if (!/^[a-f0-9]{64}$/i.test(get("EINVOICE_ENCRYPTION_KEY")) ||
      !/^[\w-]{1,16}$/.test(get("EINVOICE_ENCRYPTION_KEY_ID") || "k1"))
    errors.push("Revisa EINVOICE_ENCRYPTION_KEY y EINVOICE_ENCRYPTION_KEY_ID.");
  if (!get("RESEND_API_KEY") || !get("RESEND_FROM")) warnings.push("Revisa el envío de correos de reclamaciones.");
  if (!get("ALERT_WEBHOOK_URL")) warnings.push("No se configuraron alertas externas.");
  if (get("COUNTRY_CHECK_MODE") && get("COUNTRY_CHECK_MODE") !== "enforce") warnings.push("Revisa el control de país en pagos.");
  return {errors,warnings};
}
