// Facturación electrónica SUNAT (Nubefact): piezas puras + endpoints, sin red ni Supabase reales.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  encryptSecret, decryptSecret, validateApiUrl, isValidRuc, isValidDni, normalizeCustomer, computeDocument,
  buildNubefactPayload, readNubefactResult, isAlreadyExists,
} from "../../api/_einvoice.js";
import { createHandler as emitHandler } from "../../api/einvoice-emit.js";
import { createHandler as settingsHandler } from "../../api/einvoice-settings.js";
import { makeRes, makeReq } from "./helpers.mjs";

process.env.EINVOICE_ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const CID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const OTHER_CID = "11111111-2222-4333-8444-555555555555";
const TOKEN = "tok_" + "a1b2c3d4e5".repeat(4);
const NUBE_URL = "https://api.nubefact.com/api/v1/abc-123-ruta";

// ═══ Piezas puras ═══════════════════════════════════════════════════════════
test("RUC: valida longitud, prefijo y dígito verificador", () => {
  assert.ok(isValidRuc("20131312955"));            // SUNAT
  assert.ok(isValidRuc("20600695771"));            // ejemplo de Nubefact
  assert.ok(!isValidRuc("20131312956"));           // dígito verificador mal
  assert.ok(!isValidRuc("12345678901"));           // prefijo inválido
  assert.ok(!isValidRuc("2013131295"));            // 10 dígitos
  assert.ok(!isValidRuc("abc"));
  assert.ok(isValidDni("12345678")); assert.ok(!isValidDni("1234567")); assert.ok(!isValidDni("1234567a"));
});

test("IGV: el precio ya incluye 18%; cada línea y el total cuadran exacto", () => {
  const c = computeDocument([{ description: "Polo", sku: "P1", qty: 1, total: 118 }]);
  assert.equal(c.total, 118); assert.equal(c.totalGravada, 100); assert.equal(c.totalIgv, 18);
  assert.equal(c.items[0].valor_unitario, 100); assert.equal(c.items[0].precio_unitario, 118);
  assert.equal(c.items[0].tipo_de_igv, 1); assert.equal(c.items[0].unidad_de_medida, "NIU");
  // varias líneas con redondeos feos: la suma de líneas == totales y gravada + igv == total
  const m = computeDocument([
    { description: "A", qty: 3, total: 59.9 }, { description: "B", qty: 2, total: 39.9 }, { description: "C", qty: 1, total: 109 },
  ]);
  assert.equal(Math.round((m.totalGravada + m.totalIgv) * 100) / 100, m.total);
  assert.equal(m.total, 208.8);
  assert.equal(m.items.reduce((s, i) => s + i.total, 0).toFixed(2), "208.80");
  for (const i of m.items) assert.equal(Math.round((i.subtotal + i.igv) * 100) / 100, i.total);
});

test("cliente · factura exige RUC válido, razón social y dirección", () => {
  const ok = normalizeCustomer({ docType: "6", docNumber: "20600695771", name: "NUBEFACT SA", address: "Av. X 123" }, { docType: "factura", total: 50 });
  assert.ok(ok.ok); assert.equal(ok.customer.docType, "6");
  for (const bad of [
    { docType: "1", docNumber: "12345678", name: "Juan", address: "x" },              // DNI no sirve para factura
    { docType: "6", docNumber: "20131312956", name: "X", address: "x" },              // RUC inválido
    { docType: "6", docNumber: "20600695771", name: "", address: "x" },
    { docType: "6", docNumber: "20600695771", name: "X", address: "" },
  ]) assert.equal(normalizeCustomer(bad, { docType: "factura", total: 50 }).ok, false);
});

test("cliente · boleta: 'varios' hasta S/ 700; por encima SUNAT exige identificar", () => {
  const v = normalizeCustomer({}, { docType: "boleta", total: 700 });
  assert.ok(v.ok); assert.equal(v.customer.docType, "-"); assert.equal(v.customer.name, "CLIENTES VARIOS");
  const big = normalizeCustomer({}, { docType: "boleta", total: 700.01 });
  assert.equal(big.ok, false); assert.match(big.error, /700/);
  assert.ok(normalizeCustomer({ docType: "1", docNumber: "12345678", name: "Ana Pérez" }, { docType: "boleta", total: 900 }).ok);
  assert.equal(normalizeCustomer({ docType: "1", docNumber: "1234", name: "Ana" }, { docType: "boleta", total: 900 }).ok, false);
  assert.equal(normalizeCustomer({ docType: "1", docNumber: "12345678", name: "" }, { docType: "boleta", total: 900 }).ok, false);
  assert.equal(normalizeCustomer({ docType: "-", email: "no-es-correo" }, { docType: "boleta", total: 10 }).ok, false);
});

