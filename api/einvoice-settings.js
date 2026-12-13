// ─────────────────────────────────────────────────────────────────────────────
// api/einvoice-settings.js     →  POST /api/einvoice-settings
//
// Configuración de la facturación electrónica SUNAT de la empresa. SOLO el Dueño.
// Guarda: datos del emisor (RUC, razón social, dirección fiscal, ubigeo), credenciales SOL
// (producción), certificado digital (.pfx + clave) y series. La clave SOL, el .pfx y su clave se
// CIFRAN (AES-256-GCM, EINVOICE_ENC_KEY) y NO vuelven al navegador: solo se devuelven datos públicos
// (quién emitió el certificado y hasta cuándo vale). En pruebas (beta) puede generar un
// certificado de prueba; ese certificado NUNCA sirve para producción.
// ─────────────────────────────────────────────────────────────────────────────
import { supabaseAdmin, verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { log as structuredLog } from "./_log.js";
import { encryptSecret, isValidRuc, clean, missingForEmission } from "./_einvoice.js";
import { loadPfx, createTestPfx } from "./_sunat/sign.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_START = 99_999_999;
const MAX_PFX_B64 = 150_000;                 // ~110 KB: los .pfx reales pesan unos pocos KB
export const TEST_CERT_NAME = "VESTIFLOW PRUEBAS";

const has = (v) => v !== undefined && v !== null;

export function createHandler(overrides = {}) {
  const d = { getAdmin: supabaseAdmin, verify: verifyBearerToken, limit: rateLimited, log: structuredLog, now: () => Date.now(), ...overrides };

  return async function handler(req, res) {
    if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Método no permitido." });
    if (await d.limit(req, res, { maxHits: 30, windowMs: 60_000, keyPrefix: "einvoice-settings:ip", failOpen: false })) return;

    try {
      const caller = await d.verify(req);
      if (await d.limit(req, res, { maxHits: 10, windowMs: 60_000, keyPrefix: "einvoice-settings:user", identity: caller.id, failOpen: false })) return;
      const admin = d.getAdmin();

      const b = req.body || {};
      const { companyId } = b;
      if (typeof companyId !== "string" || !UUID.test(companyId)) return res.status(400).json({ ok: false, error: "La empresa no es válida." });

      const { data: profile, error: pErr } = await admin.from("users").select("role, company_id, active, name").eq("id", caller.id).maybeSingle();
      if (pErr) throw pErr;
      if (!profile || !profile.active || profile.role !== "owner" || profile.company_id !== companyId) {
        return res.status(403).json({ ok: false, error: "Solo el Dueño puede configurar la facturación electrónica." });
      }

      const { data: cur, error: cErr } = await admin.from("company_einvoice_settings").select("*").eq("company_id", companyId).maybeSingle();
      if (cErr) throw cErr;
      const next = { ...(cur || { company_id: companyId, environment: "beta", cod_local: "0000", serie_boleta: "B001", serie_factura: "F001", enabled: false }) };
      const bad = (error) => res.status(400).json({ ok: false, error });

      // ── Ambiente ──
      if (has(b.environment)) {
        if (b.environment !== "beta" && b.environment !== "produccion") return bad("Elige el ambiente: pruebas (beta) o producción.");
        next.environment = b.environment;
      }

      // ── Datos del emisor ──
      if (has(b.ruc) && String(b.ruc).trim() !== "") {
        const ruc = String(b.ruc).replace(/\s+/g, "");
        if (!isValidRuc(ruc)) return bad("El RUC no es válido (11 dígitos).");
        next.ruc = ruc;
      }
      if (has(b.razonSocial) && String(b.razonSocial).trim() !== "") next.razon_social = clean(b.razonSocial, 200);
      if (has(b.nombreComercial)) next.nombre_comercial = clean(b.nombreComercial, 200) || null;
      if (has(b.direccion) && String(b.direccion).trim() !== "") next.direccion = clean(b.direccion, 200);
      if (has(b.ubigeo) && String(b.ubigeo).trim() !== "") {
        if (!/^\d{6}$/.test(String(b.ubigeo).trim())) return bad("El ubigeo tiene 6 dígitos (ej. 140101 = Chiclayo).");
        next.ubigeo = String(b.ubigeo).trim();
      }
      for (const [k, col] of [["departamento", "departamento"], ["provincia", "provincia"], ["distrito", "distrito"]]) {
        if (has(b[k])) next[col] = clean(b[k], 60) || null;
      }
      if (has(b.codLocal) && String(b.codLocal).trim() !== "") {
        if (!/^\d{4}$/.test(String(b.codLocal).trim())) return bad("El código de establecimiento tiene 4 dígitos (0000 = domicilio fiscal).");
        next.cod_local = String(b.codLocal).trim();
      }

      // ── Usuario y clave SOL (producción) ──
      if (has(b.solUser) && String(b.solUser).trim() !== "") {
        const u = String(b.solUser).trim().toUpperCase();
        if (!/^[A-Z0-9]{1,20}$/.test(u)) return bad("El usuario SOL solo lleva letras y números.");
        next.sol_user = u;
      }
      if (typeof b.solPass === "string" && b.solPass !== "") {
        if (b.solPass.length > 40) return bad("La clave SOL no es válida.");
        next.sol_pass_enc = encryptSecret(b.solPass);
      }

      // ── Certificado digital ──
      if (b.generateTestCertificate) {
        if (next.environment !== "beta") return bad("El certificado de prueba solo se puede usar en el ambiente de pruebas (beta).");
        const t = createTestPfx({ commonName: TEST_CERT_NAME });
        const info = loadPfx(t.pfxBase64, t.password);
        Object.assign(next, { cert_pfx_enc: encryptSecret(t.pfxBase64), cert_pass_enc: encryptSecret(t.password), cert_subject: info.subject, cert_not_after: info.notAfter.toISOString() });
      } else if (typeof b.pfxBase64 === "string" && b.pfxBase64 !== "") {
        if (b.pfxBase64.length > MAX_PFX_B64) return bad("El archivo del certificado es demasiado grande.");
        if (typeof b.pfxPassword !== "string" || b.pfxPassword === "") return bad("Escribe la clave del certificado digital.");
        let info;
        try { info = loadPfx(b.pfxBase64, b.pfxPassword); } catch (e) { return bad(e.message); }
        if (info.notAfter.getTime() < d.now()) return bad(`El certificado digital está vencido (venció el ${info.notAfter.toISOString().slice(0, 10)}).`);
        Object.assign(next, { cert_pfx_enc: encryptSecret(b.pfxBase64), cert_pass_enc: encryptSecret(b.pfxPassword), cert_subject: info.subject, cert_not_after: info.notAfter.toISOString() });
      }
      const isTestCert = String(next.cert_subject || "").startsWith(TEST_CERT_NAME);

      // ── Series ──
      if (has(b.serieBoleta)) next.serie_boleta = String(b.serieBoleta).toUpperCase().trim();
      if (has(b.serieFactura)) next.serie_factura = String(b.serieFactura).toUpperCase().trim();
      if (!/^B[A-Z0-9]{3}$/.test(next.serie_boleta)) return bad("La serie de boleta debe tener 4 caracteres y empezar con B (ej. B001).");
      if (!/^F[A-Z0-9]{3}$/.test(next.serie_factura)) return bad("La serie de factura debe tener 4 caracteres y empezar con F (ej. F001).");

      // ── Activar ──
      if (has(b.enabled)) next.enabled = Boolean(b.enabled);
      if (next.enabled) {
        const falta = missingForEmission(next);
        if (falta.length) return bad(`Para activar la facturación electrónica falta: ${falta.join(", ")}.`);
        if (next.environment === "produccion" && isTestCert) return bad("En producción necesitas tu certificado digital real: el de prueba no tiene validez.");
      }

      // ── Correlativo inicial (solo si esa serie aún no emitió nada en ESTE ambiente) ──
      const counters = [];
      for (const [serie, raw] of [[next.serie_boleta, b.startBoleta], [next.serie_factura, b.startFactura]]) {
        if (!has(raw) || raw === "") continue;
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 1 || n > MAX_START) return bad("El número inicial debe ser un entero mayor a 0.");
        const { count, error: kErr } = await admin.from("electronic_documents").select("id", { count: "exact", head: true })
          .eq("company_id", companyId).eq("environment", next.environment).eq("serie", serie);
        if (kErr) throw kErr;
        if (count > 0) return res.status(409).json({ ok: false, error: `La serie ${serie} ya emitió comprobantes desde Vestiflow en este ambiente: no se puede cambiar su número inicial.` });
        counters.push({ company_id: companyId, environment: next.environment, serie, last_number: n - 1 });
      }

      const row = { ...next, company_id: companyId, updated_by: profile.name || caller.email || caller.id, updated_at: new Date(d.now()).toISOString() };
      const { error: upErr } = await admin.from("company_einvoice_settings").upsert(row, { onConflict: "company_id" });
      if (upErr) throw upErr;
      if (counters.length) {
        const { error: cnErr } = await admin.from("einvoice_counters").upsert(counters, { onConflict: "company_id,environment,serie" });
        if (cnErr) throw cnErr;
      }

      d.log.info("einvoice-settings: guardado", { companyId, environment: next.environment, enabled: next.enabled, certChanged: next.cert_pfx_enc !== cur?.cert_pfx_enc });
      return res.status(200).json({ ok: true });
    } catch (err) {
      if (err?.status === 401) return res.status(401).json({ ok: false, error: err.message });
      d.log.error("einvoice-settings: error", err?.message || err);
      return res.status(500).json({ ok: false, error: "No se pudo guardar la configuración. Intenta de nuevo." });
    }
  };
}

export default createHandler();
