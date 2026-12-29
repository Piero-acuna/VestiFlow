import {projectConfig,envText} from "./_runtimeConfig.js";
// ─────────────────────────────────────────────────────────────────────────────
// api/_supabaseAdmin.js
// Cliente de Supabase con la SERVICE ROLE KEY — el equivalente exacto del
// Admin SDK de Firebase (admin.initializeApp con cuenta de servicio):
// bypasea RLS por completo, así que SOLO se usa en funciones serverless
// (Vercel), nunca en código que corra en el navegador.
//
// VARIABLES DE ENTORNO QUE NECESITA (Vercel → Settings → Environment
// Variables — nunca en un archivo del repo):
//   SUPABASE_URL              → Project Settings → API → Project URL
//                                (mismo valor que VITE_SUPABASE_URL)
//   SUPABASE_SERVICE_ROLE_KEY → Project Settings → API → service_role key
//                                (⚠️ secreta — jamás con prefijo VITE_)
// ─────────────────────────────────────────────────────────────────────────────
import { createClient } from "@supabase/supabase-js";

let cached;

export function supabaseAdmin() {
  if (cached) return cached;
  const {consistent,serverUrl}=projectConfig(process.env);
  const url=consistent ? serverUrl : null;
  const key = envText(process.env.SUPABASE_SERVICE_ROLE_KEY) || envText(process.env.SUPABASE_SECRET_KEY);
  if (!url || !key) {
    throw Object.assign(new Error("Falta la conexión privada de Supabase."), {code: !url ? "VF_URL" : "VF_KEY"});
  }
  cached = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return cached;
}

/**
 * Verifica el token de sesión (JWT) que manda el navegador y devuelve el
 * usuario autenticado — equivalente a admin.auth().verifyIdToken(idToken)
 * de Firebase. Lanza si el token es inválido o falta.
 */
export async function verifyBearerToken(req) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) {
    const err = new Error("Falta autenticación.");
    err.status = 401;
    throw err;
  }
  const { data, error } = await supabaseAdmin().auth.getUser(token);
  if (error || !data?.user) {
    const err = new Error("Token inválido o expirado.");
    err.status = 401;
    throw err;
  }
  if (data.user.user_metadata?.must_change_password === true) {
    throw Object.assign(new Error("Cambia tu contraseña temporal antes de continuar."), { status: 403 });
  }
  return data.user; // { id, email, ... }
}