test("RUTA: solo https y hosts de Nubefact (anti-SSRF)", () => {
  assert.ok(validateApiUrl(NUBE_URL).ok);
  assert.ok(validateApiUrl("https://miempresa.pse.pe/api/v1/xyz-123-abc").ok);
  for (const bad of ["http://api.nubefact.com/api/v1/abc-123-ruta", "https://evil.com/api/v1/abc-123-ruta", "https://nubefact.com.evil.com/api/v1/abc-123-ruta",
    "https://user:pw@api.nubefact.com/api/v1/abc-123-ruta", "https://api.nubefact.com:8443/api/v1/abc-123-ruta", "https://api.nubefact.com/otra/ruta",
    "https://169.254.169.254/api/v1/abc-123-ruta", "no-es-url", ""]) assert.equal(validateApiUrl(bad).ok, false, bad);
  assert.equal(validateApiUrl("https://api.nubefact.com/api/v1/abc-123-ruta/").url, NUBE_URL);
});

test("token: se cifra (AES-GCM), se descifra y una alteración se detecta", () => {
  const enc = encryptSecret(TOKEN);
  assert.ok(enc.startsWith("v1:")); assert.ok(!enc.includes(TOKEN));
  assert.equal(decryptSecret(enc), TOKEN);
  assert.notEqual(encryptSecret(TOKEN), enc, "IV distinto en cada cifrado");
  const parts = enc.split(":"); parts[3] = Buffer.from("manipulado").toString("base64");
  assert.throws(() => decryptSecret(parts.join(":")));
  assert.throws(() => decryptSecret("basura"));
});

test("payload de Nubefact: forma oficial", () => {
  const computed = computeDocument([{ description: "Polo M", sku: "P-M", qty: 2, total: 118 }]);
  const p = buildNubefactPayload({ docType: "boleta", serie: "BBB1", numero: 7, customer: { docType: "-", docNumber: "-", name: "CLIENTES VARIOS", address: "", email: "" }, computed, issueDate: "2026-12-09", sendToCustomer: true });
  assert.equal(p.operacion, "generar_comprobante"); assert.equal(p.tipo_de_comprobante, 2);
  assert.equal(p.serie, "BBB1"); assert.equal(p.numero, 7); assert.equal(p.fecha_de_emision, "09-12-2026");
  assert.equal(p.moneda, 1); assert.equal(p.porcentaje_de_igv, 18); assert.equal(p.total, 118);
  assert.equal(p.total_gravada, 100); assert.equal(p.total_igv, 18);
  assert.equal(p.enviar_automaticamente_a_la_sunat, true);
  assert.equal(p.enviar_automaticamente_al_cliente, false, "sin correo no se envía al cliente");
  assert.equal(p.items.length, 1);
  assert.equal(buildNubefactPayload({ docType: "factura", serie: "FFF1", numero: 1, customer: { docType: "6", docNumber: "20600695771", name: "X", address: "Y", email: "a@b.pe" }, computed, issueDate: "2026-12-09", sendToCustomer: true }).enviar_automaticamente_al_cliente, true);
});

test("lectura de la respuesta del proveedor", () => {
  const ok = readNubefactResult({ status: 200, data: { serie: "B001", numero: 5, enlace: "https://e/1", enlace_del_pdf: "https://e/1.pdf", aceptada_por_sunat: true, sunat_description: "La Boleta ... ha sido aceptada", sunat_responsecode: "0", codigo_hash: "h" } });
  assert.ok(ok.ok); assert.equal(ok.doc.numero, 5); assert.equal(ok.doc.sunat_accepted, true); assert.equal(ok.doc.pdf_url, "https://e/1.pdf");
  const bad = readNubefactResult({ status: 400, data: { errors: "Token no válido", codigo: 10 } });
  assert.equal(bad.ok, false); assert.equal(bad.code, "10");
  assert.equal(readNubefactResult({ status: 500, data: null }).ok, false);
  assert.ok(isAlreadyExists({ code: "23", message: "" })); assert.ok(isAlreadyExists({ code: "", message: "Este documento ya existe en NubeFact" }));
  assert.ok(!isAlreadyExists({ code: "10", message: "Token no válido" }));
});

