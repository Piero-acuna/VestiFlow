// Facturación electrónica SUNAT DIRECTA: XML UBL 2.1, firma digital, SOAP y endpoints — sin red ni Supabase reales.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { XMLParser } from "fast-xml-parser";
import {
  encryptSecret, decryptSecret, isValidRuc, isValidDni, normalizeCustomer, computeDocument, amountInWords, buildQrText, limaDateTime,
} from "../../api/_einvoice.js";
import { buildInvoiceXml } from "../../api/_sunat/ubl.js";
import { loadPfx, createTestPfx, signInvoiceXml, verifySignedXml } from "../../api/_sunat/sign.js";
import { zipXml, readCdr, parseFault, fileBaseName, ENDPOINTS } from "../../api/_sunat/soap.js";
import { createHandler as emitHandler } from "../../api/einvoice-emit.js";
import { createHandler as settingsHandler } from "../../api/einvoice-settings.js";
import { makeRes, makeReq } from "./helpers.mjs";

process.env.EINVOICE_ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const CID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const OTHER_CID = "11111111-2222-4333-8444-555555555555";
const RUC = "20600695771";
const SOL_PASS = "claveSOL#2026";
const xp = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false });

const TEST = createTestPfx({ commonName: "VESTIFLOW PRUEBAS", password: "pfx-pass" });
const REAL = createTestPfx({ commonName: "EMPRESA REAL SAC", password: "real-pass" });      // "certificado real": otro nombre
const CERT = loadPfx(TEST.pfxBase64, TEST.password);

// ═══ Piezas puras ═══════════════════════════════════════════════════════════
test("monto en letras (leyenda 1000)", () => {
  assert.equal(amountInWords(118), "SON CIENTO DIECIOCHO CON 00/100 SOLES");
  assert.equal(amountInWords(1234.5), "SON MIL DOSCIENTOS TREINTA Y CUATRO CON 50/100 SOLES");
  assert.equal(amountInWords(21), "SON VEINTIUNO CON 00/100 SOLES");
  assert.equal(amountInWords(100), "SON CIEN CON 00/100 SOLES");
  assert.equal(amountInWords(21000.05), "SON VEINTIÚN MIL CON 05/100 SOLES");
  assert.equal(amountInWords(1_000_000), "SON UN MILLÓN CON 00/100 SOLES");
  assert.equal(amountInWords(0.99), "SON CERO CON 99/100 SOLES");
});

test("RUC/DNI y reglas del cliente (compartidas con la pantalla)", () => {
  assert.ok(isValidRuc("20131312955")); assert.ok(isValidRuc(RUC)); assert.ok(!isValidRuc("20131312956")); assert.ok(!isValidRuc("12345678901"));
  assert.ok(isValidDni("12345678")); assert.ok(!isValidDni("1234567"));
  assert.ok(normalizeCustomer({ docType: "6", docNumber: RUC, name: "NUBEFACT SA", address: "Lima" }, { docType: "factura", total: 50 }).ok);
  assert.equal(normalizeCustomer({ docType: "1", docNumber: "12345678", name: "Juan", address: "x" }, { docType: "factura", total: 50 }).ok, false);
  assert.equal(normalizeCustomer({}, { docType: "boleta", total: 700 }).customer.docType, "-");
  assert.match(normalizeCustomer({}, { docType: "boleta", total: 700.01 }).error, /700/);
});

test("caracteres de control no llegan al XML (lo dejarían inválido)", () => {
  const c = normalizeCustomer({ docType: "1", docNumber: "12345678", name: "Ana\u0000 Pé\u0007rez" }, { docType: "boleta", total: 50 });
  assert.equal(c.customer.name, "Ana Pérez");
  assert.equal(computeDocument([{ description: "Polo\u0001\u001F M", qty: 1, total: 10 }]).items[0].description, "Polo M");
});

test("IGV: el precio ya incluye 18%; cada línea y el total cuadran exacto", () => {
  const c = computeDocument([{ description: "Polo", sku: "P1", qty: 1, total: 118 }]);
  assert.deepEqual([c.total, c.totalGravada, c.totalIgv], [118, 100, 18]);
  assert.equal(c.items[0].unitValue, 100); assert.equal(c.items[0].unitPrice, 118);
  const m = computeDocument([{ description: "A", qty: 3, total: 59.9 }, { description: "B", qty: 2, total: 39.9 }, { description: "C", qty: 1, total: 109 }]);
  assert.equal(m.total, 208.8); assert.equal(Math.round((m.totalGravada + m.totalIgv) * 100) / 100, m.total);
  for (const i of m.items) assert.equal(Math.round((i.lineValue + i.igv) * 100) / 100, i.total);
});

test("QR (formato SUNAT) y hora de Lima", () => {
  const qr = buildQrText({ ruc: RUC, docType: "factura", serie: "F001", numero: 7, igv: 18, total: 118, issueDate: "2026-12-10", customer: { docType: "6", docNumber: "20131312955" } });
  assert.equal(qr, `${RUC}|01|F001|7|18.00|118.00|2026-12-10|6|20131312955|`);
  assert.equal(buildQrText({ ruc: RUC, docType: "boleta", serie: "B001", numero: 1, igv: 9.15, total: 60, issueDate: "2026-12-10", customer: { docType: "-", docNumber: "-" } }), `${RUC}|03|B001|1|9.15|60.00|2026-12-10|0|-|`);
  assert.deepEqual(limaDateTime(Date.parse("2026-12-10T03:30:00Z")), { date: "2026-12-09", time: "22:30:00" });   // Lima = UTC-5
});

test("credenciales: cifrado AES-GCM, alteración detectada", () => {
  const enc = encryptSecret(SOL_PASS);
  assert.ok(enc.startsWith("v1:") && !enc.includes(SOL_PASS)); assert.equal(decryptSecret(enc), SOL_PASS);
  const p = enc.split(":"); p[3] = Buffer.from("x").toString("base64");
  assert.throws(() => decryptSecret(p.join(":"))); assert.throws(() => decryptSecret("basura"));
});

