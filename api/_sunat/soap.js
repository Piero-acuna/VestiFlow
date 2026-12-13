// ─────────────────────────────────────────────────────────────────────────────
// api/_sunat/soap.js — conexión con el servicio SOAP de SUNAT (SEE – Del Contribuyente)
//   · zip del XML firmado (el nombre debe ser RUC-TT-SERIE-NUMERO)
//   · sendBill (envío en línea) y getStatusCdr (consulta de un comprobante ya enviado)
//   · lectura del CDR (constancia de recepción) y de las fallas SOAP de SUNAT
// Endpoints y formato verificados contra el WSDL oficial (vía Greenter).
// ─────────────────────────────────────────────────────────────────────────────
import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import { XMLParser } from "fast-xml-parser";

export const ENDPOINTS = {
  beta: { bill: "https://e-beta.sunat.gob.pe/ol-ti-itcpfegem-beta/billService", consult: null },
  produccion: { bill: "https://e-factura.sunat.gob.pe/ol-ti-itcpfegem/billService", consult: "https://e-factura.sunat.gob.pe/ol-it-wsconscpegem/billConsultService" },
};
/** Credenciales públicas del ambiente de pruebas de SUNAT (cualquier RUC + MODDATOS / moddatos). */
export const BETA_SOL = { user: "MODDATOS", pass: "moddatos" };

const xesc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false, trimValues: true });

/** Nombre base del archivo según SUNAT: 20123456789-03-B001-12 */
export const fileBaseName = (ruc, code, serie, numero) => `${ruc}-${code}-${serie}-${numero}`;

export function zipXml(baseName, xml) {
  return zipSync({ [`${baseName}.xml`]: strToU8(xml) }, { level: 9 });
}

function envelope(operation, innerXml, { ruc, user, pass }) {
  return `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://service.sunat.gob.pe" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">
<soapenv:Header><wsse:Security><wsse:UsernameToken><wsse:Username>${xesc(ruc + user)}</wsse:Username><wsse:Password>${xesc(pass)}</wsse:Password></wsse:UsernameToken></wsse:Security></soapenv:Header>
<soapenv:Body><ser:${operation}>${innerXml}</ser:${operation}></soapenv:Body>
</soapenv:Envelope>`;
}

async function post({ url, action, body, fetchFn, timeoutMs }) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { method: "POST", headers: { "Content-Type": "text/xml;charset=UTF-8", SOAPAction: action }, body, signal: ctl.signal });
    return { status: res.status, text: await res.text() };
  } catch (err) {
    const e = new Error(err?.name === "AbortError" ? "SUNAT no respondió a tiempo." : "No se pudo conectar con SUNAT.");
    e.code = err?.name === "AbortError" ? "timeout" : "network";
    throw e;
  } finally { clearTimeout(timer); }
}

/** Falla SOAP de SUNAT → { code, message }. El código viene en faultcode (ej. "soap-env:Client.0111"). */
export function parseFault(text) {
  let doc; try { doc = parser.parse(text); } catch { return null; }
  const fault = doc?.Envelope?.Body?.Fault;
  if (!fault) return null;
  const faultcode = String(fault.faultcode ?? "");
  const code = (faultcode.match(/(\d{3,5})\s*$/) || faultcode.match(/(\d{3,5})/) || [])[1] || "";
  const detail = fault.detail?.message ?? "";
  return { code, message: String(fault.faultstring || detail || "SUNAT devolvió un error.").trim() };
}

/** Lee el CDR (zip con R-xxx.xml). → { responseCode, description, notes[], referenceId, cdrXml } */
export function readCdr(contentBase64) {
  const files = unzipSync(Uint8Array.from(Buffer.from(contentBase64, "base64")));
  const name = Object.keys(files).find((n) => /\.xml$/i.test(n));
  if (!name) throw new Error("El CDR de SUNAT no contiene el XML de respuesta.");
  const cdrXml = strFromU8(files[name]);
  const doc = parser.parse(cdrXml);
  const root = doc.ApplicationResponse || {};
  const resp = [].concat(root.DocumentResponse?.Response ?? [])[0] || {};
  const text = (v) => (v && typeof v === "object" ? (v["#text"] ?? "") : (v ?? ""));
  return {
    responseCode: String(text(resp.ResponseCode)).trim(),
    description: String(text(resp.Description)).trim(),
    referenceId: String(text(resp.ReferenceID)).trim(),
    notes: [].concat(root.Note ?? []).map((n) => String(text(n)).trim()).filter(Boolean),
    cdrXml,
  };
}

/**
 * Envía el comprobante a SUNAT (sendBill).
 * @returns {{ ok:true, cdr } | { ok:false, code, message }}  ok:false = SUNAT respondió con una falla (el comprobante NO quedó registrado,
 *          salvo el código 1033: ya estaba registrado). Lanza con .code "timeout"/"network" si no hubo respuesta (resultado desconocido).
 */
export async function sendBill({ env, ruc, user, pass, baseName, zipBytes, fetchFn = fetch, timeoutMs = 35_000 }) {
  const body = envelope("sendBill",
    `<fileName>${xesc(baseName)}.zip</fileName><contentFile>${Buffer.from(zipBytes).toString("base64")}</contentFile>`, { ruc, user, pass });
  const { status, text } = await post({ url: ENDPOINTS[env].bill, action: "urn:sendBill", body, fetchFn, timeoutMs });
  const fault = parseFault(text);
  if (fault) return { ok: false, ...fault };
  if (status === 401 || status === 403) return { ok: false, code: "0102", message: "Usuario o clave SOL incorrectos." };
  const doc = parser.parse(text);
  const app = doc?.Envelope?.Body?.sendBillResponse?.applicationResponse;
  if (!app) return { ok: false, code: String(status || ""), message: "SUNAT no devolvió el CDR." };
  return { ok: true, cdr: readCdr(String(app)) };
}

/** Consulta el CDR de un comprobante ya enviado (solo producción). Útil tras un corte de red. */
export async function getStatusCdr({ env, ruc, user, pass, code, serie, numero, fetchFn = fetch, timeoutMs = 20_000 }) {
  const url = ENDPOINTS[env].consult;
  if (!url) return { ok: false, code: "N/A", message: "La consulta de CDR no existe en el ambiente de pruebas." };
  const body = envelope("getStatusCdr",
    `<rucComprobante>${xesc(ruc)}</rucComprobante><tipoComprobante>${xesc(code)}</tipoComprobante><serieComprobante>${xesc(serie)}</serieComprobante><numeroComprobante>${xesc(numero)}</numeroComprobante>`, { ruc, user, pass });
  const { text } = await post({ url, action: "urn:getStatusCdr", body, fetchFn, timeoutMs });
  const fault = parseFault(text);
  if (fault) return { ok: false, ...fault };
  const st = parser.parse(text)?.Envelope?.Body?.getStatusCdrResponse?.statusCdr;
  if (!st?.content) return { ok: false, code: String(st?.statusCode ?? ""), message: String(st?.statusMessage ?? "SUNAT no devolvió el CDR.") };
  return { ok: true, cdr: readCdr(String(st.content)) };
}