// ═══ Doble de Supabase en memoria ═══════════════════════════════════════════
function makeStore(o = {}) {
  const t = {
    users: [{ id: CID, company_id: CID, role: "owner", active: true, permissions: {}, name: "Dueño" },
            { id: "emp-1", company_id: CID, role: "empleado", active: true, permissions: { registrar_ventas: true }, name: "Cajera" },
            { id: "emp-2", company_id: CID, role: "empleado", active: true, permissions: { ver_inventario: true }, name: "Sin permiso" },
            { id: "ajeno", company_id: OTHER_CID, role: "owner", active: true, permissions: {}, name: "Otro dueño" }],
    transactions: o.transactions ?? [],
    company_einvoice_settings: o.settings === null ? [] : [{ company_id: CID, enabled: true, api_url: NUBE_URL, token_enc: encryptSecret(TOKEN), token_last4: TOKEN.slice(-4), serie_boleta: "B001", serie_factura: "F001", send_to_customer: true, ...(o.settings || {}) }],
    electronic_documents: [], einvoice_counters: [],
  };
  const unique = { electronic_documents: [["company_id", "source_key"], ["company_id", "serie", "numero"]] };
  class Q {
    constructor(table) { this.table = table; this.f = []; this.inF = null; }
    select(_c, opts) { this.opts = opts; this.sel = true; return this; }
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
        for (const keys of unique[this.table] || []) {
          if (rows.some((r) => keys.every((k) => r[k] === this.row[k]))) return { data: null, error: { code: "23505", message: "duplicate key" } };
        }
        const r = { id: randomUUID(), created_at: "2026-12-09T10:00:00Z", ...this.row }; rows.push(r); return { data: r, error: null };
      }
      if (this.op === "update") {
        const m = this.match(); m.forEach((r) => Object.assign(r, this.obj)); return { data: this.one ? m[0] ?? null : m, error: null };
      }
      if (this.op === "upsert") {
        const keys = this.conflict.split(",");
        for (const nr of this.row) {
          const cur = rows.find((r) => keys.every((k) => r[k] === nr[k]));
          if (cur) Object.assign(cur, nr); else rows.push({ ...nr });
        }
        return { data: null, error: null };
      }
      const m = this.match();
      if (this.opts?.head) return { count: m.length, data: null, error: null };
      return { data: this.one ? m[0] ?? null : m, error: null };
    }
  }
  return {
    t,
    from: (n) => new Q(n),
    rpc: async (name, args) => {
      if (name === "is_subscription_active") return { data: o.subscription !== false, error: null };
      if (name === "allocate_einvoice_number") {
        let c = t.einvoice_counters.find((x) => x.company_id === args.p_company && x.serie === args.p_serie);
        if (!c) { c = { company_id: args.p_company, serie: args.p_serie, last_number: 0 }; t.einvoice_counters.push(c); }
        c.last_number += 1; return { data: c.last_number, error: null };
      }
      throw new Error(`rpc inesperada: ${name}`);
    },
  };
}

const SALE = () => [{ id: "a1111111-1111-4111-8111-111111111111", company_id: CID, type: "venta", product: "Polo Oversize · M · Negro", sku: "POL-M-NEG", qty: 2, total: 118, client: "" }];
const SALE_IDS = ["a1111111-1111-4111-8111-111111111111"];

function makeFetch(script) {
  const calls = [];
  const fn = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, headers: init.headers, body });
    const r = script(calls.length, body);
    if (r instanceof Error) throw r;
    return { status: r.status ?? 200, json: async () => r.json };
  };
  fn.calls = calls;
  return fn;
}
const OK = (n = 1, serie = "B001") => ({ json: { serie, numero: n, enlace: "https://nube/1", enlace_del_pdf: "https://nube/1.pdf", enlace_del_xml: "https://nube/1.xml", aceptada_por_sunat: true, sunat_description: "Aceptada", sunat_responsecode: "0" } });

