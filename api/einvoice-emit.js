// ─────────────────────────────────────────────────────────────────────────────
// api/einvoice-emit.js        →  POST /api/einvoice-emit
//
// Emite una BOLETA o FACTURA electrónica SUNAT (vía Nubefact) para una venta ya
// registrada. Todo se arma EN EL SERVIDOR a partir de la base: el navegador solo
// manda qué ventas y los datos del cliente; nunca montos ni credenciales.
//
// Garantías (cada una existe por una razón):
//   1. Identidad y permiso: Dueño o empleado con "registrar_ventas" de ESA empresa.
//   2. Suscripción activa (igual que el resto de escrituras de negocio).
//   3. Idempotente: una venta = un comprobante (source_key único). Repetir la
//      petición devuelve el ya emitido; si un intento quedó a medias (corte de red)
//      se REUTILIZA el mismo número y se consulta a Nubefact antes de volver a generar.
//   4. Numeración sin saltos ni repetidos: correlativo atómico por empresa+serie.
//   5. Reglas SUNAT: factura exige RUC válido; boleta > S/ 700 exige DNI/CE/pasaporte.
//   6. El IGV (18%) se calcula línea por línea y la suma cuadra con el total.
// ─────────────────────────────────────────────────────────────────────────────
import crypto from "node:crypto";
import { supabaseAdmin, verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { log as structuredLog } from "./_log.js";
import {
  DOC_TYPES, computeDocument, normalizeCustomer, buildNubefactPayload, callNubefact, readNubefactResult,
  isAlreadyExists, decryptSecret,
} from "./_einvoice.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LINES = 200;

const PUBLIC_FIELDS = ["id", "doc_type", "serie", "numero", "status", "total", "customer_name", "customer_doc_type", "customer_doc_number",
  "public_url", "pdf_url", "xml_url", "cdr_url", "sunat_accepted", "sunat_description", "error_message", "created_at"];
export const publicDoc = (row) => Object.fromEntries(PUBLIC_FIELDS.map((k) => [k, row?.[k] ?? null]));

/** Mensajes claros para los errores más comunes de Nubefact. */
function friendlyError(r) {
  if (r.code === "10") return "Nubefact rechazó el TOKEN. Revísalo en Panel → Facturación.";
  if (r.code === "11") return "La RUTA de Nubefact no es válida. Revísala en Panel → Facturación.";
  return r.message || "Nubefact no pudo generar el comprobante.";
}

const limaToday = (now) => new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Lima" });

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
      const { companyId, sourceIds, docType, customer: customerIn, note } = req.body || {};
      if (typeof companyId !== "string" || !UUID.test(companyId)) return res.status(400).json({ ok: false, error: "La empresa no es válida." });
      if (!Array.isArray(sourceIds) || sourceIds.length === 0 || sourceIds.length > MAX_LINES || !sourceIds.every((x) => typeof x === "string" && UUID.test(x))) {
        return res.status(400).json({ ok: false, error: "Indica las ventas a facturar." });
      }
      if (!(docType in DOC_TYPES)) return res.status(400).json({ ok: false, error: "Elige boleta o factura." });
      const ids = [...new Set(sourceIds.map((x) => x.toLowerCase()))].sort();

      // ── 2. Permiso ──
      const { data: profile, error: pErr } = await admin.from("users").select("role, company_id, active, permissions, name").eq("id", caller.id).maybeSingle();
      if (pErr) throw pErr;
      // Igual que la base (has_perm): Dueño, o empleado con el permiso EXPLÍCITO guardado (sin valores por defecto).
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
      if (!cfg || !cfg.enabled || !cfg.api_url || !cfg.token_enc) {
        return res.status(409).json({ ok: false, error: "La facturación electrónica no está activada. Configúrala en Panel → Facturación." });
      }

      // ── 5. Ventas (la fuente de verdad son las filas, no el navegador) ──
      const { data: rows, error: tErr } = await admin.from("transactions")
        .select("id, type, product, sku, qty, total, client").in("id", ids).eq("company_id", companyId);
      if (tErr) throw tErr;
      if (!rows || rows.length !== ids.length) return res.status(404).json({ ok: false, error: "No se encontraron todas las ventas indicadas." });
      if (rows.some((r) => r.type !== "venta")) return res.status(400).json({ ok: false, error: "Solo se pueden facturar ventas." });
      if (rows.some((r) => !(Number(r.qty) > 0) || !(Number(r.total) > 0))) return res.status(400).json({ ok: false, error: "Hay líneas sin cantidad o sin importe: no se pueden facturar." });

      const computed = computeDocument(rows.map((r) => ({ description: r.product, sku: r.sku, qty: Number(r.qty), total: Number(r.total) })));
      const cust = normalizeCustomer(customerIn || {}, { docType, total: computed.total });
      if (!cust.ok) return res.status(400).json({ ok: false, error: cust.error });
      const customer = cust.customer;

      // ── 6. ¿Ya existe un comprobante (o un intento) para esta venta? ──
      const sourceKey = crypto.createHash("md5").update(ids.join(",")).digest("hex");
      const { data: existing, error: eErr } = await admin.from("electronic_documents").select("*").eq("company_id", companyId).eq("source_key", sourceKey).maybeSingle();
      if (eErr) throw eErr;
      if (existing?.status === "issued") return res.status(200).json({ ok: true, already: true, document: publicDoc(existing) });
      if (existing && existing.doc_type !== docType) {
        return res.status(409).json({ ok: false, error: `Esta venta ya tiene un intento de ${existing.doc_type} (${existing.serie}-${existing.numero}). Reintenta con ese mismo tipo.` });
      }

      // ── 7. Número: se reutiliza el del intento anterior; si no, uno nuevo (atómico) ──
      const retry = Boolean(existing);
      let doc = existing;
      const serie = retry ? existing.serie : (docType === "factura" ? cfg.serie_factura : cfg.serie_boleta);
      if (!retry) {
        const { data: numero, error: nErr } = await admin.rpc("allocate_einvoice_number", { p_company: companyId, p_serie: serie });
        if (nErr) throw nErr;
        const base = {
          company_id: companyId, doc_type: docType, serie, numero, status: "pending", source_ids: ids, source_key: sourceKey,
          customer_doc_type: customer.docType, customer_doc_number: customer.docNumber, customer_name: customer.name,
          customer_address: customer.address || null, customer_email: customer.email || null,
          total_gravada: computed.totalGravada, total_igv: computed.totalIgv, total: computed.total,
          created_by: profile.name || caller.email || caller.id,
        };
        const { data: created, error: iErr } = await admin.from("electronic_documents").insert(base).select().single();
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

      // Reintento: los datos del cliente pueden haberse corregido desde el intento anterior.
      if (retry) {
        await save({
          customer_doc_type: customer.docType, customer_doc_number: customer.docNumber, customer_name: customer.name,
          customer_address: customer.address || null, customer_email: customer.email || null,
          total_gravada: computed.totalGravada, total_igv: computed.totalIgv, total: computed.total,
        });
      }

      // ── 8. Emitir con el proveedor ──
      let token;
      try { token = decryptSecret(cfg.token_enc); } catch (e) {
        await save({ status: "error", error_message: e.message.slice(0, 300) });
        return res.status(409).json({ ok: false, error: "No se pudo leer el TOKEN guardado. Vuelve a guardarlo en Panel → Facturación." });
      }
      const issueDate = limaToday(d.now());
      const payload = buildNubefactPayload({ docType, serie, numero: doc.numero, customer, computed, issueDate, sendToCustomer: cfg.send_to_customer, note: typeof note === "string" ? note : "" });

      let result;
      try {
        result = readNubefactResult(await callNubefact({ url: cfg.api_url, token, payload, fetchFn: d.fetchFn }));
        // Reintento de un intento propio: si el número ya existe, es porque el intento anterior SÍ se generó → consultar.
        if (!result.ok && retry && isAlreadyExists(result)) {
          const q = await callNubefact({ url: cfg.api_url, token, fetchFn: d.fetchFn,
            payload: { operacion: "consultar_comprobante", tipo_de_comprobante: DOC_TYPES[docType], serie, numero: doc.numero } });
          const found = readNubefactResult(q);
          const sameTotal = q.data?.total == null || Math.abs(Number(q.data.total) - computed.total) < 0.011;
          const sameCustomer = q.data?.cliente_numero_de_documento == null || String(q.data.cliente_numero_de_documento) === customer.docNumber;
          result = found.ok && sameTotal && sameCustomer ? found
            : { ok: false, code: "mismatch", message: `El número ${serie}-${doc.numero} ya existe en Nubefact con otros datos. Revisa tu cuenta de Nubefact.` };
        }
      } catch (err) {
        // Sin respuesta: NO sabemos si Nubefact lo generó. Queda 'pending' y el reintento reutiliza el número.
        await save({ error_message: String(err.message).slice(0, 300) }).catch(() => {});
        d.log.warn("einvoice-emit: sin respuesta del proveedor", { companyId, serie, numero: doc.numero, code: err.code });
        return res.status(502).json({ ok: false, pending: true, error: "No pudimos confirmar con Nubefact. Vuelve a intentar: se reutilizará el mismo número y no se duplicará." });
      }

      if (!result.ok) {
        const message = friendlyError(result);
        const extra = !retry && isAlreadyExists(result)
          ? ` El número ${serie}-${doc.numero} ya fue usado fuera de Vestiflow: ajusta el "número inicial" de la serie en Panel → Facturación.` : "";
        await save({ status: "error", error_message: (message + extra).slice(0, 300), sunat_code: result.code || null, request_payload: payload });
        d.log.warn("einvoice-emit: rechazado por el proveedor", { companyId, serie, numero: doc.numero, code: result.code });
        return res.status(422).json({ ok: false, error: message + extra, document: publicDoc(doc) });
      }

      await save({ ...result.doc, status: "issued", error_message: null, request_payload: payload });
      d.log.info("einvoice-emit: emitido", { companyId, serie: doc.serie, numero: doc.numero, total: doc.total, sunat: doc.sunat_accepted });
      return res.status(200).json({ ok: true, document: publicDoc(doc) });
    } catch (err) {
      if (err?.status === 401) return res.status(401).json({ ok: false, error: err.message });
      d.log.error("einvoice-emit: error", err?.message || err);
      return res.status(500).json({ ok: false, error: "No se pudo emitir el comprobante. Intenta de nuevo." });
    }
  };
}

export default createHandler();
