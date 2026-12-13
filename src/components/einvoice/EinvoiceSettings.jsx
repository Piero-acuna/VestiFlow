// Panel → Facturación → "Facturación electrónica SUNAT" (solo Dueño).
// Vestiflow emite DIRECTO a SUNAT: aquí se configuran los datos del emisor, el certificado digital
// y (en producción) la clave SOL. La clave SOL y el certificado se cifran en el servidor y NO vuelven
// a mostrarse. El ambiente de PRUEBAS usa el servicio beta de SUNAT: no requiere clave SOL y sus
// comprobantes no tienen validez tributaria.
import { useState, useRef } from "react";
import { FileCheck2, Loader2, Save, CheckCircle2, AlertCircle, KeyRound, ShieldCheck, FlaskConical, Upload, Info } from "lucide-react";
import { saveEinvoiceSettings } from "../../services/einvoice";

const INPUT = "w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 focus:border-amber-500 rounded-lg text-[13px] text-slate-200 placeholder-slate-500 focus:outline-none";
const LABEL = "text-[10px] text-slate-400 uppercase tracking-wider mb-1 block";

function Switch({ checked, onChange, label, id }) {
  return (
    <label htmlFor={id} className="flex items-center justify-between gap-3 cursor-pointer">
      <span className="text-[13px] text-slate-200">{label}</span>
      <input id={id} type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} className="sr-only peer" />
      <span aria-hidden className="w-9 h-5 rounded-full bg-slate-700 peer-checked:bg-amber-500 relative transition-colors flex-shrink-0
        after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-4 after:h-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4" />
    </label>
  );
}
function Section({ icon, title, children }) {
  const Icon = icon;
  return (
    <div className="space-y-2.5">
      <h4 className="flex items-center gap-1.5 text-[11px] font-bold text-slate-300 uppercase tracking-wider"><Icon size={12} className="text-amber-400" /> {title}</h4>
      {children}
    </div>
  );
}

async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString("es-PE", { day: "2-digit", month: "short", year: "numeric" }) : "");