async function emit(store, body, { fetchFn, user = CID, now } = {}) {
  const res = makeRes();
  const fx = fetchFn ?? makeFetch((n, b) => OK(b.numero, b.serie));
  const logs = { info: [], warn: [], error: [] };
  await emitHandler({
    getAdmin: () => store, verify: async () => ({ id: user, email: "x@y.pe" }), limit: async () => false, fetchFn: fx,
    log: { info: (...a) => logs.info.push(a), warn: (...a) => logs.warn.push(a), error: (...a) => logs.error.push(a) }, now: () => now ?? Date.parse("2026-12-09T15:00:00Z"),
  })(makeReq({ companyId: CID, sourceIds: SALE_IDS, docType: "boleta", customer: {}, ...body }), res);
  return { res, fetchFn: fx, logs };
}

// ═══ /api/einvoice-emit ═════════════════════════════════════════════════════
test("emite una boleta: monto desde la base, token en el header, numeración y respuesta", async () => {
  const store = makeStore({ transactions: SALE() });
  const { res, fetchFn, logs } = await emit(store, { customer: {} });
  assert.equal(res.statusCode, 200); assert.equal(res.body.ok, true);
  assert.equal(res.body.document.serie, "B001"); assert.equal(res.body.document.numero, 1);
  assert.equal(res.body.document.pdf_url, "https://nube/1.pdf"); assert.equal(res.body.document.sunat_accepted, true);
  assert.equal(fetchFn.calls.length, 1);
  const c = fetchFn.calls[0];
  assert.equal(c.url, NUBE_URL);
  assert.equal(c.headers.Authorization, `Token token="${TOKEN}"`);
  assert.equal(c.body.total, 118); assert.equal(c.body.total_gravada, 100); assert.equal(c.body.total_igv, 18);   // el monto sale de la BD
  assert.equal(c.body.fecha_de_emision, "09-12-2026"); assert.equal(c.body.cliente_tipo_de_documento, "-");
  assert.equal(c.body.items[0].descripcion, "Polo Oversize · M · Negro");
  const row = store.t.electronic_documents[0];
  assert.equal(row.status, "issued"); assert.equal(row.numero, 1); assert.deepEqual(row.source_ids, SALE_IDS);
  // el token jamás se filtra: ni en la respuesta, ni en el registro, ni en los logs
  const blob = JSON.stringify([res.body, store.t.electronic_documents, logs]);
  assert.ok(!blob.includes(TOKEN) && !blob.includes("Token token"));
});

test("factura con RUC: usa la serie F y el tipo 1", async () => {
  const store = makeStore({ transactions: SALE() });
  const { res, fetchFn } = await emit(store, { docType: "factura", customer: { docType: "6", docNumber: "20600695771", name: "NUBEFACT SA", address: "Av. Liberta 116" } },
    { fetchFn: makeFetch((n, b) => OK(b.numero, b.serie)) });
  assert.equal(res.statusCode, 200);
  assert.equal(fetchFn.calls[0].body.tipo_de_comprobante, 1); assert.equal(fetchFn.calls[0].body.serie, "F001");
  assert.equal(fetchFn.calls[0].body.cliente_numero_de_documento, "20600695771");
});

test("idempotente: repetir la petición devuelve el comprobante sin volver a emitir", async () => {
  const store = makeStore({ transactions: SALE() });
  await emit(store, {});
  const { res, fetchFn } = await emit(store, {});
  assert.equal(res.statusCode, 200); assert.equal(res.body.already, true); assert.equal(res.body.document.numero, 1);
  assert.equal(fetchFn.calls.length, 0, "no se llama de nuevo a Nubefact");
  assert.equal(store.t.electronic_documents.length, 1); assert.equal(store.t.einvoice_counters[0].last_number, 1);
});

test("la factura sin RUC válido se rechaza ANTES de gastar un número", async () => {
  const store = makeStore({ transactions: SALE() });
  const { res, fetchFn } = await emit(store, { docType: "factura", customer: { docType: "6", docNumber: "20131312956", name: "X", address: "Y" } });
  assert.equal(res.statusCode, 400); assert.match(res.body.error, /RUC/);
  assert.equal(fetchFn.calls.length, 0); assert.equal(store.t.einvoice_counters.length, 0); assert.equal(store.t.electronic_documents.length, 0);
});

