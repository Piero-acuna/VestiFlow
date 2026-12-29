import {useDocumentFill} from "../hooks/useDocumentFill";
import { useId } from "react";
// Configuración de facturación electrónica SUNAT (solo Dueño). Vive dentro de Panel → Facturación.
import { useEffect, useState } from "react";
import { FileCheck2, Save, RefreshCw, CheckCircle, AlertCircle, Trash2 } from "lucide-react";
import { testEinvoiceSettings, getEinvoiceSettings, saveEinvoiceSettings, deleteEinvoiceSettings } from "../services/sunat";
import { logAndGetErrorMessage } from "../utils/errors";
import { isRuc } from "../utils/sunatValidation";

const EMPTY = {
  enabled: false, provider: "sunat", environment: "beta", apiToken: "", hasToken: false,
  solUser: "", solPassword: "", hasSolPassword: false, certificate: "", certFileName: "", certPassword: "", hasCertificate: false, certSubject: "", certExpiresAt: null, ruc: "", razonSocial: "", nombreComercial: "",
  direccion: "", ubigeo: "", departamento: "", provincia: "", distrito: "", serieBoleta: "B001", serieFactura: "F001", igvIncluded: true,
};

function Field({ label, value, onChange, placeholder, type = "text", maxLength }) {
  const fieldPrefix = useId();
  return (
    <div>
      <label htmlFor={fieldPrefix + "-value-1"} className="block text-[10px] text-slate-500 uppercase tracking-wider mb-1">{label}</label>
      <input id={fieldPrefix + "-value-1"} inputMode={maxLength===11 || maxLength===6?"numeric":undefined} autoComplete={type==="password" ? "new-password" : "off"} type={type} value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500/60" />
    </div>
  );
}

