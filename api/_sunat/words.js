// Monto en letras para la leyenda 1000 del comprobante: "SON CIENTO DIECIOCHO CON 50/100 SOLES".
const UNIDADES = ["", "UN", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE", "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE",
  "DIECISÉIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE", "VEINTE", "VEINTIÚN", "VEINTIDÓS", "VEINTITRÉS", "VEINTICUATRO", "VEINTICINCO", "VEINTISÉIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE"];
const DECENAS = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
const CENTENAS = ["", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS"];

function hasta999(n) {
  if (n === 100) return "CIEN";
  const c = Math.floor(n / 100), r = n % 100;
  const parts = [];
  if (c) parts.push(CENTENAS[c]);
  if (r) parts.push(r < 30 ? UNIDADES[r] : (r % 10 ? `${DECENAS[Math.floor(r / 10)]} Y ${UNIDADES[r % 10]}` : DECENAS[Math.floor(r / 10)]));
  return parts.join(" ");
}

export function numberToWords(n) {
  n = Math.floor(n);
  if (n === 0) return "CERO";
  const millones = Math.floor(n / 1_000_000), miles = Math.floor((n % 1_000_000) / 1000), resto = n % 1000;
  const parts = [];
  if (millones) parts.push(millones === 1 ? "UN MILLÓN" : `${numberToWords(millones)} MILLONES`);
  if (miles) parts.push(miles === 1 ? "MIL" : `${hasta999(miles).replace(/\bUN$/, "UN")} MIL`);
  if (resto) parts.push(hasta999(resto));
  return parts.join(" ");
}

export function amountInWords(amount, currency = "SOLES") {
  const cents = Math.round((Number(amount) + Number.EPSILON) * 100);
  const entero = Math.floor(cents / 100), dec = String(cents % 100).padStart(2, "0");
  const palabras = numberToWords(entero).replace(/\bVEINTIÚN$/, "VEINTIUNO").replace(/\bUN$/, "UNO");   // "UNO", "TREINTA Y UNO", "VEINTIUNO"
  return `SON ${palabras} CON ${dec}/100 ${currency}`;
}