test("boleta mayor a S/ 700 sin identificar al cliente se rechaza", async () => {
  const store = makeStore({ transactions: [{ ...SALE()[0], total: 800 }] });
  const { res } = await emit(store, { customer: {} });
  assert.equal(res.statusCode, 400); assert.match(res.body.error, /700/);
  assert.equal(store.t.einvoice_counters.length, 0);
});

test("permisos: sin 'registrar_ventas' o de otra empresa → 403; con permiso → 200", async () => {
  const s1 = makeStore({ transactions: SALE() });
  assert.equal((await emit(s1, {}, { user: "emp-2" })).res.statusCode, 403);
  assert.equal((await emit(s1, {}, { user: "ajeno" })).res.statusCode, 403);
  assert.equal((await emit(s1, {}, { user: "no-existe" })).res.statusCode, 403);
  assert.equal(s1.t.electronic_documents.length, 0);
  assert.equal((await emit(makeStore({ transactions: SALE() }), {}, { user: "emp-1" })).res.statusCode, 200);
});

test("suscripción vencida → 402; facturación desactivada o sin configurar → 409", async () => {
  assert.equal((await emit(makeStore({ transactions: SALE(), subscription: false }), {})).res.statusCode, 402);
  assert.equal((await emit(makeStore({ transactions: SALE(), settings: { enabled: false } }), {})).res.statusCode, 409);
  assert.equal((await emit(makeStore({ transactions: SALE(), settings: null }), {})).res.statusCode, 409);
});

test("ventas ajenas, inexistentes o que no son ventas no se facturan", async () => {
  const sale = SALE();
  assert.equal((await emit(makeStore({ transactions: [{ ...sale[0], company_id: OTHER_CID }] }), {})).res.statusCode, 404);
  assert.equal((await emit(makeStore({ transactions: [] }), {})).res.statusCode, 404);
  assert.equal((await emit(makeStore({ transactions: [{ ...sale[0], type: "compra" }] }), {})).res.statusCode, 400);
  const r = await emit(makeStore({ transactions: sale }), { sourceIds: ["no-es-uuid"] });
  assert.equal(r.res.statusCode, 400);
});

test("entrada inválida: tipo de comprobante y método", async () => {
  const store = makeStore({ transactions: SALE() });
  assert.equal((await emit(store, { docType: "nota" })).res.statusCode, 400);
  assert.equal((await emit(store, { sourceIds: [] })).res.statusCode, 400);
  const res = makeRes(); await emitHandler({ getAdmin: () => store, verify: async () => ({ id: CID }), limit: async () => false })(makeReq({}, "GET"), res);
  assert.equal(res.statusCode, 405);
});

test("Nubefact rechaza (token inválido): 422 con mensaje claro y el número se conserva para reintentar", async () => {
  const store = makeStore({ transactions: SALE() });
  const bad = makeFetch(() => ({ status: 401, json: { errors: "Token no válido", codigo: 10 } }));
  const r1 = await emit(store, {}, { fetchFn: bad });
  assert.equal(r1.res.statusCode, 422); assert.match(r1.res.body.error, /TOKEN/);
  assert.equal(store.t.electronic_documents[0].status, "error");
  // corregido el token, el reintento REUTILIZA el número 1 (no consume otro)
  const r2 = await emit(store, {}, { fetchFn: makeFetch((n, b) => OK(b.numero, b.serie)) });
  assert.equal(r2.res.statusCode, 200); assert.equal(r2.res.body.document.numero, 1);
  assert.equal(store.t.einvoice_counters[0].last_number, 1); assert.equal(store.t.electronic_documents.length, 1);
});

