// ─────────────────────────────────────────────────────────────────────────────
// api/_einvoice.js — piezas puras de la facturación electrónica SUNAT (sin red ni BD)
//
// Vestiflow emite DIRECTO a SUNAT (SEE – Del Contribuyente): arma el XML UBL 2.1, lo firma con el
// certificado digital de la empresa y lo envía al servicio SOAP de SUNAT (ver api/_sunat/*).
// Aquí viven: el cifrado de credenciales, las reglas de cliente, el cálculo de IGV, el QR y la hora de Lima.
// ─────────────────────────────────────────────────────────────────────────────
import crypto from "node:crypto";
import { BOLETA_ID_THRESHOLD, isValidRuc, isValidDni, normalizeCustomer, clean } from "../src/utils/einvoiceRules.js";
import { ANON_CUSTOMER_DOC, DOC_CODES } from "./_sunat/ubl.js";
export { BOLETA_ID_THRESHOLD, isValidRuc, isValidDni, normalizeCustomer, clean };
export { amountInWords } from "./_sunat/words.js";

export const IGV_RATE = 18;                 // %
export const DOC_TYPES = { factura: 1, boleta: 2 };

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const round10 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e10) / 1e10;

// ── Cifrado de credenciales en reposo (clave SOL, certificado .pfx y su clave) ───────────────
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
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("Credencial ilegible: vuelve a guardarla en Panel → Facturación.");
  const d = crypto.createDecipheriv("aes-256-gcm", encKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}

// ── Montos: los precios de la tienda YA incluyen IGV (18%) ───────────────────────────────────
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
    const lineValue = round2(lineTotal / f);
    const igv = round2(lineTotal - lineValue);
    totalGravada += lineValue; totalIgv += igv; total += lineTotal;
    return {
      sku: clean(l.sku, 30), description: clean(l.description, 250) || "Prenda", qty,
      unitValue: round10(lineValue / qty),     // valor unitario (sin IGV)
      unitPrice: round10(lineTotal / qty),     // precio unitario (con IGV)
      lineValue, igv, total: lineTotal,
    };
  });
  return { items, totalGravada: round2(totalGravada), totalIgv: round2(totalIgv), total: round2(total) };
}

/** Texto del QR de la representación impresa (formato SUNAT): RUC|TIPO|SERIE|NÚMERO|IGV|TOTAL|FECHA|TIPO DOC CLIENTE|N.º DOC CLIENTE| */
export function buildQrText({ ruc, docType, serie, numero, igv, total, issueDate, customer }) {
  const c = customer.docType === "-" ? ANON_CUSTOMER_DOC : { type: customer.docType, number: customer.docNumber };
  return [ruc, DOC_CODES[docType], serie, numero, round2(igv).toFixed(2), round2(total).toFixed(2), issueDate, c.type, c.number].join("|") + "|";
}

/** Fecha y hora en Lima: { date: "YYYY-MM-DD", time: "HH:MM:SS" } */
export function limaDateTime(ms = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
}

/** ¿Falta algo para poder emitir? → lista legible (vacía = listo). */
export function missingForEmission(cfg) {
  const m = [];
  if (!cfg.ruc) m.push("RUC");
  if (!cfg.razon_social) m.push("razón social");
  if (!cfg.direccion) m.push("dirección fiscal");
  if (!cfg.ubigeo) m.push("ubigeo");
  if (!cfg.cert_pfx_enc || !cfg.cert_pass_enc) m.push("certificado digital");
  if (cfg.environment === "produccion" && (!cfg.sol_user || !cfg.sol_pass_enc)) m.push("usuario y clave SOL");
  return m;
}
