// ─────────────────────────────────────────────────────────────────────────────
// api/einvoice-emit.js        →  POST /api/einvoice-emit
//
// Emite una BOLETA o FACTURA electrónica DIRECTO a SUNAT para una venta ya registrada:
//   venta → XML UBL 2.1 → firma digital (certificado de la empresa) → zip → SOAP sendBill → CDR.
// Todo se arma EN EL SERVIDOR desde la base: el navegador solo manda qué ventas y los datos del
// cliente; nunca montos ni credenciales.
//
// Garantías:
//   1. Identidad y permiso: Dueño o empleado con "registrar_ventas" de ESA empresa. Suscripción activa.
//   2. Idempotente: una venta = un comprobante por ambiente. Repetir devuelve el emitido; un intento
//      a medias (corte de red) reutiliza el MISMO número, fecha y datos, y si SUNAT dice que ya lo tiene
//      (1033) se pide su CDR en vez de duplicar.
//   3. Numeración correlativa sin saltos ni repetidos (atómica por empresa + ambiente + serie).
//   4. Reglas SUNAT: factura con RUC válido; boleta > S/ 700 identificada; IGV por línea que cuadra.
//   5. Ambiente beta = pruebas de SUNAT (sin validez tributaria): se marca y no mezcla números con producción.
// ─────────────────────────────────────────────────────────────────────────────
import crypto from "node:crypto";
import { supabaseAdmin, verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { log as structuredLog } from "./_log.js";
import { DOC_TYPES, computeDocument, normalizeCustomer, decryptSecret, amountInWords, buildQrText, limaDateTime, missingForEmission } from "./_einvoice.js";
import { buildInvoiceXml, DOC_CODES } from "./_sunat/ubl.js";
import { loadPfx, signInvoiceXml } from "./_sunat/sign.js";
import { sendBill, getStatusCdr, zipXml, fileBaseName, BETA_SOL } from "./_sunat/soap.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LINES = 200;

const PUBLIC_FIELDS = ["id", "doc_type", "serie", "numero", "status", "environment", "total", "customer_name", "customer_doc_type", "customer_doc_number",
  "sunat_accepted", "sunat_code", "sunat_description", "error_message", "issue_date", "created_at"];
export const publicDoc = (row) => Object.fromEntries(PUBLIC_FIELDS.map((k) => [k, row?.[k] ?? null]));

/** SUNAT acepta con código 0 y con observaciones (≥ 4000). Los 2000–3999 son rechazos. */
const isAccepted = (code) => code === "0" || Number(code) >= 4000;

function friendlySunat({ code, message }) {
  if (/^01\d\d$/.test(code)) {
    return `SUNAT no aceptó el acceso (${code}): revisa tu usuario y clave SOL y que ese usuario tenga el perfil de envío de comprobantes electrónicos. ${message}`.trim();
  }
  return `SUNAT${code ? ` (${code})` : ""}: ${message}`.trim();
}

export function createHandler(overrides = {}) {
  const d = {
    getAdmin: supabaseAdmin, verify: verifyBearerToken, limit: rateLimited,
    fetchFn: (...a) => fetch(...a), log: structuredLog, now: () => Date.now(), ...overrides,
  };

  return async function handler(req, res) {
    if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Método no permitido." });
    if (await d.limit(req, res, { maxHits: 60, windowMs: 60_000, keyPrefix: "einvoice-emit:ip", failOpen: false })) return;

    try {
      const caller = await d.verify(req);
      if (await d.limit(req, res, { maxHits: 20, windowMs: 60_000, keyPrefix: "einvoice-emit:user", identity: caller.id, failOpen: false })) return;
      const admin = d.getAdmin();

      // ── 1. Entrada ──
      const { companyId, sourceIds, docType, customer: customerIn } = req.body || {};
      if (typeof companyId !== "string" || !UUID.test(companyId)) return res.status(400).json({ ok: false, error: "La empresa no es válida." });
      if (!Array.isArray(sourceIds) || sourceIds.length === 0 || sourceIds.length > MAX_LINES || !sourceIds.every((x) => typeof x === "string" && UUID.test(x))) {
        return res.status(400).json({ ok: false, error: "Indica las ventas a facturar." });
      }
      if (!(docType in DOC_TYPES)) return res.status(400).json({ ok: false, error: "Elige boleta o factura." });
      const ids = [...new Set(sourceIds.map((x) => x.toLowerCase()))].sort();

      // ── 2. Permiso (igual que la base: Dueño, o permiso EXPLÍCITO guardado) ──
      const { data: profile, error: pErr } = await admin.from("users").select("role, company_id, active, permissions, name").eq("id", caller.id).maybeSingle();
      if (pErr) throw pErr;
      const canSell = profile?.role === "owner" || profile?.permissions?.registrar_ventas === true;
      if (!profile || !profile.active || profile.company_id !== companyId || !canSell) {
        return res.status(403).json({ ok: false, error: "No tienes permiso para emitir comprobantes." });
      }

      // ── 3. Suscripción ──
      const { data: active, error: sErr } = await admin.rpc("is_subscription_active", { p_company: companyId });
      if (sErr) throw sErr;
      if (!active) return res.status(402).json({ ok: false, error: "Tu suscripción no está activa. Renueva tu plan para emitir comprobantes." });

      // ── 4. Configuración ──
      const { data: cfg, error: cfgErr } = await admin.from("company_einvoice_settings").select("*").eq("company_id", companyId).maybeSingle();
      if (cfgErr) throw cfgErr;
      if (!cfg || !cfg.enabled) return res.status(409).json({ ok: false, error: "La facturación electrónica no está activada. Configúrala en Panel → Facturación." });
      const falta = missingForEmission(cfg);
      if (falta.length) return res.status(409).json({ ok: false, error: `Falta completar en Panel → Facturación: ${falta.join(", ")}.` });
      const env = cfg.environment;

      // ── 5. Ventas (la fuente de verdad son las filas, no el navegador) ──
      const { data: rows, error: tErr } = await admin.from("transactions").select("id, type, product, sku, qty, total, client").in("id", ids).eq("company_id", companyId);
      if (tErr) throw tErr;
      if (!rows || rows.length !== ids.length) return res.status(404).json({ ok: false, error: "No se encontraron todas las ventas indicadas." });
      if (rows.some((r) => r.type !== "venta")) return res.status(400).json({ ok: false, error: "Solo se pueden facturar ventas." });
      if (rows.some((r) => !(Number(r.qty) > 0) || !(Number(r.total) > 0))) return res.status(400).json({ ok: false, error: "Hay líneas sin cantidad o sin importe: no se pueden facturar." });

      const computed = computeDocument(rows.map((r) => ({ description: r.product, sku: r.sku, qty: Number(r.qty), total: Number(r.total) })));
      const cust = normalizeCustomer(customerIn || {}, { docType, total: computed.total });
      if (!cust.ok) return res.status(400).json({ ok: false, error: cust.error });

      // ── 6. ¿Ya existe un comprobante (o un intento) de esta venta en este ambiente? ──
      const sourceKey = crypto.createHash("md5").update(ids.join(",")).digest("hex");
      const { data: existing, error: eErr } = await admin.from("electronic_documents").select("*").eq("company_id", companyId).eq("environment", env).eq("source_key", sourceKey).maybeSingle();
      if (eErr) throw eErr;
      if (existing?.status === "issued") return res.status(200).json({ ok: true, already: true, document: publicDoc(existing) });
      if (existing && existing.doc_type !== docType) {
        return res.status(409).json({ ok: false, error: `Esta venta ya tiene un intento de ${existing.doc_type} (${existing.serie}-${existing.numero}). Reintenta con ese mismo tipo.` });
      }

      // ── 7. Número, fecha y datos: se reutilizan los del intento anterior; si no, nuevos ──
      const retry = Boolean(existing);
      const pendingRetry = existing?.status === "pending";       // SUNAT pudo haberlo recibido: NO cambiar nada del contenido
      let customer = cust.customer;
      if (pendingRetry) customer = { docType: existing.customer_doc_type, docNumber: existing.customer_doc_number, name: existing.customer_name, address: existing.customer_address || "", email: existing.customer_email || "" };
      let doc = existing;
      const serie = retry ? existing.serie : (docType === "factura" ? cfg.serie_factura : cfg.serie_boleta);
      if (!retry) {
        const { data: numero, error: nErr } = await admin.rpc("allocate_einvoice_number", { p_company: companyId, p_serie: serie, p_env: env });
        if (nErr) throw nErr;
        const now = limaDateTime(d.now());
        const { data: created, error: iErr } = await admin.from("electronic_documents").insert({
          company_id: companyId, environment: env, doc_type: docType, serie, numero, status: "pending", source_ids: ids, source_key: sourceKey,
          customer_doc_type: customer.docType, customer_doc_number: customer.docNumber, customer_name: customer.name,
          customer_address: customer.address || null, customer_email: customer.email || null,
          total_gravada: computed.totalGravada, total_igv: computed.totalIgv, total: computed.total,
          issue_date: now.date, issue_time: now.time, created_by: profile.name || caller.email || caller.id,
        }).select().single();
        if (iErr) {
          if (iErr.code === "23505") return res.status(409).json({ ok: false, error: "Este comprobante ya se está emitiendo. Espera unos segundos y revisa el Historial." });
          throw iErr;
        }
        doc = created;
      }

      const save = async (fields) => {
        const { data, error } = await admin.from("electronic_documents").update({ ...fields, updated_at: new Date(d.now()).toISOString() }).eq("id", doc.id).select().single();
        if (error) throw error;
        doc = data;
        return data;
      };
      // Reintento de un intento RECHAZADO: los datos pueden haberse corregido.
      if (retry && !pendingRetry) {
        await save({
          customer_doc_type: customer.docType, customer_doc_number: customer.docNumber, customer_name: customer.name,
          customer_address: customer.address || null, customer_email: customer.email || null,
          total_gravada: computed.totalGravada, total_igv: computed.totalIgv, total: computed.total,
        });
      }

      // ── 8. Credenciales: certificado y clave SOL ──
      let cert, sol;
      try {
        cert = loadPfx(decryptSecret(cfg.cert_pfx_enc), decryptSecret(cfg.cert_pass_enc));
        sol = env === "beta" ? BETA_SOL : { user: cfg.sol_user, pass: decryptSecret(cfg.sol_pass_enc) };
      } catch (e) {
        await save({ status: "error", error_message: `Credenciales ilegibles: ${e.message}`.slice(0, 300) });
        return res.status(409).json({ ok: false, error: "No se pudo leer el certificado o la clave guardados. Vuelve a guardarlos en Panel → Facturación." });
      }
      if (cert.notAfter.getTime() < d.now()) {
        await save({ status: "error", error_message: "Certificado digital vencido." });
        return res.status(409).json({ ok: false, error: "Tu certificado digital está vencido. Súbelo renovado en Panel → Facturación." });
      }

      // ── 9. XML → firma → zip ──
      const issuer = { ruc: cfg.ruc, razonSocial: cfg.razon_social, nombreComercial: cfg.nombre_comercial, ubigeo: cfg.ubigeo, direccion: cfg.direccion,
        departamento: cfg.departamento, provincia: cfg.provincia, distrito: cfg.distrito, codLocal: cfg.cod_local };
      const legend = amountInWords(computed.total);
      const build = (numero) => {
        const xml = buildInvoiceXml({ docType, issuer, customer, serie, numero, issueDate: doc.issue_date, issueTime: doc.issue_time, computed, legend });
        const signed = signInvoiceXml(xml, cert);
        const base = fileBaseName(cfg.ruc, DOC_CODES[docType], serie, numero);
        return { ...signed, base, zip: zipXml(base, signed.xml) };
      };
      const creds = { env, ruc: cfg.ruc, user: sol.user, pass: sol.pass, fetchFn: d.fetchFn };

      let built = build(doc.numero);
      let outcome;
      try {
        outcome = await sendBill({ ...creds, baseName: built.base, zipBytes: built.zip });
        if (!outcome.ok && outcome.code === "1033") {
          // SUNAT ya tiene ese número registrado.
          if (env === "beta") {
            // En pruebas no hay consulta de CDR y el número no vale nada: se toma otro y se reenvía.
            const { data: n2, error: n2Err } = await admin.rpc("allocate_einvoice_number", { p_company: companyId, p_serie: serie, p_env: env });
            if (n2Err) throw n2Err;
            await save({ numero: n2 });
            built = build(n2);
            outcome = await sendBill({ ...creds, baseName: built.base, zipBytes: built.zip });
          } else {
            const q = await getStatusCdr({ ...creds, code: DOC_CODES[docType], serie, numero: doc.numero });
            outcome = q.ok ? q : { ok: false, code: "1033", message: `El número ${serie}-${doc.numero} ya está registrado en SUNAT y no se pudo recuperar su constancia: ${q.message}` };
          }
        }
      } catch (err) {
        // Sin respuesta: NO sabemos si SUNAT lo recibió. Queda 'pending' y el reintento reutiliza número, fecha y datos.
        await save({ error_message: String(err.message).slice(0, 300) }).catch(() => {});
        d.log.warn("einvoice-emit: sin respuesta de SUNAT", { companyId, env, serie, numero: doc.numero, code: err.code });
        return res.status(502).json({ ok: false, pending: true, error: "No pudimos confirmar con SUNAT. Vuelve a intentar: se reutilizará el mismo número y no se duplicará." });
      }

      // ── 10. Resultado ──
      if (!outcome.ok) {
        const message = friendlySunat(outcome);
        await save({ status: "error", error_message: message.slice(0, 300), sunat_code: outcome.code || null, sunat_accepted: false });
        d.log.warn("einvoice-emit: rechazado por SUNAT", { companyId, env, serie, numero: doc.numero, code: outcome.code });
        return res.status(422).json({ ok: false, error: message, document: publicDoc(doc) });
      }

      const { cdr } = outcome;
      const accepted = isAccepted(cdr.responseCode);
      const description = [cdr.description, ...cdr.notes].filter(Boolean).join(" · ");
      if (!accepted) {
        await save({ status: "error", error_message: `SUNAT rechazó el comprobante (${cdr.responseCode}): ${cdr.description}`.slice(0, 300), sunat_code: cdr.responseCode, sunat_accepted: false });
        return res.status(422).json({ ok: false, error: `SUNAT rechazó el comprobante (${cdr.responseCode}): ${cdr.description}`, document: publicDoc(doc) });
      }

      const qrText = buildQrText({ ruc: cfg.ruc, docType, serie, numero: doc.numero, igv: computed.totalIgv, total: computed.total, issueDate: doc.issue_date, customer });
      await save({ status: "issued", error_message: null, sunat_accepted: true, sunat_code: cdr.responseCode, sunat_description: description.slice(0, 500), doc_hash: built.digestValue, qr_text: qrText });
      const documentData = {
        environment: env, docType, serie, numero: doc.numero, issueDate: doc.issue_date, issueTime: doc.issue_time, issuer, customer, legend,
        items: computed.items, totals: { gravada: computed.totalGravada, igv: computed.totalIgv, total: computed.total }, qrText, hash: built.digestValue,
      };
      const { error: fErr } = await admin.from("electronic_document_files").upsert(
        { document_id: doc.id, company_id: companyId, xml_signed: built.xml, cdr_xml: cdr.cdrXml, document_data: documentData }, { onConflict: "document_id" });
      if (fErr) d.log.error("einvoice-emit: no se pudo guardar el XML/CDR", fErr?.message || fErr);   // el comprobante YA está aceptado: no se revierte

      d.log.info("einvoice-emit: emitido", { companyId, env, serie: doc.serie, numero: doc.numero, total: doc.total, code: cdr.responseCode });
      return res.status(200).json({ ok: true, document: publicDoc(doc) });
    } catch (err) {
      if (err?.status === 401) return res.status(401).json({ ok: false, error: err.message });
      d.log.error("einvoice-emit: error", err?.message || err);
      return res.status(500).json({ ok: false, error: "No se pudo emitir el comprobante. Intenta de nuevo." });
    }
  };
}

export default createHandler();
