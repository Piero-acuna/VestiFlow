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
// Nunca enviar una clave a la dirección del panel. Solo se admite la referencia
// exacta del proyecto HTTPS que ya utiliza la tienda.
function sameProjectAlias(value,publicUrl){
  const ref=/^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(publicUrl)?.[1];
  if(!ref) return false;
  const raw=envText(value);
  if([ref,ref+".supabase.co",ref+".supabase.co/"].includes(raw)) return true;
  if(!/^https:\/\//i.test(raw) || /[\\@]/.test(raw)) return false;
  try{
    const u=new URL(raw);
    if(u.origin==="https://supabase.com" && u.pathname.split("/").slice(0,4).join("/")==="/dashboard/project/"+ref) return true;
    return u.origin===publicUrl && !u.search && !u.hash &&
      /^\/(?:functions|realtime)\/v1\/?$/.test(u.pathname);
  }catch{return false;}
}

export function projectConfig(env) {
  const pub=env.VITE_SUPABASE_URL?.trim();
  const server=env.SUPABASE_URL?.trim();
  const publicUrl=projectOrigin(pub||server);
  const alias=Boolean(pub && server && sameProjectAlias(server,publicUrl));
  const serverUrl=alias ? publicUrl : projectOrigin(server||pub);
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