// ═══ XML UBL 2.1 ════════════════════════════════════════════════════════════
const ISSUER = { ruc: RUC, razonSocial: "VESTI & CÍA S.A.C.", nombreComercial: "Vesti <Moda>", ubigeo: "140101", direccion: "Av. Ejemplo 123", departamento: "LAMBAYEQUE", provincia: "CHICLAYO", distrito: "CHICLAYO", codLocal: "0000" };
const xml = (over = {}) => buildInvoiceXml({
  docType: "factura", issuer: ISSUER, customer: { docType: "6", docNumber: "20131312955", name: "SUNAT & CIA", address: "Jr. Prueba 1" }, serie: "F001", numero: 12,
  issueDate: "2026-12-10", issueTime: "10:30:00", computed: computeDocument([{ description: "Polo ]]> Oversize", sku: "POL-1", qty: 2, total: 118 }, { description: "Short", qty: 1, total: 59.9 }]),
  legend: amountInWords(177.9), ...over,
});

test("UBL: estructura de FACTURA según la guía SUNAT", () => {
  const inv = xp.parse(xml()).Invoice;
  assert.equal(inv.UBLVersionID, "2.1"); assert.equal(inv.CustomizationID, "2.0"); assert.equal(inv.ID, "F001-12");
  assert.equal(inv.IssueDate, "2026-12-10"); assert.equal(inv.IssueTime, "10:30:00");
  assert.equal(inv.InvoiceTypeCode["#text"], "01"); assert.equal(inv.InvoiceTypeCode["@_listID"], "0101");
  assert.equal(inv.Note["@_languageLocaleID"], "1000"); assert.match(inv.Note["#text"], /^SON CIENTO SETENTA Y SIETE CON 90\/100 SOLES$/);
  assert.equal(inv.DocumentCurrencyCode, "PEN");
  const sup = inv.AccountingSupplierParty.Party;
  assert.equal(sup.PartyIdentification.ID["#text"], RUC); assert.equal(sup.PartyIdentification.ID["@_schemeID"], "6");
  assert.equal(sup.PartyLegalEntity.RegistrationName, "VESTI & CÍA S.A.C."); assert.equal(sup.PartyName.Name, "Vesti <Moda>");
  assert.equal(sup.PartyLegalEntity.RegistrationAddress.ID, "140101"); assert.equal(sup.PartyLegalEntity.RegistrationAddress.AddressTypeCode, "0000");
  const cus = inv.AccountingCustomerParty.Party;
  assert.equal(cus.PartyIdentification.ID["@_schemeID"], "6"); assert.equal(cus.PartyIdentification.ID["#text"], "20131312955"); assert.equal(cus.PartyLegalEntity.RegistrationName, "SUNAT & CIA");
  assert.equal(inv.PaymentTerms.PaymentMeansID, "Contado");
  assert.equal(inv.TaxTotal.TaxAmount["#text"], "27.14");                                    // IGV total
  assert.equal(inv.LegalMonetaryTotal.PayableAmount["#text"], "177.90");
  assert.equal(inv.LegalMonetaryTotal.TaxInclusiveAmount["#text"], "177.90");
  assert.equal(inv.LegalMonetaryTotal.LineExtensionAmount["#text"], "150.76");
  assert.equal(inv.TaxTotal.TaxSubtotal.TaxCategory.TaxScheme.ID, "1000"); assert.equal(inv.TaxTotal.TaxSubtotal.TaxCategory.TaxScheme.TaxTypeCode, "VAT");
  const lines = [].concat(inv.InvoiceLine); assert.equal(lines.length, 2);
  assert.equal(lines[0].InvoicedQuantity["@_unitCode"], "NIU"); assert.equal(lines[0].InvoicedQuantity["#text"], "2");
  assert.equal(lines[0].PricingReference.AlternativeConditionPrice.PriceAmount["#text"], "59.00");   // precio con IGV
  assert.equal(lines[0].PricingReference.AlternativeConditionPrice.PriceTypeCode, "01");
  assert.equal(lines[0].Price.PriceAmount["#text"], "50.00");                                          // valor unitario
  assert.equal(lines[0].TaxTotal.TaxSubtotal.TaxCategory.TaxExemptionReasonCode, "10");
  assert.equal(lines[0].Item.Description, "Polo ]]&gt; Oversize");                                     // CDATA a salvo de "]]>"
  assert.equal(lines[0].Item.SellersItemIdentification.ID, "POL-1");
  assert.equal(lines[1].Item.SellersItemIdentification, undefined);
});

test("UBL: boleta a clientes varios (tipo 0 / '-'), sin forma de pago, tipo 03", () => {
  const inv = xp.parse(xml({ docType: "boleta", serie: "B001", numero: 3, customer: { docType: "-", docNumber: "-", name: "CLIENTES VARIOS" } })).Invoice;
  assert.equal(inv.InvoiceTypeCode["#text"], "03"); assert.equal(inv.ID, "B001-3");
  const id = inv.AccountingCustomerParty.Party.PartyIdentification.ID;
  assert.equal(id["@_schemeID"], "0"); assert.equal(id["#text"], "-");
  assert.equal(inv.PaymentTerms, undefined);
  const dni = xp.parse(xml({ docType: "boleta", customer: { docType: "1", docNumber: "12345678", name: "Ana Pérez" } })).Invoice.AccountingCustomerParty.Party.PartyIdentification.ID;
  assert.equal(dni["@_schemeID"], "1"); assert.equal(dni["#text"], "12345678");
});

