// ─────────────────────────────────────────────────────────────────────────────
// src/services/einvoice.js — facturación electrónica SUNAT (cliente)
//
// El navegador NUNCA ve el token del proveedor ni calcula montos: pide al servidor
// (/api/einvoice-*) que emita a partir de las ventas guardadas. Aquí solo hay
// llamadas finas + la lectura de la configuración PÚBLICA y de los comprobantes.
// ─────────────────────────────────────────────────────────────────────────────
import { supabase } from "../lib/supabaseClient";
import { assertNoError, subscribeToCollection } from "./firestore/shared";

/** Configuración no secreta: { configured, enabled, api_url, has_token, token_last4, serie_boleta, serie_factura, send_to_customer } */
export async function getEinvoiceSettings(companyId) {
  const { data, error } = await supabase.rpc("get_einvoice_public", { p_company: companyId });
  assertNoError(error, "getEinvoiceSettings");
  return data;
}

/** Comprobantes emitidos (en vivo). Devuelve la función para cancelar la suscripción. */
export function subscribeToElectronicDocuments(companyId, onData) {
  return subscribeToCollection(companyId, "electronicDocuments", onData, "createdAt", 1000);
}

async function postJson(path, getIdToken, body) {
  const token = await getIdToken();
  let res;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: "Sin conexión con el servidor. Revisa tu internet e intenta de nuevo.", pending: false };
  }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (res.ok && json?.ok) return json;
  return { ok: false, error: json?.error || "No se pudo completar la operación.", pending: Boolean(json?.pending), document: json?.document || null };
}

/** Guarda la configuración (solo Dueño). `token` vacío conserva el actual. */
export const saveEinvoiceSettings = (getIdToken, body) => postJson("/api/einvoice-settings", getIdToken, body);

/**
 * Emite boleta/factura para una o varias líneas de venta ya guardadas.
 * @returns {{ ok, document?, already?, error?, pending? }}  nunca lanza: el llamador decide qué mostrar.
 */
export const emitElectronicDocument = (getIdToken, { companyId, sourceIds, docType, customer, note }) =>
  postJson("/api/einvoice-emit", getIdToken, { companyId, sourceIds, docType, customer, note });