export default function EinvoiceSettings({ companyId, getIdToken, settings, onSaved }) {
  const [form, setForm] = useState(() => ({
    environment: settings?.environment || "beta", enabled: Boolean(settings?.enabled),
    ruc: settings?.ruc || "", razonSocial: settings?.razon_social || "", nombreComercial: settings?.nombre_comercial || "",
    direccion: settings?.direccion || "", ubigeo: settings?.ubigeo || "", departamento: settings?.departamento || "",
    provincia: settings?.provincia || "", distrito: settings?.distrito || "", codLocal: settings?.cod_local || "0000",
    solUser: settings?.sol_user || "", solPass: "", pfxPassword: "",
    serieBoleta: settings?.serie_boleta || "B001", serieFactura: settings?.serie_factura || "F001", startBoleta: "", startFactura: "",
  }));
  const [pfx, setPfx] = useState(null);              // { name, base64 }
  const [useTest, setUseTest] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef(null);
  const set = (patch) => { setForm(f => ({ ...f, ...patch })); setOk(false); };
  const prod = form.environment === "produccion";
  const status = settings?.enabled ? "Activa" : settings?.configured ? "Desactivada" : "Sin configurar";
  const certExpired = settings?.cert_not_after && new Date(settings.cert_not_after) < new Date();

  async function pickFile(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 100_000) { setError("El archivo del certificado es demasiado grande."); return; }
    setPfx({ name: f.name, base64: await fileToBase64(f) }); setUseTest(false); setOk(false); setError("");
    e.target.value = "";
  }

  async function save() {
    setSaving(true); setError(""); setOk(false);
    const body = { companyId, ...form };
    if (pfx) { body.pfxBase64 = pfx.base64; } else { delete body.pfxPassword; }
    if (useTest) body.generateTestCertificate = true;
    if (!form.solPass) delete body.solPass;
    const r = await saveEinvoiceSettings(getIdToken, body);
    setSaving(false);
    if (!r.ok) { setError(r.error); return; }
    setPfx(null); setUseTest(false); setForm(f => ({ ...f, solPass: "", pfxPassword: "", startBoleta: "", startFactura: "" }));
    setOk(true); onSaved?.();
  }

  return (
    <section className="space-y-5 pt-5 border-t border-slate-800" aria-labelledby="einv-title">
      <div className="flex items-center justify-between gap-3">
        <h3 id="einv-title" className="flex items-center gap-2 text-sm font-bold text-white"><FileCheck2 size={15} className="text-amber-400" /> Facturación electrónica SUNAT</h3>
        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${settings?.enabled ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" : "bg-slate-800 text-slate-400 border-slate-700"}`}>{status}</span>
      </div>

      <div className="flex gap-2 p-2.5 bg-sky-500/5 border border-sky-500/20 rounded-lg text-[11px] text-slate-400 leading-relaxed">
        <Info size={13} className="text-sky-400 flex-shrink-0 mt-0.5" />
        <p>Vestiflow envía las boletas y facturas <strong className="text-slate-200">directo a SUNAT</strong>, firmadas con tu certificado digital. Empieza en <strong className="text-slate-200">Pruebas</strong>
          (sin clave SOL y con certificado de prueba) y pasa a <strong className="text-slate-200">Producción</strong> cuando todo salga bien.</p>
      </div>

      <Section icon={FlaskConical} title="Ambiente">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Ambiente">
          {[["beta", "Pruebas (beta)", "Sin validez tributaria"], ["produccion", "Producción", "Comprobantes reales"]].map(([id, label, hint]) => (
            <button key={id} type="button" aria-pressed={form.environment === id} onClick={() => set({ environment: id })}
              className={`px-3 py-2 rounded-lg border text-left transition-colors ${form.environment === id ? (id === "beta" ? "bg-sky-500/15 border-sky-500 text-sky-300" : "bg-amber-500/15 border-amber-500 text-amber-400") : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"}`}>
              <span className="block text-[13px] font-semibold">{label}</span><span className="block text-[10px] opacity-70">{hint}</span>
            </button>
          ))}
        </div>
        <Switch id="einv-enabled" checked={form.enabled} onChange={(v) => set({ enabled: v })} label="Emitir boletas y facturas electrónicas" />
      </Section>

      <Section icon={ShieldCheck} title="Datos del emisor">
        <div className="grid grid-cols-2 gap-2.5">
          <div><label htmlFor="einv-ruc" className={LABEL}>RUC</label>
            <input id="einv-ruc" inputMode="numeric" maxLength={11} value={form.ruc} onChange={e => set({ ruc: e.target.value.replace(/\D/g, "") })} placeholder="20123456789" className={`${INPUT} font-mono`} /></div>
          <div><label htmlFor="einv-cod" className={LABEL}>Cód. establecimiento</label>
            <input id="einv-cod" inputMode="numeric" maxLength={4} value={form.codLocal} onChange={e => set({ codLocal: e.target.value.replace(/\D/g, "") })} className={`${INPUT} font-mono`} /></div>
        </div>
        <div><label htmlFor="einv-rs" className={LABEL}>Razón social</label>
          <input id="einv-rs" value={form.razonSocial} maxLength={200} onChange={e => set({ razonSocial: e.target.value })} placeholder="Tal como figura en SUNAT" className={INPUT} /></div>
        <div><label htmlFor="einv-nc" className={LABEL}>Nombre comercial <span className="normal-case text-slate-600">(opcional)</span></label>
          <input id="einv-nc" value={form.nombreComercial} maxLength={200} onChange={e => set({ nombreComercial: e.target.value })} className={INPUT} /></div>
        <div><label htmlFor="einv-dir" className={LABEL}>Dirección fiscal</label>
          <input id="einv-dir" value={form.direccion} maxLength={200} onChange={e => set({ direccion: e.target.value })} placeholder="Av. Ejemplo 123" className={INPUT} /></div>
        <div className="grid grid-cols-4 gap-2.5">
          <div><label htmlFor="einv-ubi" className={LABEL}>Ubigeo</label>
            <input id="einv-ubi" inputMode="numeric" maxLength={6} value={form.ubigeo} onChange={e => set({ ubigeo: e.target.value.replace(/\D/g, "") })} placeholder="140101" className={`${INPUT} font-mono`} /></div>
          {[["departamento", "Departamento"], ["provincia", "Provincia"], ["distrito", "Distrito"]].map(([k, l]) => (
            <div key={k}><label htmlFor={`einv-${k}`} className={LABEL}>{l}</label>
              <input id={`einv-${k}`} value={form[k]} maxLength={60} onChange={e => set({ [k]: e.target.value.toUpperCase() })} className={INPUT} /></div>
          ))}
        </div>
      </Section>

      <Section icon={KeyRound} title="Certificado digital">
        {settings?.has_cert && !pfx && !useTest && (
          <div className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-[12px] ${certExpired ? "bg-red-500/10 border-red-500/30 text-red-300" : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"}`}>
            {certExpired ? <AlertCircle size={13} /> : <CheckCircle2 size={13} />}
            <span className="truncate">{settings.cert_subject} · {certExpired ? "venció" : "vigente hasta"} {fmtDate(settings.cert_not_after)}</span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" accept=".pfx,.p12" className="sr-only" aria-label="Archivo del certificado digital" onChange={pickFile} />
          <button type="button" onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-800 border border-slate-700 hover:border-amber-500/50 rounded-lg text-[12px] font-semibold text-slate-200">
            <Upload size={12} /> {pfx ? pfx.name : settings?.has_cert ? "Cambiar certificado (.pfx)" : "Subir certificado (.pfx)"}
          </button>
          {!prod && (
            <button type="button" onClick={() => { setUseTest(v => !v); setPfx(null); setOk(false); }} aria-pressed={useTest}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 border rounded-lg text-[12px] font-semibold ${useTest ? "bg-sky-500/15 border-sky-500 text-sky-300" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-sky-500/50"}`}>
              <FlaskConical size={12} /> Usar certificado de prueba
            </button>
          )}
        </div>
        {pfx && (
          <div><label htmlFor="einv-pfxpass" className={LABEL}>Clave del certificado</label>
            <input id="einv-pfxpass" type="password" autoComplete="new-password" value={form.pfxPassword} onChange={e => set({ pfxPassword: e.target.value })} className={INPUT} /></div>
        )}
        {useTest && <p className="text-[11px] text-sky-300/80">Se creará un certificado de prueba automáticamente. Solo sirve en el ambiente de pruebas.</p>}
        {prod && <p className="text-[10px] text-slate-500">En producción necesitas tu certificado digital tributario real (.pfx / .p12), emitido por una entidad autorizada.</p>}
      </Section>

      {prod && (
        <Section icon={KeyRound} title="Usuario SOL (secundario)">
          <div className="grid grid-cols-2 gap-2.5">
            <div><label htmlFor="einv-sol" className={LABEL}>Usuario SOL</label>
              <input id="einv-sol" value={form.solUser} maxLength={20} autoComplete="off" onChange={e => set({ solUser: e.target.value.toUpperCase() })} className={`${INPUT} font-mono`} /></div>
            <div><label htmlFor="einv-solpass" className={LABEL}>Clave SOL</label>
              <input id="einv-solpass" type="password" autoComplete="new-password" value={form.solPass} onChange={e => set({ solPass: e.target.value })}
                placeholder={settings?.has_sol ? "Guardada — vacío para conservarla" : ""} className={INPUT} /></div>
          </div>
          <p className="text-[10px] text-slate-500">Crea en SUNAT Operaciones en Línea un usuario secundario con el perfil de envío de comprobantes electrónicos. Se guarda cifrada.</p>
        </Section>
      )}

      <details className="group">
        <summary className="cursor-pointer list-none text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5 select-none">
          <span className="text-amber-400 group-open:rotate-90 transition-transform">›</span> Series y numeración
        </summary>
        <div className="grid grid-cols-2 gap-2.5 mt-2.5">
          <div><label htmlFor="einv-sb" className={LABEL}>Serie de boletas</label>
            <input id="einv-sb" value={form.serieBoleta} maxLength={4} onChange={e => set({ serieBoleta: e.target.value.toUpperCase() })} className={`${INPUT} font-mono`} /></div>
          <div><label htmlFor="einv-sf" className={LABEL}>Serie de facturas</label>
            <input id="einv-sf" value={form.serieFactura} maxLength={4} onChange={e => set({ serieFactura: e.target.value.toUpperCase() })} className={`${INPUT} font-mono`} /></div>
          <div><label htmlFor="einv-nb" className={LABEL}>Próxima boleta N.º</label>
            <input id="einv-nb" inputMode="numeric" value={form.startBoleta} onChange={e => set({ startBoleta: e.target.value.replace(/\D/g, "") })} placeholder="1" className={`${INPUT} font-mono`} /></div>
          <div><label htmlFor="einv-nf" className={LABEL}>Próxima factura N.º</label>
            <input id="einv-nf" inputMode="numeric" value={form.startFactura} onChange={e => set({ startFactura: e.target.value.replace(/\D/g, "") })} placeholder="1" className={`${INPUT} font-mono`} /></div>
        </div>
        <p className="text-[10px] text-slate-500 mt-2">El número inicial solo hace falta si ya emitías con esa serie en otro sistema. Cada ambiente lleva su propia numeración.</p>
      </details>

      {error && <div role="alert" className="flex items-start gap-2 p-2.5 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-300"><AlertCircle size={14} className="flex-shrink-0 mt-0.5" />{error}</div>}
      <button type="button" onClick={save} disabled={saving}
        className="w-full flex items-center justify-center gap-1.5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-bold rounded-lg text-sm transition-colors">
        {saving ? <Loader2 size={14} className="animate-spin" /> : ok ? <CheckCircle2 size={14} /> : <Save size={14} />}
        {ok ? "Guardado" : "Guardar facturación electrónica"}
      </button>
    </section>
  );
}
