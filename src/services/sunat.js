// Cliente del endpoint /api/sunat (facturación electrónica SUNAT). El token del proveedor
// nunca llega al navegador: solo viaja la sesión del usuario y el servidor hace el resto.
import { supabase } from "../lib/supabaseClient";
import { parseJsonResponse } from "../utils/errors";

async function post(body, { raw = false } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch("/api/sunat", {
    cache: "no-store", method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify(body),
  });
  if (raw) return res;
  const data = await parseJsonResponse(res);
  if(res.status===503 && ["settings_save","settings_test","settings_delete"].includes(body.action)){
    const messages={
      FE01:"Revisa la conexión del servidor con la base de datos de la tienda. Tu ubicación y domicilio fiscal no causan este error.",
      FE02:"Falta configurar el acceso privado de facturación.",
      FE03:"El servidor no tiene acceso al control de solicitudes.",
      FE04:"El servidor no pudo verificar la conexión privada.",
      FE05:"Falta configurar el cifrado de las credenciales de facturación."
    };
    if(Object.hasOwn(messages,data?.reason)) throw new Error(messages[data.reason]+" Contacta a soporte con el código "+data.reason+".");
  }
  if (!res.ok && !data?.document) throw new Error(data?.error || "No se pudo completar la operación.");
  return data;
}

/** Borra la configuración SUNAT (RUC, SOL, certificado, token). Los comprobantes emitidos se conservan. */
export async function deleteEinvoiceSettings(companyId, provider, environment) {
  return (await post({ action: "settings_delete", companyId, provider, environment })).settings;
}

/** ¿Hay facturación electrónica activa para esta empresa? (cualquier usuario que pueda vender) */
export async function getEinvoiceStatus(companyId) {
  // Si no hay emisor habilitado no se necesita la API privada. Si lo hay,
  // el servidor aún valida el certificado o el vínculo con el proveedor.
  const state = await supabase.rpc("vf_billing_read", {p_company:companyId,p_mode:"status"});
  if (state.error) throw state.error;
  if (state.data?.enabled === false) return {enabled:false};
  const status = await post({ action: "status", companyId });
  if (typeof status?.enabled !== "boolean") throw new Error("Estado de facturación desconocido");
  return status;
}

export async function getEinvoiceSettings(companyId, profile) {
  const {data:response,error}=await supabase.rpc("vf_billing_read", {
    p_company:companyId, p_mode:"settings", p_provider:profile?.provider ?? null,
    p_environment:profile?.environment ?? null,
  });
  if(error) throw error;
  if(!response?.settings) throw new Error("No se recibió la configuración de facturación.");
  const { data } = await supabase.auth.getSession();
  if (!data.session || response.actorId !== data.session.user.id || response.companyId !== companyId) {
    throw new Error("La sesión o empresa cambió. Recarga el panel.");
  }
  return response.settings;
}

export async function saveEinvoiceSettings(companyId, settings) {
  return (await post({ ...settings, action: "settings_save", companyId })).settings;
}

/**
 * Emite el comprobante electrónico de una venta.
 * @returns {{ ok: boolean, retryable?: boolean, error?: string, document?: object, already?: boolean }}
 */
export async function emitEinvoice(companyId, { transactionIds, saleId, source, tipoDoc, client, fromCheckout }) {
  return post({ action: "emit", companyId, transactionIds, saleId, source, tipoDoc, client, fromCheckout });
}

/** Abre el PDF del comprobante emitido en una pestaña nueva. */
export async function openEinvoicePdf(companyId, documentId) {
  const res = await post({ action: "pdf", companyId, documentId }, { raw: true });
  if (!res.ok) {
    let msg = "No se pudo obtener el PDF.";
    try { msg = (await res.json()).error || msg; } catch { /* no JSON */ }
    throw new Error(msg);
  }
  const url = URL.createObjectURL(await res.blob());
  const w = window.open(url, "_blank", "noopener");
  if (!w) { const a = document.createElement("a"); a.href = url; a.download = "comprobante.pdf"; a.click(); }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Libro de comprobantes (solo Dueño por RLS). */
export async function listEinvoiceDocuments(companyId, limit = 50, transactionIds) {
  const query = supabase.from("vf_electronic_documents")
    .select("id, tipo_doc, serie, correlativo, status, total, client_name, ref_number, reason, ticket, sunat_message, created_at, provider, has_xml, has_cdr")
    .eq("company_id", companyId).order("created_at", { ascending: false }).limit(limit);
  if(transactionIds) query.overlaps("transaction_ids",transactionIds);
  const {data,error}=await query;
  if (["PGRST205","PGRST204","42P01","42703"].includes(error?.code)) {
    throw new Error("Falta el registro de comprobantes o su esquema está desactualizado. Ejecuta VestiFlow_Reparar_Facturacion.sql en Supabase y recarga el panel.");
  }
  if (error?.code === "42501") throw new Error("Sin permiso para leer los comprobantes. Verifica tu cuenta de dueño y los permisos de la migración 0049.");
  if (error?.code === "PGRST301" || error?.code === "PGRST303") throw new Error("Sesión vencida. Vuelve a iniciar sesión.");
  if (error) throw error;
  return (data || []).map(({ has_xml, has_cdr, ...r }) => ({ ...r, hasXml: has_xml === true, hasCdr: has_cdr === true }));
}

/** Descarga el XML firmado (kind "xml") o el CDR de SUNAT (kind "cdr"). */
export async function downloadEinvoiceFile(companyId, documentId, kind = "xml", filename = "comprobante") {
  const res = await post({ action: "xml", companyId, documentId, kind }, { raw: true });
  if (!res.ok) {
    let msg = "No se pudo descargar el archivo.";
    try { msg = (await res.json()).error || msg; } catch { /* no JSON */ }
    throw new Error(msg);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a"); a.href = url; a.download = `${kind === "cdr" ? "R-" : ""}${filename}.xml`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Nota de crédito (07) o débito (08). `items` vacío = copia completa (solo motivos 01/02/03/06 de crédito). */
export async function emitEinvoiceNote(companyId, { kind, documentId, reasonCode, reason, items, requestId }) {
  return post({ action: "note", companyId, kind, documentId, reasonCode, reason, items, requestId });
}

/** Baja de factura (RA) o anulación de boleta (RC) dentro de los 7 días. */
export async function voidEinvoice(companyId, documentId, reason) {
  return post({ action: "void", companyId, documentId, reason });
}

/** Consulta el ticket de una baja que SUNAT aún estaba procesando. */
export async function checkEinvoiceTicket(companyId, documentId) {
  return post({ action: "check_status", companyId, documentId });
}

export async function testEinvoiceSettings(companyId, settings) {
  return (await post({...settings,companyId,action:"settings_test"})).message;
}