test("el reintento actualiza los datos del cliente corregidos", async () => {
  const store = makeStore({ transactions: SALE() });
  await emit(store, { docType: "factura", customer: { docType: "6", docNumber: "20600695771", name: "NOMBRE VIEJO", address: "Dir" } }, { fetchFn: makeFetch(() => ({ status: 400, json: { errors: "Dato inválido", codigo: 20 } })) });
  const r = await emit(store, { docType: "factura", customer: { docType: "6", docNumber: "20600695771", name: "NOMBRE NUEVO", address: "Dir" } });
  assert.equal(r.res.statusCode, 200);
  assert.equal(r.fetchFn.calls[0].body.cliente_denominacion, "NOMBRE NUEVO"); assert.equal(store.t.electronic_documents[0].customer_name, "NOMBRE NUEVO");
});

test("corte de red: queda 'pending' (502) y el reintento consulta a Nubefact en vez de duplicar", async () => {
  const store = makeStore({ transactions: SALE() });
  const down = makeFetch(() => { const e = new Error("fetch failed"); return e; });
  const r1 = await emit(store, {}, { fetchFn: down });
  assert.equal(r1.res.statusCode, 502); assert.equal(r1.res.body.pending, true);
  assert.equal(store.t.electronic_documents[0].status, "pending");
  // Nubefact sí lo había generado: al reintentar dice "ya existe" → se consulta y se enlaza el MISMO documento
  const script = makeFetch((n, b) => b.operacion === "consultar_comprobante"
    ? { json: { ...OK(1).json, total: 118, cliente_numero_de_documento: "-" } }
    : { status: 400, json: { errors: "Este documento ya existe en NubeFact", codigo: 23 } });
  const r2 = await emit(store, {}, { fetchFn: script });
  assert.equal(r2.res.statusCode, 200); assert.equal(r2.res.body.document.status, "issued"); assert.equal(r2.res.body.document.numero, 1);
  assert.deepEqual(script.calls.map((c) => c.body.operacion), ["generar_comprobante", "consultar_comprobante"]);
  assert.equal(store.t.einvoice_counters[0].last_number, 1);
});

test("si el número existente en Nubefact trae OTROS datos, no se enlaza (error)", async () => {
  const store = makeStore({ transactions: SALE() });
  await emit(store, {}, { fetchFn: makeFetch(() => new Error("timeout")) });
  const script = makeFetch((n, b) => b.operacion === "consultar_comprobante"
    ? { json: { ...OK(1).json, total: 999, cliente_numero_de_documento: "-" } }
    : { status: 400, json: { errors: "ya existe", codigo: 23 } });
  const r = await emit(store, {}, { fetchFn: script });
  assert.equal(r.res.statusCode, 422); assert.match(r.res.body.error, /otros datos/);
  assert.equal(store.t.electronic_documents[0].status, "error");
});

test("intento NUEVO cuyo número ya existe fuera de Vestiflow: se explica cómo ajustar el número inicial", async () => {
  const store = makeStore({ transactions: SALE() });
  const r = await emit(store, {}, { fetchFn: makeFetch(() => ({ status: 400, json: { errors: "El documento ya existe", codigo: 23 } })) });
  assert.equal(r.res.statusCode, 422); assert.match(r.res.body.error, /número inicial/);
  assert.equal(r.fetchFn.calls.length, 1, "no consulta: ese número no es nuestro");
});

test("no permite cambiar de tipo un intento pendiente (evita dos números para una venta)", async () => {
  const store = makeStore({ transactions: SALE() });
  await emit(store, {}, { fetchFn: makeFetch(() => new Error("timeout")) });
  const r = await emit(store, { docType: "factura", customer: { docType: "6", docNumber: "20600695771", name: "X", address: "Y" } });
  assert.equal(r.res.statusCode, 409); assert.match(r.res.body.error, /boleta/);
});

test("dos ventas = dos números consecutivos sin saltos", async () => {
  const sale2 = { ...SALE()[0], id: "b2222222-2222-4222-8222-222222222222" };
  const store = makeStore({ transactions: [...SALE(), sale2] });
  const a = await emit(store, {}); const b = await emit(store, { sourceIds: [sale2.id] });
  assert.deepEqual([a.res.body.document.numero, b.res.body.document.numero], [1, 2]);
});

test("el token guardado ilegible (clave cambiada) → 409 sin llamar a Nubefact", async () => {
  const store = makeStore({ transactions: SALE(), settings: { token_enc: "v1:xx:yy:zz" } });
  const r = await emit(store, {});
  assert.equal(r.res.statusCode, 409); assert.equal(r.fetchFn.calls.length, 0);
});

