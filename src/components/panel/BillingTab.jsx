import {usePlan} from "../planContext";
import {Upgrade} from "../PlanDetails";
import {useDocumentFill} from "../../hooks/useDocumentFill";
// L-07: pestaña "Facturación" del Panel (datos del Dueño para emitir comprobantes), extraída de RolePanel.jsx sin cambios de comportamiento.
import { useState } from "react";
import { CheckCircle, Save, AlertCircle, Building2, Trash2, RefreshCw } from "lucide-react";
import { logAndGetErrorMessage } from "../../utils/errors";
import EinvoiceSettings from "../EinvoiceSettings";
import EinvoiceDocuments from "../EinvoiceDocuments";

// ── Pestaña: Facturación (Datos del Dueño para emitir comprobantes) ─────────
const billingToForm = (billing) => ({
  razonSocial: billing?.razonSocial || "",
  ruc:         billing?.ruc         || "",
  direccion:   billing?.direccion   || "",
  telefono:    billing?.telefono    || "",
  email:       billing?.email       || "",
  serie:       billing?.serie       ?? "F001",
  printFormat: billing?.printFormat || "a4",
});

export default function BillingTab({ billing, onSave, companyId, companyName }) {
  const plan=usePlan();
  const [form, setForm] = useState(() => billingToForm(billing));
  const [saving,  setSaving]  = useState(false);
  const lookup=useDocumentFill({companyId,mode:"billing",setForm,disabled:saving});
  const [saved,   setSaved]   = useState(false);
  const [error,   setError]   = useState("");
  // BUG QUE ESTO CORRIGE: antes el guard de abajo era solo `if (!saving)`,
  // así que si `billing` se refrescaba desde afuera (ej. la suscripción de
  // Realtime de la empresa disparando de nuevo, con los mismos valores de
  // siempre pero un objeto nuevo) MIENTRAS el Dueño estaba a media edición
  // sin haber apretado "Guardar" todavía (`saving` seguía en `false`), el
  // formulario se pisaba con lo que hubiera en el servidor y se perdía lo
  // que estaba escribiendo. `dirty` marca "hay cambios sin guardar" desde
  // el primer tecleo hasta que se guarda con éxito — ahí sí es seguro
  // sincronizar con lo que llega de afuera.
  const [dirty,   setDirty]   = useState(false);

  // Si llegan datos nuevos desde Supabase (o se cargan por primera vez),
  // refrescamos el formulario solo si el Dueño no tiene cambios sin guardar.
  // L-07: se resuelve al renderizar (patrón "ajustar estado cuando cambia una prop"),
  // no en un efecto: mismo comportamiento, sin un render intermedio con datos viejos.
  const [prevBilling, setPrevBilling] = useState(billing);
  if (billing !== prevBilling) {
    setPrevBilling(billing);
    if (!dirty) setForm(billingToForm(billing));
  }

  function set(key, value) {
    setForm(f => ({ ...f, [key]: value }));
    setDirty(true);
    setSaved(false);
  }

  const [confirmClear, setConfirmClear] = useState(false);
  async function handleClear() {
    setError(""); setSaving(true);
    const empty = { razonSocial: "", ruc: "", direccion: "", telefono: "", email: "", serie: "", printFormat: "a4" };
    try {
      await onSave(empty);
      setForm(empty); setDirty(false); setSaved(false); setConfirmClear(false);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al borrar datos de facturación:", "No se pudieron borrar los datos."));
    }
    setSaving(false);
  }

  async function handleSave() {
    setError("");
    if (!form.razonSocial.trim()) {
      setError("La razón social / nombre del negocio es obligatoria.");
      return;
    }
    setSaving(true);
    try {
      const clean = Object.fromEntries(Object.entries(form).map(([key,value]) => [key, String(value).trim()]));
      if (clean.ruc && !/^(?:[0-9]{8}|[0-9]{11})$/.test(clean.ruc)) return setError("Escribe 8 dígitos para DNI u 11 para RUC.");
      if (clean.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean.email)) return setError("Revisa el correo de facturación.");
      if (clean.serie && !/^[A-Z0-9-]{1,16}$/.test(clean.serie)) return setError("Usa hasta 16 letras, números o guiones para la serie interna.");
      await onSave(clean);
      setForm(clean);
      setDirty(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al guardar datos de facturación:", "No se pudo guardar."));
    } finally { setSaving(false); }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 p-2.5 bg-sky-500/10 border border-sky-500/30 rounded-lg text-[11px] text-sky-300 leading-snug">
        <Building2 size={13} className="flex-shrink-0 mt-0.5" />
        Estos datos aparecen en los comprobantes (PDF) que se generan al registrar una venta o al marcar una compra a proveedor como "Entregado". Son comprobantes de uso interno; para boletas y facturas con validez SUNAT activa la facturación electrónica más abajo.
      </div>

      {error && (
        <div className="flex items-start gap-2 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-[11px] text-red-400">
          <AlertCircle size={12} className="flex-shrink-0 mt-0.5" />{error}
        </div>
      )}

      <fieldset disabled={saving} className="space-y-3 min-w-0">
      <FieldMini required label="Razón Social / Nombre del negocio *" value={form.razonSocial} onChange={v => set("razonSocial", v)} placeholder="Moda Chiclayo E.I.R.L." />
      <div className="grid grid-cols-2 gap-2">
        <FieldMini label="RUC / DNI" value={form.ruc} onChange={v => lookup.change(v,form,n=>set("ruc",n))} inputMode="numeric" maxLength={11} placeholder="DNI o RUC" />
        <FieldMini label="Serie comprobante" value={form.serie} onChange={v => set("serie", v.toUpperCase())} placeholder="F001" />
      </div>
      {lookup.notice && <p role="status" className="text-xs text-sky-200">{lookup.notice}</p>}
      <FieldMini label="Dirección" value={form.direccion} onChange={v => set("direccion", v)} placeholder="Av. José Balta 123, Chiclayo, Lambayeque" />
      <div className="grid grid-cols-2 gap-2">
        <FieldMini label="Teléfono" value={form.telefono} onChange={v => set("telefono", v)} placeholder="987 654 321" />
        <FieldMini label="Email" value={form.email} onChange={v => set("email", v)} placeholder="contacto@negocio.com" type="email" />
      </div>

      <div>
        <label className="block text-[10px] text-slate-500 uppercase tracking-wider mb-1">Formato de impresión</label>
        <div className="grid grid-cols-3 gap-1.5">
          {[
            { id: "a4",         label: "PDF (A4)" },
            { id: "termica_80", label: "Térmica 80mm" },
            { id: "termica_58", label: "Térmica 58mm" },
          ].map(opt => (
            <button
              key={opt.id} aria-pressed={form.printFormat === opt.id}
              type="button"
              onClick={() => set("printFormat", opt.id)}
              className={`px-2 py-2 rounded-lg text-[11px] font-semibold border transition-colors ${
                form.printFormat === opt.id
                  ? "bg-amber-500 border-amber-500 text-slate-900"
                  : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-500"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-slate-500 mt-1.5 leading-snug">
          "Térmica" imprime un ticket angosto con el diálogo de impresión del navegador — funciona con cualquier
          impresora de tickets que el dispositivo reconozca como impresora (USB/Bluetooth con su driver, o apps
          puente como RawBT en Android). En cualquier momento se puede reimprimir un comprobante puntual en el otro
          formato desde Historial.
        </p>
      </div>

      <button
        onClick={handleSave}
        disabled={saving}
        className="w-full flex items-center justify-center gap-1.5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold text-xs rounded-lg transition-colors"
      >
        {saving ? <RefreshCw size={13} className="animate-spin" /> : saved ? <CheckCircle size={13} /> : <Save size={13} />}
        {saved ? "Guardado" : "Guardar datos de facturación"}
      </button>
      {!confirmClear ? (
        <button onClick={() => setConfirmClear(true)} disabled={saving}
          className="w-full flex items-center justify-center gap-1.5 py-2 text-[11px] text-red-400 hover:text-red-300 border border-red-500/30 hover:border-red-500/50 rounded-lg transition-colors">
          <Trash2 size={12} /> Borrar datos de facturación
        </button>
      ) : (
        <div role="alertdialog" aria-label="Confirmar borrado" className="p-2.5 bg-red-500/10 border border-red-500/30 rounded-lg space-y-2">
          <p className="text-[11px] text-red-300 leading-snug">Se vaciarán razón social, RUC, serie, dirección, teléfono y email de tus comprobantes. Se pausará la impresión interna. Los perfiles electrónicos y el historial se conservarán.</p>
          <div className="flex gap-2">
            <button onClick={handleClear} disabled={saving} className="flex-1 py-2 bg-red-500 hover:bg-red-400 disabled:bg-slate-700 text-white text-xs font-semibold rounded-lg">Sí, borrar</button>
            <button onClick={() => setConfirmClear(false)} className="px-3 py-2 text-xs text-slate-400 hover:text-slate-200">Cancelar</button>
          </div>
        </div>
      )}

      </fieldset>
      {!plan.sunat && <Upgrade>Para emitir comprobantes electrónicos, agrega SUNAT por S/ {plan.extra.toFixed(2)} al mes o elige Max. Los comprobantes internos siguen disponibles.</Upgrade>}
      {companyId && plan.sunat && <EinvoiceSettings key={companyId} companyName={companyName} companyId={companyId} />}
      {companyId && plan.sunat && <EinvoiceDocuments owner companyId={companyId} />}
    </div>
  );
}

const FieldMini = ({ label, value, onChange, ...props }) => (
  <label className="block">
    <span className="block text-[10px] text-slate-500 uppercase tracking-wider mb-1">{label}</span>
    <input
      {...props}
      value={value}
      onChange={e => onChange(e.target.value)}
      autoComplete="off"
      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"
    />
  </label>
);
