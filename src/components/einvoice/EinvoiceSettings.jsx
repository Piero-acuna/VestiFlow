// Panel → Facturación → "Facturación electrónica SUNAT" (solo Dueño).
// Conecta la cuenta de Nubefact (PSE autorizado por SUNAT). El TOKEN se envía al servidor,
// se guarda cifrado y no vuelve nunca a la pantalla (solo "····1234").
import { useState } from "react";
import { FileCheck2, Loader2, Save, CheckCircle2, AlertCircle, KeyRound, Link2, Info } from "lucide-react";
import { saveEinvoiceSettings } from "../../services/einvoice";

const INPUT = "w-full px-3 py-2 bg-slate-800 border border-slate-700 focus:border-amber-500 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none";
const LABEL = "text-[11px] text-slate-400 uppercase tracking-wider mb-1 block";

function Switch({ checked, onChange, label, id }) {
  return (
    <label htmlFor={id} className="flex items-center justify-between gap-3 cursor-pointer">
      <span className="text-sm text-slate-200">{label}</span>
      <input id={id} type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} className="sr-only peer" />
      <span aria-hidden className="w-10 h-6 rounded-full bg-slate-700 peer-checked:bg-amber-500 relative transition-colors flex-shrink-0
        after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-5 after:h-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4" />
    </label>
  );
}

export default function EinvoiceSettings({ companyId, getIdToken, settings, onSaved }) {
  const [form, setForm] = useState(() => ({
    enabled: Boolean(settings?.enabled), apiUrl: settings?.api_url || "", token: "",
    serieBoleta: settings?.serie_boleta || "B001", serieFactura: settings?.serie_factura || "F001",
    sendToCustomer: settings?.send_to_customer !== false, startBoleta: "", startFactura: "",
  }));
  const [saving, setSaving] = useState(false);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState("");
  const set = (patch) => { setForm(f => ({ ...f, ...patch })); setOk(false); };
  const hasToken = Boolean(settings?.has_token);

  async function save() {
    setSaving(true); setError(""); setOk(false);
    const r = await saveEinvoiceSettings(getIdToken, { companyId, ...form });
    setSaving(false);
    if (!r.ok) { setError(r.error); return; }
    setOk(true); set({ token: "", startBoleta: "", startFactura: "" }); setOk(true);
    onSaved?.();
  }

  const active = Boolean(settings?.enabled);
  return (
    <section className="space-y-4 pt-6 border-t border-slate-800" aria-labelledby="einv-title">
      <div className="flex items-center justify-between gap-3">
        <h3 id="einv-title" className="flex items-center gap-2 text-sm font-bold text-white"><FileCheck2 size={15} className="text-amber-400" /> Facturación electrónica SUNAT</h3>
        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${active ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" : "bg-slate-800 text-slate-400 border-slate-700"}`}>
          {active ? "Activa" : settings?.configured ? "Desactivada" : "Sin configurar"}
        </span>
      </div>

      <div className="flex gap-2 p-3 bg-sky-500/5 border border-sky-500/20 rounded-lg text-[11px] text-slate-400 leading-relaxed">
        <Info size={14} className="text-sky-400 flex-shrink-0 mt-0.5" />
        <p>Las boletas y facturas se emiten a través de <strong className="text-slate-200">Nubefact</strong>, proveedor autorizado por SUNAT. Crea tu cuenta allí
          (puedes empezar con una cuenta de <em>demo</em>) y copia la <strong className="text-slate-200">RUTA</strong> y el <strong className="text-slate-200">TOKEN</strong> de la sección
          <em> API / Integración</em>. Con la cuenta demo las series son <span className="font-mono">BBB1</span> (boleta) y <span className="font-mono">FFF1</span> (factura).</p>
      </div>

      <Switch id="einv-enabled" checked={form.enabled} onChange={(v) => set({ enabled: v })} label="Emitir boletas y facturas electrónicas" />

      <div>
        <label htmlFor="einv-url" className={`${LABEL} flex items-center gap-1`}><Link2 size={11} /> RUTA (URL de la API)</label>
        <input id="einv-url" value={form.apiUrl} onChange={e => set({ apiUrl: e.target.value })} placeholder="https://api.nubefact.com/api/v1/…" autoComplete="off" spellCheck={false} className={`${INPUT} font-mono text-xs`} />
      </div>
      <div>
        <label htmlFor="einv-token" className={`${LABEL} flex items-center gap-1`}><KeyRound size={11} /> TOKEN</label>
        <input id="einv-token" type="password" value={form.token} onChange={e => set({ token: e.target.value })} autoComplete="new-password" spellCheck={false}
          placeholder={hasToken ? `Guardado ····${settings.token_last4} — deja vacío para conservarlo` : "Pega aquí el token de Nubefact"} className={`${INPUT} font-mono text-xs`} />
        <p className="text-[10px] text-slate-500 mt-1">Se guarda cifrado en el servidor y no se vuelve a mostrar.</p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="einv-sb" className={LABEL}>Serie de boletas</label>
          <input id="einv-sb" value={form.serieBoleta} maxLength={4} onChange={e => set({ serieBoleta: e.target.value.toUpperCase() })} className={`${INPUT} font-mono`} />
        </div>
        <div>
          <label htmlFor="einv-sf" className={LABEL}>Serie de facturas</label>
          <input id="einv-sf" value={form.serieFactura} maxLength={4} onChange={e => set({ serieFactura: e.target.value.toUpperCase() })} className={`${INPUT} font-mono`} />
        </div>
        <div>
          <label htmlFor="einv-nb" className={LABEL}>Próxima boleta N.º <span className="normal-case text-slate-600">(opcional)</span></label>
          <input id="einv-nb" inputMode="numeric" value={form.startBoleta} onChange={e => set({ startBoleta: e.target.value.replace(/\D/g, "") })} placeholder="1" className={`${INPUT} font-mono`} />
        </div>
        <div>
          <label htmlFor="einv-nf" className={LABEL}>Próxima factura N.º <span className="normal-case text-slate-600">(opcional)</span></label>
          <input id="einv-nf" inputMode="numeric" value={form.startFactura} onChange={e => set({ startFactura: e.target.value.replace(/\D/g, "") })} placeholder="1" className={`${INPUT} font-mono`} />
        </div>
      </div>
      <p className="text-[10px] text-slate-500 -mt-2">Solo si ya emitías con esa serie en otro sistema: indica el número que sigue. No se puede cambiar después de emitir desde Vestiflow.</p>

      <Switch id="einv-send" checked={form.sendToCustomer} onChange={(v) => set({ sendToCustomer: v })} label="Enviar el comprobante al correo del cliente (si lo indica)" />

      {error && <div role="alert" className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-300"><AlertCircle size={14} className="flex-shrink-0 mt-0.5" />{error}</div>}
      <button type="button" onClick={save} disabled={saving}
        className="w-full flex items-center justify-center gap-1.5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-bold rounded-lg text-sm transition-colors">
        {saving ? <Loader2 size={14} className="animate-spin" /> : ok ? <CheckCircle2 size={14} /> : <Save size={14} />}
        {ok ? "Guardado" : "Guardar facturación electrónica"}
      </button>
    </section>
  );
}