// ═══ /api/einvoice-settings ═════════════════════════════════════════════════
async function saveCfg(store, body, user = CID) {
  const res = makeRes();
  await settingsHandler({ getAdmin: () => store, verify: async () => ({ id: user, email: "x@y.pe" }), limit: async () => false, log: { info() {}, error() {}, warn() {} } })(makeReq({ companyId: CID, ...body }), res);
  return res;
}

test("config: el Dueño guarda; el token queda CIFRADO y nunca vuelve en la respuesta", async () => {
  const store = makeStore({ settings: null });
  const res = await saveCfg(store, { enabled: true, apiUrl: NUBE_URL + "/", token: TOKEN, serieBoleta: "bbb1", serieFactura: "fff1", sendToCustomer: false });
  assert.equal(res.statusCode, 200); assert.deepEqual(res.body, { ok: true });
  const row = store.t.company_einvoice_settings[0];
  assert.equal(row.api_url, NUBE_URL); assert.equal(row.serie_boleta, "BBB1"); assert.equal(row.serie_factura, "FFF1");
  assert.equal(row.enabled, true); assert.equal(row.send_to_customer, false); assert.equal(row.token_last4, TOKEN.slice(-4));
  assert.ok(!JSON.stringify(row).includes(TOKEN)); assert.equal(decryptSecret(row.token_enc), TOKEN);
});

test("config: token vacío conserva el anterior; se acepta pegar 'Token token=\"…\"'", async () => {
  const store = makeStore({});
  const before = store.t.company_einvoice_settings[0].token_enc;
  assert.equal((await saveCfg(store, { enabled: true, token: "", serieBoleta: "B002" })).statusCode, 200);
  assert.equal(store.t.company_einvoice_settings[0].token_enc, before); assert.equal(store.t.company_einvoice_settings[0].serie_boleta, "B002");
  await saveCfg(store, { token: `Token token="${TOKEN}zz"` });
  assert.equal(decryptSecret(store.t.company_einvoice_settings[0].token_enc), TOKEN + "zz");
});

test("config: rutas ajenas, series inválidas y activar sin credenciales se rechazan", async () => {
  const store = makeStore({ settings: null });
  assert.equal((await saveCfg(store, { enabled: true, apiUrl: "https://evil.com/api/v1/abc-123-ruta", token: TOKEN })).statusCode, 400);
  assert.equal((await saveCfg(store, { apiUrl: NUBE_URL, token: TOKEN, serieBoleta: "F001" })).statusCode, 400);
  assert.equal((await saveCfg(store, { apiUrl: NUBE_URL, token: TOKEN, serieFactura: "B001" })).statusCode, 400);
  assert.equal((await saveCfg(store, { apiUrl: NUBE_URL, token: "corto" })).statusCode, 400);
  assert.equal((await saveCfg(store, { enabled: true })).statusCode, 400, "no se puede activar sin RUTA y TOKEN");
  assert.equal(store.t.company_einvoice_settings.length, 0);
});

test("config: solo el Dueño de ESA empresa", async () => {
  const store = makeStore({ settings: null });
  assert.equal((await saveCfg(store, { apiUrl: NUBE_URL, token: TOKEN }, "emp-1")).statusCode, 403);
  assert.equal((await saveCfg(store, { apiUrl: NUBE_URL, token: TOKEN }, "ajeno")).statusCode, 403);
  assert.equal(store.t.company_einvoice_settings.length, 0);
});

test("config: número inicial de la serie solo si aún no emitió; después queda bloqueado", async () => {
  const store = makeStore({ transactions: SALE() });
  assert.equal((await saveCfg(store, { startBoleta: 150 })).statusCode, 200);
  assert.equal(store.t.einvoice_counters.find((c) => c.serie === "B001").last_number, 149);
  const r = await emit(store, {});
  assert.equal(r.res.body.document.numero, 150, "la primera boleta sale con el número inicial configurado");
  const blocked = await saveCfg(store, { startBoleta: 1 });
  assert.equal(blocked.statusCode, 409); assert.match(blocked.body.error, /ya emitió/);
  assert.equal((await saveCfg(store, { startFactura: 0 })).statusCode, 400);
});
