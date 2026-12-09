// ─────────────────────────────────────────────────────────────────────────────
// api/_einvoice.js — piezas puras de la facturación electrónica SUNAT (sin red ni BD)
//
// SUNAT no ofrece una API pública para "emitir": se emite a través de un PSE/OSE
// autorizado. Hoy: Nubefact (API JSON, RUTA + TOKEN por cuenta). Todo lo que el
// servidor hace con el comprobante vive aquí para poder probarlo sin llamar a nadie:
//   · cifrado del token (AES-256-GCM) · lista blanca de URLs (anti-SSRF)
//   · validación de RUC/DNI y reglas SUNAT (boleta > S/ 700 pide identificar)
//   · cálculo de IGV línea por línea · armado del JSON de Nubefact
//   · cliente HTTP con timeout y lectura del resultado
// ─────────────────────────────────────────────────────────────────────────────
import crypto from "node:crypto";

export const IGV_RATE = 18;                 // %
export const DOC_TYPES = { factura: 1, boleta: 2 };   // tipo_de_comprobante de Nubefact

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const round10 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e10) / 1e10;

// ── Cifrado del TOKEN en reposo ───────────────────────────────────────────────
// EINVOICE_ENC_KEY: 32 bytes en hex (64 caracteres) o base64. Genérala con:
//   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
function encKey() {
  const raw = process.env.EINVOICE_ENC_KEY || "";
  const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (buf.length !== 32) {
    const err = new Error("Falta EINVOICE_ENC_KEY (32 bytes en hex o base64) en el entorno del servidor.");
    err.status = 500;
    throw err;
  }
  return buf;
}
export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", encKey(), iv);
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}
export function decryptSecret(stored) {
  const [v, iv, tag, enc] = String(stored || "").split(":");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("Credencial ilegible: vuelve a guardar el token.");
  const d = crypto.createDecipheriv("aes-256-gcm", encKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}

// ── URL del proveedor: SOLO hosts de Nubefact (el servidor hará la llamada) ───
export function validateApiUrl(input) {
  let u;
  try { u = new URL(String(input || "").trim()); } catch { return { ok: false, error: "La RUTA no es una URL válida." }; }
  const host = u.hostname.toLowerCase();
  const allowed = host === "nubefact.com" || host.endsWith(".nubefact.com") || host.endsWith(".pse.pe");
  if (u.protocol !== "https:") return { ok: false, error: "La RUTA debe empezar con https://" };
  if (!allowed) return { ok: false, error: "La RUTA debe ser de Nubefact (…nubefact.com). Cópiala tal cual desde tu cuenta, opción API." };
  if (u.username || u.password || (u.port && u.port !== "443")) return { ok: false, error: "La RUTA no es válida." };
  if (!u.pathname.startsWith("/api/v1/") || u.pathname.length < 12) return { ok: false, error: "La RUTA debe tener la forma https://api.nubefact.com/api/v1/…" };
  return { ok: true, url: `${u.origin}${u.pathname.replace(/\/+$/, "")}` };
}

// ── Documentos de identidad y reglas por tipo de comprobante (compartidas con la pantalla) ──
import { BOLETA_ID_THRESHOLD, isValidRuc, isValidDni, normalizeCustomer, clean } from "../src/utils/einvoiceRules.js";
export { BOLETA_ID_THRESHOLD, isValidRuc, isValidDni, normalizeCustomer };

// ── Montos: los precios de la tienda YA incluyen IGV (18%) ───────────────────
/**
 * @param {Array<{ description:string, sku?:string, qty:number, total:number }>} lines  total = importe de la línea CON IGV
 * @returns {{ items, totalGravada, totalIgv, total }} sumas de líneas ya redondeadas (cuadran exacto con el total)
 */
export function computeDocument(lines, igvRate = IGV_RATE) {
  const f = 1 + igvRate / 100;
  let totalGravada = 0, totalIgv = 0, total = 0;
  const items = lines.map((l) => {
    const qty = Number(l.qty);
    const lineTotal = round2(l.total);
    const subtotal = round2(lineTotal / f);
    const igv = round2(lineTotal - subtotal);
    totalGravada += subtotal; totalIgv += igv; total += lineTotal;
    return {
      unidad_de_medida: "NIU",
      codigo: clean(l.sku, 30),
      descripcion: clean(l.description, 250) || "Prenda",
      cantidad: qty,
      valor_unitario: round10(subtotal / qty),
      precio_unitario: round10(lineTotal / qty),
      descuento: "",
      subtotal,
      tipo_de_igv: 1,                 // gravado – operación onerosa
      igv,
      total: lineTotal,
      anticipo_regularizacion: false,
      anticipo_comprobante_serie: "",
      anticipo_comprobante_numero: "",
    };
  });
  return { items, totalGravada: round2(totalGravada), totalIgv: round2(totalIgv), total: round2(total) };
}

const ddmmyyyy = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${d}-${m}-${y}`; };

export function buildNubefactPayload({ docType, serie, numero, customer, computed, issueDate, sendToCustomer, note = "" }) {
  return {
    operacion: "generar_comprobante",
    tipo_de_comprobante: DOC_TYPES[docType],
    serie,
    numero,
    sunat_transaction: 1,             // venta interna
    cliente_tipo_de_documento: customer.docType,
    cliente_numero_de_documento: customer.docNumber,
    cliente_denominacion: customer.name,
    cliente_direccion: customer.address || "",
    cliente_email: customer.email || "",
    cliente_email_1: "",
    cliente_email_2: "",
    fecha_de_emision: ddmmyyyy(issueDate),
    fecha_de_vencimiento: "",
    moneda: 1,                        // soles
    tipo_de_cambio: "",
    porcentaje_de_igv: IGV_RATE,
    descuento_global: "",
    total_descuento: "",
    total_anticipo: "",
    total_gravada: computed.totalGravada,
    total_inafecta: "",
    total_exonerada: "",
    total_igv: computed.totalIgv,
    total_gratuita: "",
    total_otros_cargos: "",
    total: computed.total,
    percepcion_tipo: "",
    percepcion_base_imponible: "",
    total_percepcion: "",
    total_incluido_percepcion: "",
    detraccion: false,
    observaciones: clean(note, 250),
    documento_que_se_modifica_tipo: "",
    documento_que_se_modifica_serie: "",
    documento_que_se_modifica_numero: "",
    tipo_de_nota_de_credito: "",
    tipo_de_nota_de_debito: "",
    enviar_automaticamente_a_la_sunat: true,
    enviar_automaticamente_al_cliente: Boolean(sendToCustomer && customer.email),
    condiciones_de_pago: "",
    medio_de_pago: "",
    placa_vehiculo: "",
    orden_compra_servicio: "",
    items: computed.items,
  };
}

// ── Cliente HTTP ──────────────────────────────────────────────────────────────
/** Llama a Nubefact. Devuelve { data, status }. Lanza con `.code = "timeout" | "network"` si no hubo respuesta. */
export async function callNubefact({ url, token, payload, fetchFn = fetch, timeoutMs = 25_000 }) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Token token="${token}"` },
      body: JSON.stringify(payload),
      signal: ctl.signal,
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { data, status: res.status };
  } catch (err) {
    const e = new Error(err?.name === "AbortError" ? "Nubefact no respondió a tiempo." : "No se pudo conectar con Nubefact.");
    e.code = err?.name === "AbortError" ? "timeout" : "network";
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** ¿La respuesta es un comprobante generado? (si trae `errors` no lo es) */
export function readNubefactResult({ data, status }) {
  if (!data || typeof data !== "object") return { ok: false, code: String(status || ""), message: "Respuesta inválida de Nubefact." };
  if (data.errors) return { ok: false, code: data.codigo != null ? String(data.codigo) : "", message: String(data.errors) };
  if (!data.serie || data.numero == null) return { ok: false, code: String(status || ""), message: "Nubefact no devolvió el comprobante." };
  return {
    ok: true,
    doc: {
      serie: String(data.serie), numero: Number(data.numero),
      public_url: data.enlace || null, pdf_url: data.enlace_del_pdf || null,
      xml_url: data.enlace_del_xml || null, cdr_url: data.enlace_del_cdr || null,
      sunat_accepted: data.aceptada_por_sunat === true ? true : data.aceptada_por_sunat === false ? false : null,
      sunat_code: data.sunat_responsecode != null ? String(data.sunat_responsecode) : null,
      sunat_description: data.sunat_description || data.sunat_note || null,
      doc_hash: data.codigo_hash || null, qr_text: data.cadena_para_codigo_qr || null,
    },
  };
}

/** Mensajes que significan "ese número ya fue generado antes" → hay que CONSULTAR, no generar otra vez. */
export const isAlreadyExists = (r) => r.code === "23" || /ya (existe|fue (generado|enviado))|ya se (encuentra|generó)/i.test(r.message || "");