test("UBL: el XML es bien formado y el nombre del archivo sigue el patrón de SUNAT", () => {
  assert.doesNotThrow(() => xp.parse(xml()));
  assert.equal(fileBaseName(RUC, "01", "F001", 12), `${RUC}-01-F001-12`);
});

// ═══ Firma digital ══════════════════════════════════════════════════════════
test("certificado .pfx: se lee, clave incorrecta y archivo inválido dan mensajes claros", () => {
  assert.equal(CERT.subject, "VESTIFLOW PRUEBAS"); assert.ok(CERT.notAfter > new Date()); assert.ok(CERT.certPem.includes("BEGIN CERTIFICATE")); assert.ok(CERT.keyPem.includes("PRIVATE KEY"));
  assert.throws(() => loadPfx(TEST.pfxBase64, "otra-clave"), /clave del certificado/);
  assert.throws(() => loadPfx(Buffer.from("no es un pfx").toString("base64"), "x"), /no es un certificado/);
});

test("firma: válida, dentro de ExtensionContent, con el certificado, y cualquier alteración la rompe", () => {
  const { xml: signed, digestValue } = signInvoiceXml(xml(), CERT);
  assert.ok(verifySignedXml(signed, CERT.certPem));
  assert.ok(digestValue.length > 20);
  const doc = xp.parse(signed).Invoice;
  const sig = doc.UBLExtensions.UBLExtension.ExtensionContent.Signature;
  assert.equal(sig["@_Id"], "SIGN-VESTIFLOW");
  assert.equal(sig.SignedInfo.CanonicalizationMethod["@_Algorithm"], "http://www.w3.org/TR/2001/REC-xml-c14n-20010315");
  assert.equal(sig.SignedInfo.SignatureMethod["@_Algorithm"], "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256");
  assert.equal(sig.SignedInfo.Reference["@_URI"], "");
  assert.ok(sig.KeyInfo.X509Data.X509Certificate.length > 100);
  assert.match(signed, /<cbc:URI>#SIGN-VESTIFLOW<\/cbc:URI>/);       // la referencia de cac:Signature apunta a la firma
  assert.equal(verifySignedXml(signed.replace("177.90", "17.90"), CERT.certPem), false, "cambiar un monto invalida la firma");
  assert.equal(verifySignedXml(signed, REAL_CERT().certPem), false, "otro certificado no valida");
});
const REAL_CERT = (() => { let c; return () => (c ??= loadPfx(REAL.pfxBase64, REAL.password)); })();

test("firma: SHA-1 disponible por si SUNAT lo exigiera", () => {
  const { xml: s1 } = signInvoiceXml(xml(), CERT, "sha1");
  assert.match(s1, /rsa-sha1/); assert.ok(verifySignedXml(s1, CERT.certPem));
});

// ═══ SOAP / CDR ═════════════════════════════════════════════════════════════
const cdrXml = (code, description, notes = []) => `<?xml version="1.0" encoding="UTF-8"?>
<ar:ApplicationResponse xmlns:ar="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:ID>1</cbc:ID>${notes.map((n) => `<cbc:Note>${n}</cbc:Note>`).join("")}
<cac:DocumentResponse><cac:Response><cbc:ReferenceID>B001-1</cbc:ReferenceID><cbc:ResponseCode listAgencyName="PE:SUNAT">${code}</cbc:ResponseCode><cbc:Description>${description}</cbc:Description></cac:Response></cac:DocumentResponse>
</ar:ApplicationResponse>`;
const cdrB64 = (code, description, notes) => Buffer.from(zipSync({ "R-test.xml": strToU8(cdrXml(code, description, notes)) })).toString("base64");

test("CDR: se lee el código, la descripción y las observaciones", () => {
  const ok = readCdr(cdrB64("0", "La Boleta numero B001-1, ha sido aceptada", ["4002 - El dato ingresado como atributo @name no cumple"]));
  assert.equal(ok.responseCode, "0"); assert.match(ok.description, /aceptada/); assert.equal(ok.notes.length, 1); assert.equal(ok.referenceId, "B001-1"); assert.ok(ok.cdrXml.includes("ApplicationResponse"));
  assert.throws(() => readCdr(Buffer.from(zipSync({ "x.txt": strToU8("hola") })).toString("base64")), /no contiene/);
});

test("falla SOAP de SUNAT: se extrae código y mensaje", () => {
  const f = parseFault(`<soap-env:Envelope xmlns:soap-env="http://schemas.xmlsoap.org/soap/envelope/"><soap-env:Body><soap-env:Fault><faultcode>soap-env:Client.0111</faultcode><faultstring>No tiene el perfil para enviar comprobantes electrónicos</faultstring></soap-env:Fault></soap-env:Body></soap-env:Envelope>`);
  assert.deepEqual(f, { code: "0111", message: "No tiene el perfil para enviar comprobantes electrónicos" });
  assert.equal(parseFault("<a/>"), null);
});

// ═══ Doble de Supabase en memoria ═══════════════════════════════════════════
function makeStore(o = {}) {
  const t = {
    users: [{ id: CID, company_id: CID, role: "owner", active: true, permissions: {}, name: "Dueño" },
            { id: "emp-1", company_id: CID, role: "empleado", active: true, permissions: { registrar_ventas: true }, name: "Cajera" },
            { id: "emp-2", company_id: CID, role: "empleado", active: true, permissions: { ver_inventario: true }, name: "Sin permiso" },
            { id: "ajeno", company_id: OTHER_CID, role: "owner", active: true, permissions: {}, name: "Otro dueño" }],
    transactions: o.transactions ?? [],
    company_einvoice_settings: o.settings === null ? [] : [{
      company_id: CID, enabled: true, environment: "beta", ruc: RUC, razon_social: "VESTI SAC", nombre_comercial: null, direccion: "Av. Ejemplo 123", ubigeo: "140101",
      departamento: "LAMBAYEQUE", provincia: "CHICLAYO", distrito: "CHICLAYO", cod_local: "0000", sol_user: null, sol_pass_enc: null,
      cert_pfx_enc: encryptSecret(TEST.pfxBase64), cert_pass_enc: encryptSecret(TEST.password), cert_subject: "VESTIFLOW PRUEBAS", cert_not_after: "2027-12-01T00:00:00Z",
      serie_boleta: "B001", serie_factura: "F001", ...(o.settings || {}) }],
    electronic_documents: [], einvoice_counters: [], electronic_document_files: [],
  };
  const unique = { electronic_documents: [["company_id", "environment", "source_key"], ["company_id", "environment", "serie", "numero"]] };
  class Q {
    constructor(table) { this.table = table; this.f = []; this.inF = null; }
    select(_c, opts) { this.opts = opts; return this; }
    eq(k, v) { this.f.push([k, v]); return this; }
    in(k, vs) { this.inF = [k, vs]; return this; }
    insert(row) { this.op = "insert"; this.row = row; return this; }
    update(obj) { this.op = "update"; this.obj = obj; return this; }
    upsert(rows, opts) { this.op = "upsert"; this.row = Array.isArray(rows) ? rows : [rows]; this.conflict = opts?.onConflict; return this; }
    single() { this.one = true; return this.run(); }
    maybeSingle() { this.one = true; return this.run(); }
    then(res, rej) { return this.run().then(res, rej); }
    match() { return t[this.table].filter((r) => this.f.every(([k, v]) => r[k] === v) && (!this.inF || this.inF[1].includes(r[this.inF[0]]))); }
    async run() {
      const rows = t[this.table];
      if (!rows) throw new Error(`tabla inesperada: ${this.table}`);
      if (this.op === "insert") {
        for (const keys of unique[this.table] || []) if (rows.some((r) => keys.every((k) => r[k] === this.row[k]))) return { data: null, error: { code: "23505", message: "duplicate key" } };
        const r = { id: randomUUID(), created_at: "2026-12-09T10:00:00Z", ...this.row }; rows.push(r); return { data: r, error: null };
      }
      if (this.op === "update") {
        const m = this.match();
        for (const keys of unique[this.table] || []) {
          for (const r of m) if (rows.some((x) => x !== r && keys.every((k) => x[k] === (k in this.obj ? this.obj[k] : r[k])))) return { data: null, error: { code: "23505", message: "duplicate key" } };
        }
        m.forEach((r) => Object.assign(r, this.obj)); return { data: this.one ? m[0] ?? null : m, error: null };
      }
      if (this.op === "upsert") {
        const keys = this.conflict.split(",");
        for (const nr of this.row) { const cur = rows.find((r) => keys.every((k) => r[k] === nr[k])); if (cur) Object.assign(cur, nr); else rows.push({ ...nr }); }
        return { data: null, error: null };
      }
      const m = this.match();
      if (this.opts?.head) return { count: m.length, data: null, error: null };
      return { data: this.one ? m[0] ?? null : m, error: null };
    }
  }
  return {
    t, from: (n) => new Q(n),
    rpc: async (name, args) => {
      if (name === "is_subscription_active") return { data: o.subscription !== false, error: null };
      if (name === "allocate_einvoice_number") {
        let c = t.einvoice_counters.find((x) => x.company_id === args.p_company && x.environment === args.p_env && x.serie === args.p_serie);
        if (!c) { c = { company_id: args.p_company, environment: args.p_env, serie: args.p_serie, last_number: 0 }; t.einvoice_counters.push(c); }
        c.last_number += 1; return { data: c.last_number, error: null };
      }
      throw new Error(`rpc inesperada: ${name}`);
    },
  };
}

const SALE = () => [{ id: "a1111111-1111-4111-8111-111111111111", company_id: CID, type: "venta", product: "Polo Oversize · M · Negro", sku: "POL-M-NEG", qty: 2, total: 118, client: "" }];
const SALE_IDS = ["a1111111-1111-4111-8111-111111111111"];

// "SUNAT" simulado: guarda cada petición SOAP y responde lo que diga el guion.
const soapOk = (code = "0", desc = "La Boleta numero B001-1, ha sido aceptada", notes) => ({ status: 200, text: `<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><br:sendBillResponse xmlns:br="http://service.sunat.gob.pe"><applicationResponse>${cdrB64(code, desc, notes)}</applicationResponse></br:sendBillResponse></S:Body></S:Envelope>` });
const soapFault = (code, msg) => ({ status: 500, text: `<soap-env:Envelope xmlns:soap-env="http://schemas.xmlsoap.org/soap/envelope/"><soap-env:Body><soap-env:Fault><faultcode>soap-env:Client.${code}</faultcode><faultstring>${msg}</faultstring></soap-env:Fault></soap-env:Body></soap-env:Envelope>` });
const statusOk = () => ({ status: 200, text: `<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><br:getStatusCdrResponse xmlns:br="http://service.sunat.gob.pe"><statusCdr><content>${cdrB64("0", "Aceptada (recuperada)")}</content><statusCode>0004</statusCode><statusMessage>ok</statusMessage></statusCdr></br:getStatusCdrResponse></S:Body></S:Envelope>` });
function makeSunat(script) {
  const calls = [];
  const fn = async (url, init) => {
    const body = String(init.body);
    const op = /<ser:(\w+)>/.exec(body)[1];
    calls.push({ url, op, action: init.headers.SOAPAction, body });
    const r = script(calls.length, op, body);
    if (r instanceof Error) throw r;
    return { status: r.status, text: async () => r.text };
  };
  fn.calls = calls;
  return fn;
}
/** Desarma lo que recibió "SUNAT": usuario, clave, nombre del zip y XML firmado. */
function inspect(call) {
  const user = /<wsse:Username>([^<]*)</.exec(call.body)?.[1];
  const pass = /<wsse:Password>([^<]*)</.exec(call.body)?.[1];
  const fileName = /<fileName>([^<]*)</.exec(call.body)?.[1];
  const content = /<contentFile>([^<]*)</.exec(call.body)?.[1];
  let files = null, xmlText = null;
  if (content) { files = unzipSync(Uint8Array.from(Buffer.from(content, "base64"))); xmlText = strFromU8(Object.values(files)[0]); }
  return { user, pass, fileName, files, xmlText };
}

async function emit(store, body, { fetchFn, user = CID, now } = {}) {
  const res = makeRes();
  const fx = fetchFn ?? makeSunat(() => soapOk());
  const logs = { info: [], warn: [], error: [] };
  await emitHandler({
    getAdmin: () => store, verify: async () => ({ id: user, email: "x@y.pe" }), limit: async () => false, fetchFn: fx,
    log: { info: (...a) => logs.info.push(a), warn: (...a) => logs.warn.push(a), error: (...a) => logs.error.push(a) }, now: () => now ?? Date.parse("2026-12-10T15:00:00Z"),
  })(makeReq({ companyId: CID, sourceIds: SALE_IDS, docType: "boleta", customer: {}, ...body }), res);
  return { res, fetchFn: fx, logs };
}
const PROD = (extra = {}) => ({ environment: "produccion", sol_user: "VESTIFLO", sol_pass_enc: encryptSecret(SOL_PASS), cert_pfx_enc: encryptSecret(REAL.pfxBase64), cert_pass_enc: encryptSecret(REAL.password), cert_subject: "EMPRESA REAL SAC", ...extra });

// ═══ /api/einvoice-emit ═════════════════════════════════════════════════════
test("emite una boleta en BETA: SUNAT recibe un zip bien nombrado con el XML FIRMADO y credenciales de pruebas", async () => {
  const store = makeStore({ transactions: SALE() });
  const { res, fetchFn, logs } = await emit(store, {});
  assert.equal(res.statusCode, 200); assert.equal(res.body.ok, true);
  const d = res.body.document;
  assert.deepEqual([d.serie, d.numero, d.status, d.environment, d.sunat_accepted, d.total], ["B001", 1, "issued", "beta", true, 118]);
  assert.equal(fetchFn.calls.length, 1);
  const c = fetchFn.calls[0]; assert.equal(c.url, ENDPOINTS.beta.bill); assert.equal(c.action, "urn:sendBill");
  const got = inspect(c);
  assert.equal(got.user, `${RUC}MODDATOS`); assert.equal(got.pass, "moddatos");
  assert.equal(got.fileName, `${RUC}-03-B001-1.zip`); assert.deepEqual(Object.keys(got.files), [`${RUC}-03-B001-1.xml`]);
  assert.ok(verifySignedXml(got.xmlText, CERT.certPem), "la firma del XML enviado es válida");
  const inv = xp.parse(got.xmlText).Invoice;
  assert.equal(inv.ID, "B001-1"); assert.equal(inv.InvoiceTypeCode["#text"], "03"); assert.equal(inv.IssueDate, "2026-12-10"); assert.equal(inv.IssueTime, "10:00:00");
  assert.equal(inv.LegalMonetaryTotal.PayableAmount["#text"], "118.00"); assert.equal(inv.Note["#text"], "SON CIENTO DIECIOCHO CON 00/100 SOLES");
  assert.equal(inv.AccountingCustomerParty.Party.PartyIdentification.ID["@_schemeID"], "0");
  assert.equal(inv.InvoiceLine.Item.Description, "Polo Oversize · M · Negro");
  // se guardó todo lo que hay que conservar
  const row = store.t.electronic_documents[0]; assert.equal(row.status, "issued"); assert.equal(row.sunat_code, "0"); assert.ok(row.doc_hash); assert.match(row.qr_text, new RegExp(`^${RUC}\\|03\\|B001\\|1\\|18\\.00\\|118\\.00\\|2026-12-10\\|0\\|-\\|$`));
  const f = store.t.electronic_document_files[0]; assert.equal(f.document_id, row.id); assert.equal(f.xml_signed, got.xmlText); assert.ok(f.cdr_xml.includes("ApplicationResponse"));
  assert.equal(f.document_data.items[0].qty, 2); assert.equal(f.document_data.totals.total, 118); assert.equal(f.document_data.issuer.ruc, RUC);
  // secretos fuera de respuesta, registros y logs
  const blob = JSON.stringify([res.body, store.t.electronic_documents, logs]);
  assert.ok(!blob.includes(SOL_PASS) && !blob.includes(TEST.password) && !blob.includes(TEST.pfxBase64));
});

test("PRODUCCIÓN: usa la clave SOL descifrada, el endpoint real y el certificado de la empresa", async () => {
  const store = makeStore({ transactions: SALE(), settings: PROD() });
  const { res, fetchFn } = await emit(store, { docType: "factura", customer: { docType: "6", docNumber: "20131312955", name: "SUNAT", address: "Av. Garcilaso 598" } },
    { fetchFn: makeSunat(() => soapOk("0", "La Factura numero F001-1, ha sido aceptada")) });
  assert.equal(res.statusCode, 200); assert.equal(res.body.document.environment, "produccion");
  const c = fetchFn.calls[0]; assert.equal(c.url, ENDPOINTS.produccion.bill);
  const got = inspect(c);
  assert.equal(got.user, `${RUC}VESTIFLO`); assert.equal(got.pass, SOL_PASS); assert.equal(got.fileName, `${RUC}-01-F001-1.zip`);
  assert.ok(verifySignedXml(got.xmlText, REAL_CERT().certPem)); assert.equal(verifySignedXml(got.xmlText, CERT.certPem), false);
  assert.equal(xp.parse(got.xmlText).Invoice.InvoiceTypeCode["#text"], "01");
});

test("idempotente: repetir devuelve el comprobante sin volver a SUNAT", async () => {
  const store = makeStore({ transactions: SALE() });
  await emit(store, {});
  const { res, fetchFn } = await emit(store, {});
  assert.equal(res.body.already, true); assert.equal(res.body.document.numero, 1);
  assert.equal(fetchFn.calls.length, 0); assert.equal(store.t.electronic_documents.length, 1); assert.equal(store.t.einvoice_counters[0].last_number, 1);
});

test("una venta probada en BETA se puede emitir de nuevo en PRODUCCIÓN con numeración independiente", async () => {
  const store = makeStore({ transactions: SALE() });
  assert.equal((await emit(store, {})).res.body.document.numero, 1);
  Object.assign(store.t.company_einvoice_settings[0], PROD());
  const r = await emit(store, {}, { fetchFn: makeSunat(() => soapOk()) });
  assert.equal(r.res.statusCode, 200); assert.equal(r.res.body.document.numero, 1); assert.equal(r.res.body.document.environment, "produccion");
  assert.equal(store.t.electronic_documents.length, 2);
});

test("validaciones SUNAT ANTES de gastar un número", async () => {
  const store = makeStore({ transactions: SALE() });
  const f = await emit(store, { docType: "factura", customer: { docType: "6", docNumber: "20131312956", name: "X", address: "Y" } });
  assert.equal(f.res.statusCode, 400); assert.match(f.res.body.error, /RUC/);
  const big = await emit(makeStore({ transactions: [{ ...SALE()[0], total: 800 }] }), {});
  assert.equal(big.res.statusCode, 400); assert.match(big.res.body.error, /700/);
  assert.equal(store.t.einvoice_counters.length, 0); assert.equal(f.fetchFn.calls.length, 0);
});

test("permisos, suscripción, configuración incompleta y ventas ajenas", async () => {
  const s1 = makeStore({ transactions: SALE() });
  for (const u of ["emp-2", "ajeno", "no-existe"]) assert.equal((await emit(s1, {}, { user: u })).res.statusCode, 403);
  assert.equal((await emit(makeStore({ transactions: SALE() }), {}, { user: "emp-1" })).res.statusCode, 200);
  assert.equal((await emit(makeStore({ transactions: SALE(), subscription: false }), {})).res.statusCode, 402);
  assert.equal((await emit(makeStore({ transactions: SALE(), settings: { enabled: false } }), {})).res.statusCode, 409);
  assert.equal((await emit(makeStore({ transactions: SALE(), settings: null }), {})).res.statusCode, 409);
  const sinCert = await emit(makeStore({ transactions: SALE(), settings: { cert_pfx_enc: null } }), {});
  assert.equal(sinCert.res.statusCode, 409); assert.match(sinCert.res.body.error, /certificado digital/);
  const sinSol = await emit(makeStore({ transactions: SALE(), settings: { environment: "produccion", sol_user: null } }), {});
  assert.match(sinSol.res.body.error, /SOL/);
  const sale = SALE()[0];
  assert.equal((await emit(makeStore({ transactions: [{ ...sale, company_id: OTHER_CID }] }), {})).res.statusCode, 404);
  assert.equal((await emit(makeStore({ transactions: [{ ...sale, type: "compra" }] }), {})).res.statusCode, 400);
  assert.equal((await emit(makeStore({ transactions: [sale] }), { sourceIds: ["no-es-uuid"] })).res.statusCode, 400);
  assert.equal((await emit(makeStore({ transactions: [sale] }), { docType: "nota" })).res.statusCode, 400);
});

test("SUNAT rechaza el acceso (0111): mensaje claro y el reintento reutiliza el número", async () => {
  const store = makeStore({ transactions: SALE() });
  const r1 = await emit(store, {}, { fetchFn: makeSunat(() => soapFault("0111", "No tiene el perfil para enviar comprobantes electrónicos")) });
  assert.equal(r1.res.statusCode, 422); assert.match(r1.res.body.error, /usuario y clave SOL/); assert.match(r1.res.body.error, /0111/);
  assert.equal(store.t.electronic_documents[0].status, "error");
  const r2 = await emit(store, {}, { fetchFn: makeSunat(() => soapOk()) });
  assert.equal(r2.res.statusCode, 200); assert.equal(r2.res.body.document.numero, 1); assert.equal(store.t.einvoice_counters[0].last_number, 1);
});

test("rechazo del comprobante (falla 2xxx o CDR 2xxx/3xxx) = error; observaciones (≥4000) = aceptado", async () => {
  const s1 = makeStore({ transactions: SALE() });
  const f = await emit(s1, {}, { fetchFn: makeSunat(() => soapFault("2335", "El comprobante tiene un dato inválido")) });
  assert.equal(f.res.statusCode, 422); assert.match(f.res.body.error, /2335/); assert.equal(s1.t.electronic_documents[0].sunat_accepted, false);
  const s2 = makeStore({ transactions: SALE() });
  const c = await emit(s2, {}, { fetchFn: makeSunat(() => soapOk("2800", "Rechazado por regla X")) });
  assert.equal(c.res.statusCode, 422); assert.match(c.res.body.error, /2800/); assert.equal(s2.t.electronic_document_files.length, 0);
  const s3 = makeStore({ transactions: SALE() });
  const o = await emit(s3, {}, { fetchFn: makeSunat(() => soapOk("0", "Aceptada", ["4002 - El dato ingresado como atributo @name no cumple con el formato establecido"])) });
  assert.equal(o.res.statusCode, 200); assert.match(s3.t.electronic_documents[0].sunat_description, /4002/);
  const s4 = makeStore({ transactions: SALE() });
  assert.equal((await emit(s4, {}, { fetchFn: makeSunat(() => soapOk("4000", "Aceptada con observación")) })).res.statusCode, 200);
});

test("corte de red: queda 'pending' (502); el reintento conserva número, fecha y cliente, y en producción recupera el CDR si SUNAT ya lo tenía (1033)", async () => {
  const store = makeStore({ transactions: SALE(), settings: PROD() });
  const r1 = await emit(store, { docType: "factura", customer: { docType: "6", docNumber: "20131312955", name: "SUNAT SA", address: "Av. 1" } },
    { fetchFn: makeSunat(() => new Error("fetch failed")), now: Date.parse("2026-12-10T15:00:00Z") });
  assert.equal(r1.res.statusCode, 502); assert.equal(r1.res.body.pending, true);
  assert.equal(store.t.electronic_documents[0].status, "pending");
  // al día siguiente, otro nombre de cliente: NO debe cambiar lo que SUNAT pudo haber recibido
  const script = makeSunat((n, op) => (op === "getStatusCdr" ? statusOk() : soapFault("1033", "El comprobante fue registrado previamente con otros datos")));
  const r2 = await emit(store, { docType: "factura", customer: { docType: "6", docNumber: "20131312955", name: "OTRO NOMBRE", address: "Av. 2" } }, { fetchFn: script, now: Date.parse("2026-12-11T15:00:00Z") });
  assert.equal(r2.res.statusCode, 200); assert.equal(r2.res.body.document.status, "issued"); assert.equal(r2.res.body.document.numero, 1);
  assert.deepEqual(script.calls.map((c) => c.op), ["sendBill", "getStatusCdr"]);
  const sent = xp.parse(inspect(script.calls[0]).xmlText).Invoice;
  assert.equal(sent.IssueDate, "2026-12-10", "misma fecha de emisión que el primer intento");
  assert.equal(sent.AccountingCustomerParty.Party.PartyLegalEntity.RegistrationName, "SUNAT SA", "mismo cliente que el primer intento");
  assert.match(script.calls[1].body, new RegExp(`<rucComprobante>${RUC}</rucComprobante><tipoComprobante>01</tipoComprobante><serieComprobante>F001</serieComprobante><numeroComprobante>1</numeroComprobante>`));
  assert.equal(script.calls[1].url, ENDPOINTS.produccion.consult);
  assert.equal(store.t.einvoice_counters[0].last_number, 1);
});

test("1033 en producción sin poder recuperar el CDR: error claro, número intacto", async () => {
  const store = makeStore({ transactions: SALE(), settings: PROD() });
  await emit(store, {}, { fetchFn: makeSunat(() => new Error("timeout")) });
  const r = await emit(store, {}, { fetchFn: makeSunat((n, op) => (op === "getStatusCdr" ? soapFault("0125", "No existe CDR") : soapFault("1033", "registrado previamente"))) });
  assert.equal(r.res.statusCode, 422); assert.match(r.res.body.error, /ya está registrado en SUNAT/);
  assert.equal(store.t.einvoice_counters[0].last_number, 1);
});

test("1033 en BETA: se toma el siguiente número y se reenvía (las pruebas no valen nada)", async () => {
  const store = makeStore({ transactions: SALE() });
  const script = makeSunat((n) => (n === 1 ? soapFault("1033", "registrado previamente") : soapOk()));
  const r = await emit(store, {}, { fetchFn: script });
  assert.equal(r.res.statusCode, 200); assert.equal(r.res.body.document.numero, 2);
  assert.equal(inspect(script.calls[1]).fileName, `${RUC}-03-B001-2.zip`);
});

test("no se puede cambiar el tipo de un intento pendiente", async () => {
  const store = makeStore({ transactions: SALE() });
  await emit(store, {}, { fetchFn: makeSunat(() => new Error("timeout")) });
  const r = await emit(store, { docType: "factura", customer: { docType: "6", docNumber: "20131312955", name: "X", address: "Y" } });
  assert.equal(r.res.statusCode, 409); assert.match(r.res.body.error, /boleta/);
});

test("dos ventas = dos números consecutivos; certificado vencido o credenciales ilegibles = 409 sin llamar a SUNAT", async () => {
  const sale2 = { ...SALE()[0], id: "b2222222-2222-4222-8222-222222222222" };
  const store = makeStore({ transactions: [...SALE(), sale2] });
  const a = await emit(store, {}); const b = await emit(store, { sourceIds: [sale2.id] });
  assert.deepEqual([a.res.body.document.numero, b.res.body.document.numero], [1, 2]);
  const vencido = await emit(makeStore({ transactions: SALE() }), {}, { now: Date.parse("2030-01-01T00:00:00Z") });
  assert.equal(vencido.res.statusCode, 409); assert.match(vencido.res.body.error, /vencido/); assert.equal(vencido.fetchFn.calls.length, 0);
  const roto = await emit(makeStore({ transactions: SALE(), settings: { cert_pass_enc: "v1:x:y:z" } }), {});
  assert.equal(roto.res.statusCode, 409); assert.equal(roto.fetchFn.calls.length, 0);
});

// ═══ /api/einvoice-settings ═════════════════════════════════════════════════
async function saveCfg(store, body, { user = CID, now } = {}) {
  const res = makeRes();
  await settingsHandler({ getAdmin: () => store, verify: async () => ({ id: user, email: "x@y.pe" }), limit: async () => false, log: { info() {}, error() {}, warn() {} }, now: () => now ?? Date.parse("2026-12-10T15:00:00Z") })(makeReq({ companyId: CID, ...body }), res);
  return res;
}
const EMISOR = { ruc: RUC, razonSocial: "  VESTI   SAC ", direccion: "Av. Ejemplo 123", ubigeo: "140101", departamento: "LAMBAYEQUE", provincia: "CHICLAYO", distrito: "CHICLAYO" };

test("config: guarda datos del emisor, series y certificado .pfx; todo lo secreto queda cifrado", async () => {
  const store = makeStore({ settings: null });
  const res = await saveCfg(store, { ...EMISOR, environment: "beta", pfxBase64: TEST.pfxBase64, pfxPassword: TEST.password, serieBoleta: "bbb1", serieFactura: "fff1", enabled: true });
  assert.equal(res.statusCode, 200); assert.deepEqual(res.body, { ok: true });
  const r = store.t.company_einvoice_settings[0];
  assert.deepEqual([r.ruc, r.razon_social, r.ubigeo, r.serie_boleta, r.serie_factura, r.enabled, r.cert_subject], [RUC, "VESTI SAC", "140101", "BBB1", "FFF1", true, "VESTIFLOW PRUEBAS"]);
  assert.equal(decryptSecret(r.cert_pfx_enc), TEST.pfxBase64); assert.equal(decryptSecret(r.cert_pass_enc), TEST.password);
  assert.ok(!JSON.stringify(r).includes(TEST.password) && !JSON.stringify(r).includes(TEST.pfxBase64));
  assert.ok(new Date(r.cert_not_after) > new Date("2026-12-10"));
});

test("config: clave SOL cifrada; los campos omitidos se conservan", async () => {
  const store = makeStore({ settings: PROD() });
  assert.equal((await saveCfg(store, { solUser: "nuevo01", solPass: "otraClave9" })).statusCode, 200);
  const r = store.t.company_einvoice_settings[0];
  assert.equal(r.sol_user, "NUEVO01"); assert.equal(decryptSecret(r.sol_pass_enc), "otraClave9");
  assert.equal(r.enabled, true); assert.equal(r.environment, "produccion"); assert.equal(r.razon_social, "VESTI SAC");
  assert.equal(JSON.stringify(r).includes("otraClave9"), false);
});

test("config: certificado con clave incorrecta, archivo inválido o vencido se rechazan", async () => {
  const store = makeStore({ settings: null });
  assert.match((await saveCfg(store, { pfxBase64: TEST.pfxBase64, pfxPassword: "mal" })).body.error, /clave del certificado/);
  assert.match((await saveCfg(store, { pfxBase64: Buffer.from("zzz").toString("base64"), pfxPassword: "x" })).body.error, /no es un certificado/);
  assert.match((await saveCfg(store, { pfxBase64: TEST.pfxBase64 })).body.error, /clave del certificado digital/);
  assert.match((await saveCfg(store, { pfxBase64: TEST.pfxBase64, pfxPassword: TEST.password }, { now: Date.parse("2030-01-01T00:00:00Z") })).body.error, /vencido/);
  assert.equal(store.t.company_einvoice_settings.length, 0);
});

test("config: certificado de PRUEBA solo en beta y NUNCA en producción", async () => {
  const store = makeStore({ settings: null });
  const gen = await saveCfg(store, { ...EMISOR, generateTestCertificate: true, enabled: true });
  assert.equal(gen.statusCode, 200);
  const r = store.t.company_einvoice_settings[0];
  assert.equal(r.cert_subject, "VESTIFLOW PRUEBAS"); assert.ok(loadPfx(decryptSecret(r.cert_pfx_enc), decryptSecret(r.cert_pass_enc)).certPem);
  assert.match((await saveCfg(store, { environment: "produccion", generateTestCertificate: true })).body.error, /solo se puede usar en el ambiente de pruebas/);
  const prod = await saveCfg(store, { environment: "produccion", solUser: "USER1", solPass: "pass1", enabled: true });
  assert.equal(prod.statusCode, 400); assert.match(prod.body.error, /certificado digital real/);
  const okProd = await saveCfg(store, { environment: "produccion", solUser: "USER1", solPass: "pass1", pfxBase64: REAL.pfxBase64, pfxPassword: REAL.password, enabled: true });
  assert.equal(okProd.statusCode, 200); assert.equal(store.t.company_einvoice_settings[0].environment, "produccion");
});

test("config: no se puede activar incompleto (qué falta) ni con datos inválidos", async () => {
  const store = makeStore({ settings: null });
  const a = await saveCfg(store, { enabled: true });
  assert.equal(a.statusCode, 400); assert.match(a.body.error, /RUC.*razón social.*dirección fiscal.*ubigeo.*certificado digital/);
  const prod = await saveCfg(store, { ...EMISOR, environment: "produccion", pfxBase64: REAL.pfxBase64, pfxPassword: REAL.password, enabled: true });
  assert.match(prod.body.error, /usuario y clave SOL/);
  for (const bad of [{ ruc: "20131312956" }, { ubigeo: "1401" }, { codLocal: "12" }, { solUser: "mal usuario!" }, { serieBoleta: "F001" }, { serieFactura: "B001" }, { environment: "otro" }]) {
    assert.equal((await saveCfg(store, bad)).statusCode, 400, JSON.stringify(bad));
  }
  assert.equal(store.t.company_einvoice_settings.length, 0);
});

test("config: solo el Dueño de ESA empresa", async () => {
  const store = makeStore({ settings: null });
  assert.equal((await saveCfg(store, EMISOR, { user: "emp-1" })).statusCode, 403);
  assert.equal((await saveCfg(store, EMISOR, { user: "ajeno" })).statusCode, 403);
  assert.equal(store.t.company_einvoice_settings.length, 0);
});

test("config: número inicial por ambiente; después de emitir queda bloqueado", async () => {
  const store = makeStore({ transactions: SALE() });
  assert.equal((await saveCfg(store, { startBoleta: 150 })).statusCode, 200);
  assert.equal(store.t.einvoice_counters.find((c) => c.serie === "B001" && c.environment === "beta").last_number, 149);
  assert.equal((await emit(store, {})).res.body.document.numero, 150);
  const blocked = await saveCfg(store, { startBoleta: 1 });
  assert.equal(blocked.statusCode, 409); assert.match(blocked.body.error, /ya emitió/);
  assert.equal((await saveCfg(store, { startFactura: 0 })).statusCode, 400);
});