export default function EinvoiceSettings({ companyId, companyName }) {
  const fieldPrefix = useId();
  const [profile,setProfile]=useState(null);
  const [form, setForm] = useState(EMPTY);
  const [diagnosis,setDiagnosis]=useState("");
  const [reading,setReading]=useState(false);
  const [retry, setRetry] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const lookup=useDocumentFill({companyId,mode:"sunat",scope:form.provider+form.environment,setForm,disabled:loading || saving});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);

  useEffect(() => {
    let alive = true;
    getEinvoiceSettings(companyId,profile)
      .then((s) => { if (alive) setForm({ ...EMPTY, ...s, apiToken: "" }); })
      .catch((e) => { if (alive) {setLoadFailed(true); logAndGetErrorMessage(e, "Error al leer la facturación electrónica:", "No pudimos consultar el estado de la facturación electrónica en este momento. Intenta nuevamente."); setError("No pudimos consultar el estado de la facturación electrónica en este momento. Intenta nuevamente."); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [companyId, retry, profile]);

  const set = (k,v) => {
    if(form[k]===v) return;
    setConfirmDel(false); setDiagnosis(""); setError(""); setSaved(false);
    if(k==="provider" || k==="environment"){
      setLoading(true);
      setProfile({provider:form.provider,environment:v==="facturalibre"?"produccion":form.environment,[k]:v});
      setForm(EMPTY);
      return;
    }
    setForm(f=>{
      if(f[k]===v) return f;
      const next={...f,[k]:v};
      if(k==="ruc" && f.ruc.length===11) {
        Object.assign(next,{apiToken:"",hasToken:false,solUser:"",solPassword:"",hasSolPassword:false,
          certificate:"",certPassword:"",certFileName:"",hasCertificate:false,certSubject:"",certExpiresAt:null});
      }
      if(k==="solUser") Object.assign(next,{solPassword:"",hasSolPassword:false});
      return next;
    });
  };
  const direct = form.provider === "sunat";

  const libre=form.provider==="facturalibre";
  const label = (direct?"Directo a SUNAT":libre?"FacturaLibre":"APIsPERU")+" · "+(form.environment==="beta"?"Pruebas (beta)":"Producción");

  // Lee el .pfx como base64 (el archivo no sale del navegador sin cifrarse: viaja por HTTPS y se guarda cifrado).
  function pickCertificate(file) {
    if (!file) return;
    setConfirmDel(false);setDiagnosis("");setSaved(false);
    setForm(f=>({...f,certificate:"",certFileName:"",certPassword:""}));
    if (file.size > 200_000) return setError("El certificado es demasiado grande (máx. 200 KB).");
    setReading(true);
    const reader = new FileReader();
    reader.onloadend=()=>setReading(false);
    reader.onload = () => {
      const b64 = String(reader.result).split(",")[1] || "";
      setForm((f) => ({ ...f, certificate: b64, certFileName: file.name })); setSaved(false); setError("");
    };
    reader.onerror = () => setError("No se pudo leer el archivo del certificado.");
    reader.readAsDataURL(file);
  }

  async function handleDelete() {
    setDiagnosis("");
    setSaving(true); setError("");
    try {
      const s = await deleteEinvoiceSettings(companyId,form.provider,form.environment);
      setDiagnosis("Se borró únicamente "+label+".");
      setForm({ ...EMPTY, ...s, apiToken: "", solPassword: "", certificate: "", certPassword: "" });
      setConfirmDel(false); setSaved(false);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al borrar la configuración SUNAT:", "No se pudo borrar la configuración."));
    }
    setSaving(false);
  }

  async function handleSave(test=false) {
    setConfirmDel(false);
    setDiagnosis("");
    setError("");
    if(test && direct && form.certificate){
      if(!form.certPassword) return setError("Escribe la contraseña del certificado.");
      setSaving(true);
      try {
        const {checkFile}=await import("../utils/pfx");
        try {setDiagnosis(checkFile(form.certificate,form.certPassword));}
        catch(e){setError(e.message);}
      } catch {setError("No se pudo cargar el verificador. Recarga la página.");}
      finally {setSaving(false);}
      return;
    }
    if(form.ubigeo && !/^\d{6}$/.test(form.ubigeo)) return setError("Completa los seis dígitos del ubigeo del domicilio fiscal.");
    if(form.ubigeo==="140101" && [form.distrito,form.provincia,form.departamento].some((v,i)=>v.trim() && v.trim().toUpperCase()!==["CHICLAYO","CHICLAYO","LAMBAYEQUE"][i]))
      return setError("El ubigeo 140101 corresponde al distrito y provincia de Chiclayo, departamento de Lambayeque. Revisa el domicilio fiscal.");
    if (form.ruc && !isRuc(form.ruc)) return setError("El RUC del negocio no es válido (11 dígitos).");
    if ((test || form.enabled) && !direct && !libre && !form.hasToken && !form.apiToken.trim()) return setError("Pega el token de tu proveedor para activar la facturación electrónica.");
    if ((test || form.enabled) && direct) {
      if (form.environment==="produccion" && (!form.solUser.trim() || (!form.hasSolPassword && !form.solPassword))) return setError("Indica el usuario y la clave SOL (usuario secundario) para emitir directo a SUNAT.");
      if (!form.hasCertificate && !form.certificate) return setError("Sube tu certificado digital (.pfx) para firmar los comprobantes.");
    }
    if (form.certificate && !form.certPassword) return setError("Escribe la contraseña del certificado.");
    setSaving(true);
    try {
      const clean = direct ? { ...form, apiToken:"" }
        : { ...form, solUser:"", solPassword:"", certificate:"", certPassword:"" };
      if(test){
        setDiagnosis(await testEinvoiceSettings(companyId,clean));
        return;
      }
      const s = await saveEinvoiceSettings(companyId, clean);
      setForm({ ...EMPTY, ...s, apiToken: "", solPassword: "", certificate: "", certPassword: "" });
      setDiagnosis(s.enabled ? (direct?"Guardado. Verifica los permisos SOL en SUNAT.":libre?"FacturaLibre activo. Confirma la habilitación PSE y las series en el panel del distribuidor.":"Guardado. APIsPERU generó el XML de prueba. Confirma el ambiente en el proveedor."):"Esta opción está guardada e inactiva.");
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(logAndGetErrorMessage(e, "Facturación electrónica", test ? "No se pudo comprobar la configuración." : "No se pudo guardar."));
    } finally { setSaving(false); }
  }

  if (loadFailed) return <p role="alert" className="text-sm text-amber-300">{error} <button className="underline" onClick={() => {setLoading(true);setError("");setLoadFailed(false);setRetry(n=>n+1);}}>Reintentar</button></p>;
  if (loading) return <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><RefreshCw size={12} className="animate-spin" />Cargando facturación electrónica…</p>;

  return (
    <fieldset disabled={saving||reading} className="min-w-0 space-y-3 pt-3 mt-1 border-t border-slate-700/60">
      <h4 className="text-xs font-bold text-white flex items-center gap-1.5"><FileCheck2 size={13} className="text-emerald-400" />Facturación electrónica SUNAT</h4>
      <p className="text-xs text-sky-200 break-words">Empresa activa · {companyName || "Mi empresa"} · ID …{companyId.slice(-8)}</p>
      <p className="text-xs text-slate-300">Verifica que la razón social y el RUC correspondan a esta empresa antes de guardar.</p>
      <div className="grid grid-cols-1 gap-1.5">
        {[
          { id: "sunat", title: "Directo a SUNAT (gratis)", desc: "Sin intermediarios ni costo por comprobante. Necesitas tu certificado digital (.pfx) y un usuario SOL secundario." },
          { id: "apisperu", title: "Proveedor APIsPERU", desc: "Ellos firman y envían por ti. Verifica el RUC y el ambiente en el panel del proveedor." },
          { id: "facturalibre", title: "FacturaLibre · Firma PSE", desc: "Plan Distribuidores · Boletas y facturas por empresa. FacturaLibre firma y envía a SUNAT." },
        ].map((o) => (
          <button key={o.id} aria-pressed={form.provider===o.id} type="button" onClick={() => set("provider", o.id)}
            className={`text-left p-2.5 rounded-lg border transition-colors ${form.provider === o.id ? "bg-emerald-500/10 border-emerald-500/60" : "bg-slate-800 border-slate-700 hover:border-slate-500"}`}>
            <div className="text-[11px] font-semibold text-white">{o.title}</div>
            <div className="text-[10px] text-slate-400 leading-snug">{o.desc}</div>
          </button>
        ))}
      </div>


      <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
        <input type="checkbox" checked={form.enabled} onChange={(e) => set("enabled", e.target.checked)} className="accent-emerald-500" />
        Activar facturación electrónica
      </label>
      {libre ? (
        <div className="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs text-slate-200">
          <div className="flex flex-wrap justify-between gap-2">
            <strong className="text-emerald-300">API multiempresa</strong>
            <span className="rounded bg-amber-400/10 px-2 text-amber-200">Producción</span>
          </div>
          <p>Usa el RUC y las series habilitadas por tu distribuidor. La firma PSE se gestiona en FacturaLibre.</p>
          <p className="break-all text-slate-300">ID para vincular tu empresa · {companyId}</p>
          <p className="text-amber-200">Al emitir enviarás comprobantes reales. Verificar el vínculo solo revisa la configuración del servidor.</p>
        </div>
      ) : <div className="grid grid-cols-2 gap-1.5">
        {[{ id: "beta", label: "Pruebas (beta)" }, { id: "produccion", label: "Producción" }].map((o) => (
          <button key={o.id} aria-pressed={form.environment===o.id} type="button" onClick={() => set("environment", o.id)}
            className={`px-2 py-2 rounded-lg text-[11px] font-semibold border transition-colors ${form.environment === o.id ? "bg-emerald-500 border-emerald-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-500"}`}>{o.label}</button>
        ))}
      </div>}
      {form.provider==="apisperu" && form.environment==="beta" && (
        <p className="text-xs text-amber-200">Pruebas (beta) identifica este perfil. Verifica el modo de pruebas en APIsPERU antes de emitir para evitar un envío real.</p>
      )}
      {direct ? (
        <div className="space-y-2 p-2.5 bg-slate-800/60 border border-slate-700 rounded-lg">
          <p className="text-[10px] text-slate-400 leading-snug">
            {form.environment === "beta"
              ? "Pruebas (beta) · Solo simulación, sin validez fiscal. VestiFlow usa MODDATOS como usuario y clave automáticamente. Carga un PFX o P12 de prueba vigente con su clave privada."
              : "Producción · Usa un usuario SOL secundario autorizado para enviar comprobantes, sin anteponer el RUC. Carga el certificado vigente registrado en SUNAT."}
            {" "}La clave SOL, el certificado y su contraseña se guardan cifrados.
          </p>
          {form.environment==="produccion" && <div className="grid grid-cols-2 gap-2">
            <Field label="Usuario SOL" value={form.solUser} onChange={v=>set("solUser",v.toUpperCase())} placeholder="Usuario secundario" maxLength={20} />
            <Field label={form.hasSolPassword?"Clave SOL guardada":"Clave SOL"} value={form.solPassword} onChange={v=>set("solPassword",v)} placeholder={form.hasSolPassword?"Vacío para conservar":"Clave del usuario secundario"} type="password" />
          </div>}
          <div>
            <label htmlFor={fieldPrefix + "-campo-2"} className="block text-[10px] text-slate-500 uppercase tracking-wider mb-1">Certificado digital (.pfx / .p12)</label>
            <input key={form.environment+form.hasCertificate} id={fieldPrefix + "-campo-2"} type="file" accept=".pfx,.p12,application/x-pkcs12" onChange={(e) => pickCertificate(e.target.files?.[0])}
              className="w-full text-[11px] text-slate-300 file:mr-2 file:py-1.5 file:px-2.5 file:rounded-md file:border-0 file:bg-slate-700 file:text-slate-200" />
            {form.certFileName && <p className="text-[10px] text-emerald-400 mt-1">Archivo seleccionado: {form.certFileName}</p>}
            {!form.certFileName && form.hasCertificate && (
              <p className="text-[10px] text-emerald-400 mt-1">
                Certificado guardado{form.certSubject ? `: ${form.certSubject}` : ""}{form.certExpiresAt ? ` · vence ${String(form.certExpiresAt).slice(0, 10)}` : ""}
              </p>
            )}
          </div>
          {(form.certificate || !form.hasCertificate) && (
            <Field label="Contraseña del certificado" value={form.certPassword} onChange={(v) => set("certPassword", v)} placeholder="Contraseña del .pfx" type="password" />
          )}
        </div>
      ) : libre ? null : (
        <Field label={form.hasToken ? "Token del proveedor (guardado — déjalo vacío para conservarlo)" : "Token del proveedor"} value={form.apiToken} onChange={(v) => set("apiToken", v)} placeholder="eyJ0eXAiOiJKV1Qi…" type="password" />
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label="RUC del negocio" value={form.ruc} onChange={v=>lookup.change(v,form,n=>set("ruc",n))} placeholder="20123456789" maxLength={11} />
        <Field label="Razón social" value={form.razonSocial} onChange={(v) => set("razonSocial", v)} placeholder="FERRETERÍA CHICLAYO S.A.C." />
      </div>
      {lookup.notice && <p role="status" className="text-xs text-sky-200">{lookup.notice}</p>}
      <Field label="Dirección fiscal" value={form.direccion} onChange={(v) => set("direccion", v)} placeholder="Av. José Balta 123, Chiclayo" />
      <div className="grid grid-cols-2 gap-2">
        <Field label="Ubigeo (6 dígitos)" value={form.ubigeo} onChange={(v) => set("ubigeo", v.replace(/\D/g, ""))} placeholder="140101" maxLength={6} />
        <Field label="Distrito" value={form.distrito} onChange={(v) => set("distrito", v)} placeholder="CHICLAYO" />
        <Field label="Provincia" value={form.provincia} onChange={(v) => set("provincia", v)} placeholder="CHICLAYO" />
        <Field label="Departamento" value={form.departamento} onChange={(v) => set("departamento", v)} placeholder="LAMBAYEQUE" />
      </div>
      {form.ubigeo && form.ubigeo.length!==6 && <p role="alert" className="text-xs text-amber-300">Ubigeo incompleto. Ingresa los seis dígitos del domicilio fiscal.</p>}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Serie de boletas" value={form.serieBoleta} onChange={(v) => set("serieBoleta", v.toUpperCase())} placeholder="B001" maxLength={4} />
        <Field label="Serie de facturas" value={form.serieFactura} onChange={(v) => set("serieFactura", v.toUpperCase())} placeholder="F001" maxLength={4} />
      </div>
      <label className="flex items-start gap-2 text-[11px] text-slate-400 cursor-pointer leading-snug">
        <input type="checkbox" checked={form.igvIncluded} onChange={(e) => set("igvIncluded", e.target.checked)} className="accent-emerald-500 mt-0.5" />
        Mis precios ya incluyen IGV (18%). Desmárcalo si tus precios son sin IGV y se les debe sumar.
      </label>
      <p className="text-xs text-amber-200">Cada opción guarda sus propios datos. Al activar una, las demás quedan guardadas e inactivas. {libre?"El administrador debe autorizar cualquier cambio de RUC.":"Si cambias el RUC, vuelve a ingresar las credenciales."}</p>
      {!direct && !libre && <p className="text-xs text-slate-300">El ambiente seleccionado en VestiFlow solo identifica el perfil. Usa el token de empresa de Facturación APIsPERU. Al probar o activar se solicita un XML de ejemplo con los datos del emisor. El ambiente real se configura en APIsPERU. Confírmalo allí antes de emitir.</p>}
      <button type="button" onClick={()=>handleSave(true)} className="w-full rounded-lg p-3 border border-sky-500 text-sky-200 text-sm">
        {direct?"Validar certificado sin emitir":libre?"Verificar vínculo sin emitir":"Probar token sin emitir"}
      </button>
      {error && <div role="alert" className="flex items-start gap-2 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-[11px] text-red-400"><AlertCircle size={12} className="flex-shrink-0 mt-0.5" />{error}</div>}
      {diagnosis && <p role="status" className="text-sm text-emerald-300">{diagnosis}</p>}
      <button type="button" onClick={()=>handleSave(false)} disabled={saving}
        className="w-full flex items-center justify-center gap-1.5 py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold text-xs rounded-lg transition-colors">
        {saving ? <RefreshCw size={13} className="animate-spin" /> : saved ? <CheckCircle size={13} /> : <Save size={13} />}
        {saved ? "Guardado" : "Guardar facturación electrónica"}
      </button>
      {!form.exists ? <p className="text-xs text-slate-400">Sin configuración guardada para {label}.</p> : !confirmDel ? (
        <button type="button" onClick={() => setConfirmDel(true)} disabled={saving}
          className="w-full flex items-center justify-center gap-1.5 py-2 text-[11px] text-red-400 hover:text-red-300 border border-red-500/30 hover:border-red-500/50 rounded-lg transition-colors">
          <Trash2 size={12} /> Borrar configuración de {label}
        </button>
      ) : (
        <div role="alertdialog" aria-label="Confirmar borrado" className="p-2.5 bg-red-500/10 border border-red-500/30 rounded-lg space-y-2">
          <p className="text-[11px] text-red-300 leading-snug">¿Borrar solo la configuración de <strong>{label}</strong>? {libre && "El vínculo del distribuidor seguirá intacto."} Se conservarán las demás configuraciones, los comprobantes y la numeración.</p>
          <div className="flex gap-2">
            <button type="button" onClick={handleDelete} disabled={saving} className="flex-1 py-2 bg-red-500 hover:bg-red-400 disabled:bg-slate-700 text-white text-xs font-semibold rounded-lg">Sí, borrar</button>
            <button type="button" onClick={() => setConfirmDel(false)} className="px-3 py-2 text-xs text-slate-400 hover:text-slate-200">Cancelar</button>
          </div>
        </div>
      )}
    </fieldset>
  );
}
