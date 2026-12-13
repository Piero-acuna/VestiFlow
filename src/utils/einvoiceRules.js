// ─────────────────────────────────────────────────────────────────────────────
// src/utils/einvoiceRules.js — reglas SUNAT puras (sin Node ni red)
// UNA sola fuente: las usa la pantalla (para avisar al cajero) y el servidor
// (api/_einvoice.js, que es quien manda). Si cambia una regla, cambia aquí.
// ─────────────────────────────────────────────────────────────────────────────
export const BOLETA_ID_THRESHOLD = 700;     // SUNAT: la boleta que SUPERA S/ 700 debe identificar al cliente

// Sin caracteres de control (un \u0000 o similar dejaría el XML inválido) y con espacios normalizados.
// eslint-disable-next-line no-control-regex -- justamente se buscan los caracteres de control para quitarlos
export const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim().slice(0, max);

export function isValidRuc(ruc) {
  const s = String(ruc || "");
  if (!/^\d{11}$/.test(s) || !/^(10|15|17|20)/.test(s)) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = w.reduce((a, wi, i) => a + wi * Number(s[i]), 0);
  const r = 11 - (sum % 11);
  return Number(s[10]) === (r === 10 ? 0 : r === 11 ? 1 : r);
}
export const isValidDni = (s) => /^\d{8}$/.test(String(s || ""));

/**
 * Valida y normaliza al cliente según el tipo de comprobante y el total.
 * @returns {{ ok: true, customer } | { ok: false, error }}
 */
export function normalizeCustomer(input = {}, { docType, total }) {
  const type = String(input.docType ?? "").trim();
  const number = clean(input.docNumber, 15).toUpperCase();
  const name = clean(input.name, 200);
  const address = clean(input.address, 250);
  const email = clean(input.email, 120).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "El correo del cliente no es válido." };

  if (docType === "factura") {
    if (type !== "6" || !isValidRuc(number)) return { ok: false, error: "La factura necesita el RUC del cliente (11 dígitos válidos)." };
    if (!name) return { ok: false, error: "Escribe la razón social del cliente." };
    if (!address) return { ok: false, error: "La factura necesita la dirección fiscal del cliente." };
    return { ok: true, customer: { docType: "6", docNumber: number, name, address, email } };
  }

  // Boleta
  if (type === "-" || type === "") {
    if (total > BOLETA_ID_THRESHOLD) {
      return { ok: false, error: `La boleta supera S/ ${BOLETA_ID_THRESHOLD}: SUNAT exige identificar al cliente (DNI, carnet de extranjería o pasaporte).` };
    }
    return { ok: true, customer: { docType: "-", docNumber: "-", name: name || "CLIENTES VARIOS", address, email } };
  }
  if (type === "1") {
    if (!isValidDni(number)) return { ok: false, error: "El DNI debe tener 8 dígitos." };
  } else if (type === "4") {
    if (!/^[A-Z0-9]{9,12}$/.test(number)) return { ok: false, error: "El carnet de extranjería no es válido (9 a 12 caracteres)." };
  } else if (type === "7") {
    if (!/^[A-Z0-9]{5,12}$/.test(number)) return { ok: false, error: "El pasaporte no es válido (5 a 12 caracteres)." };
  } else if (type === "6") {
    if (!isValidRuc(number)) return { ok: false, error: "El RUC no es válido (11 dígitos)." };
  } else {
    return { ok: false, error: "Tipo de documento del cliente no válido." };
  }
  if (!name) return { ok: false, error: "Escribe el nombre del cliente." };
  return { ok: true, customer: { docType: type, docNumber: number, name, address, email } };
}

