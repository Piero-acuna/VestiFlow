// ─────────────────────────────────────────────────────────────────────────────
// api/einvoice-settings.js     →  POST /api/einvoice-settings
//
// Guarda la configuración de facturación electrónica (Nubefact) de la empresa.
// SOLO el Dueño. El TOKEN llega aquí, se CIFRA (AES-256-GCM) y se guarda; el
// navegador nunca vuelve a recibirlo (solo "••••1234"). La RUTA se valida contra
// una lista blanca de hosts de Nubefact: el servidor hará llamadas a esa URL.
// Variables de entorno: EINVOICE_ENC_KEY (ver api/_einvoice.js).
// ─────────────────────────────────────────────────────────────────────────────
import { supabaseAdmin, verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { log as structuredLog } from "./_log.js";
import { encryptSecret, validateApiUrl } from "./_einvoice.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_START = 99_999_999;

export function createHandler(overrides = {}) {
  const d = { getAdmin: supabaseAdmin, verify: verifyBearerToken, limit: rateLimited, log: structuredLog, ...overrides };

  return async function handler(req, res) {
    if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Método no permitido." });
    if (await d.limit(req, res, { maxHits: 30, windowMs: 60_000, keyPrefix: "einvoice-settings:ip", failOpen: false })) return;

    try {
      const caller = await d.verify(req);
      if (await d.limit(req, res, { maxHits: 10, windowMs: 60_000, keyPrefix: "einvoice-settings:user", identity: caller.id, failOpen: false })) return;
      const admin = d.getAdmin();

      const b = req.body || {};
      const { companyId } = b;
      if (typeof companyId !== "string" || !UUID.test(companyId)) {
        return res.status(400).json({ ok: false, error: "La empresa no es válida." });
      }

      const { data: profile, error: pErr } = await admin.from("users").select("role, company_id, active, name").eq("id", caller.id).maybeSingle();
      if (pErr) throw pErr;
      if (!profile || !profile.active || profile.role !== "owner" || profile.company_id !== companyId) {
        return res.status(403).json({ ok: false, error: "Solo el Dueño puede configurar la facturación electrónica." });
      }

      const { data: current, error: cErr } = await admin.from("company_einvoice_settings").select("*").eq("company_id", companyId).maybeSingle();
      if (cErr) throw cErr;

      // ── RUTA ──
      let apiUrl = current?.api_url ?? null;
      if (b.apiUrl !== undefined && String(b.apiUrl).trim() !== "") {
        const v = validateApiUrl(b.apiUrl);
        if (!v.ok) return res.status(400).json({ ok: false, error: v.error });
        apiUrl = v.url;
      }

      // ── TOKEN (opcional: vacío = conservar el actual) ──
      let tokenEnc = current?.token_enc ?? null;
      let tokenLast4 = current?.token_last4 ?? null;
      if (typeof b.token === "string" && b.token.trim() !== "") {
        const t = b.token.trim().replace(/^Token\s+token=/i, "").replace(/^"|"$/g, "");
        if (t.length < 20 || t.length > 300 || /\s/.test(t)) {
          return res.status(400).json({ ok: false, error: "El TOKEN no parece válido. Cópialo completo desde tu cuenta de Nubefact (opción API)." });
        }
        tokenEnc = encryptSecret(t);
        tokenLast4 = t.slice(-4);
      }

      // ── Series ──
      const serieBoleta = String(b.serieBoleta ?? current?.serie_boleta ?? "B001").toUpperCase().trim();
      const serieFactura = String(b.serieFactura ?? current?.serie_factura ?? "F001").toUpperCase().trim();
      if (!/^B[A-Z0-9]{3}$/.test(serieBoleta)) return res.status(400).json({ ok: false, error: "La serie de boleta debe tener 4 caracteres y empezar con B (ej. B001)." });
      if (!/^F[A-Z0-9]{3}$/.test(serieFactura)) return res.status(400).json({ ok: false, error: "La serie de factura debe tener 4 caracteres y empezar con F (ej. F001)." });

      const enabled = b.enabled === undefined ? Boolean(current?.enabled) : Boolean(b.enabled);   // lo omitido se conserva
      if (enabled && (!apiUrl || !tokenEnc)) {
        return res.status(400).json({ ok: false, error: "Para activar la facturación electrónica ingresa la RUTA y el TOKEN de Nubefact." });
      }

      // ── Correlativo inicial (solo si esa serie aún no emitió nada con este sistema) ──
      const starts = [["start_boleta", serieBoleta, b.startBoleta], ["start_factura", serieFactura, b.startFactura]];
      const counters = [];
      for (const [, serie, raw] of starts) {
        if (raw === undefined || raw === null || raw === "") continue;
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 1 || n > MAX_START) {
          return res.status(400).json({ ok: false, error: "El número inicial debe ser un entero mayor a 0." });
        }
        const { count, error: kErr } = await admin.from("electronic_documents").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("serie", serie);
        if (kErr) throw kErr;
        if (count > 0) {
          return res.status(409).json({ ok: false, error: `La serie ${serie} ya emitió comprobantes desde Vestiflow: no se puede cambiar su número inicial.` });
        }
        counters.push({ company_id: companyId, serie, last_number: n - 1 });
      }

      const { error: upErr } = await admin.from("company_einvoice_settings").upsert({
        company_id: companyId, provider: "nubefact", enabled, api_url: apiUrl, token_enc: tokenEnc, token_last4: tokenLast4,
        serie_boleta: serieBoleta, serie_factura: serieFactura, send_to_customer: b.sendToCustomer === undefined ? (current?.send_to_customer ?? true) : Boolean(b.sendToCustomer),
        updated_by: profile.name || caller.email || caller.id, updated_at: new Date().toISOString(),
      }, { onConflict: "company_id" });
      if (upErr) throw upErr;
      if (counters.length) {
        const { error: cnErr } = await admin.from("einvoice_counters").upsert(counters, { onConflict: "company_id,serie" });
        if (cnErr) throw cnErr;
      }

      d.log.info("einvoice-settings: guardado", { companyId, enabled, serieBoleta, serieFactura, tokenChanged: tokenEnc !== current?.token_enc });
      return res.status(200).json({ ok: true });
    } catch (err) {
      if (err?.status === 401) return res.status(401).json({ ok: false, error: err.message });
      d.log.error("einvoice-settings: error", err?.message || err);
      return res.status(500).json({ ok: false, error: "No se pudo guardar la configuración. Intenta de nuevo." });
    }
  };
}

export default createHandler();
