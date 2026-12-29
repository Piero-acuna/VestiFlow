// Misma resolución en la compilación y en las funciones. Solo bases HTTPS,
// sin credenciales en la URL, parámetros, fragmentos ni rutas personalizadas.
export const envText=value=>String(value??"").trim().replace(/^(['"])(.*)\1$/,"$2").trim();
export function projectOrigin(value) {
  const text=envText(value);
  if(!text || /[?#@\\]/.test(text)) return null;
  try {
    const url=new URL(text);
    if(url.protocol!=="https:" || url.username || url.password || url.port ||
       !/^\/(?:rest\/v1\/?|auth\/v1\/?|storage\/v1\/?|\/*)$/.test(url.pathname)) return null;
    return url.origin;
  } catch { return null; }
}
export function projectConfig(env) {
  const pub=env.VITE_SUPABASE_URL?.trim();
  const server=env.SUPABASE_URL?.trim();
  const publicUrl=projectOrigin(pub||server);
  const serverUrl=projectOrigin(server||pub);
  return {publicUrl,serverUrl,consistent:Boolean(publicUrl && publicUrl===serverUrl)};
}
export function paymentsReady(env) {
  return /^pk_live_[a-zA-Z0-9_-]+$/.test(env.VITE_CULQI_PUBLIC_KEY||"") &&
    /^sk_live_[a-zA-Z0-9_-]+$/.test(env.CULQI_SECRET_KEY||"");
}
export function invoiceReady(env) {
  return /^[a-f0-9]{64}$/i.test(envText(env.EINVOICE_ENCRYPTION_KEY)||"") &&
    /^[a-zA-Z0-9_-]{1,16}$/.test(envText(env.EINVOICE_ENCRYPTION_KEY_ID)||"k1");
}
