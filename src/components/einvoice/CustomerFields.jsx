// Datos del cliente para boleta / factura SUNAT. Las reglas vienen de utils/einvoiceRules.js
// (las mismas que aplica el servidor), así el cajero ve el problema ANTES de emitir.
import { BOLETA_ID_THRESHOLD } from "../../utils/einvoiceRules";

const INPUT = "w-full px-3 py-2 bg-slate-800 border border-slate-700 focus:border-amber-500 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none";
const LABEL = "text-[11px] text-slate-400 uppercase tracking-wider mb-1 block";

export default function CustomerFields({ docType, total, value, onChange }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const isFactura = docType === "factura";
  const needsId = total > BOLETA_ID_THRESHOLD;
  const idType = isFactura ? "6" : value.idType;
  const idLen = idType === "6" ? 11 : idType === "1" ? 8 : 12;

  return (
    <div className="space-y-3">
      {!isFactura && (
        <div>
          <label htmlFor="einv-idtype" className={LABEL}>Documento del cliente</label>
          <select id="einv-idtype" value={value.idType} onChange={e => set({ idType: e.target.value, idNumber: "" })} className={INPUT}>
            <option value="-" disabled={needsId}>Sin documento (clientes varios)</option>
            <option value="1">DNI</option>
            <option value="4">Carnet de extranjería</option>
            <option value="7">Pasaporte</option>
            <option value="6">RUC</option>
          </select>
          {needsId && <p className="text-[11px] text-amber-400 mt-1">Esta boleta supera S/ {BOLETA_ID_THRESHOLD}: SUNAT exige identificar al cliente.</p>}
        </div>
      )}

      {(isFactura || value.idType !== "-") && (
        <div>
          <label htmlFor="einv-idnum" className={LABEL}>{idType === "6" ? "RUC" : idType === "1" ? "DNI" : "Número de documento"}</label>
          <input id="einv-idnum" inputMode={idType === "6" || idType === "1" ? "numeric" : "text"} maxLength={idLen} value={value.idNumber}
            onChange={e => set({ idNumber: e.target.value.replace(idType === "4" || idType === "7" ? /[^a-zA-Z0-9]/g : /\D/g, "") })}
            placeholder={idType === "6" ? "20123456789" : idType === "1" ? "12345678" : ""} className={`${INPUT} font-mono`} />
        </div>
      )}

      <div>
        <label htmlFor="einv-name" className={LABEL}>{isFactura ? "Razón social" : "Nombre del cliente"}{!isFactura && value.idType === "-" ? " (opcional)" : ""}</label>
        <input id="einv-name" value={value.name} onChange={e => set({ name: e.target.value })} maxLength={200}
          placeholder={isFactura ? "Empresa S.A.C." : value.idType === "-" ? "CLIENTES VARIOS" : "Nombre y apellidos"} className={INPUT} />
      </div>

      {isFactura && (
        <div>
          <label htmlFor="einv-addr" className={LABEL}>Dirección fiscal</label>
          <input id="einv-addr" value={value.address} onChange={e => set({ address: e.target.value })} maxLength={250} placeholder="Av. Ejemplo 123, Chiclayo" className={INPUT} />
        </div>
      )}

      <div>
        <label htmlFor="einv-mail" className={LABEL}>Correo para enviarle el comprobante (opcional)</label>
        <input id="einv-mail" type="email" value={value.email} onChange={e => set({ email: e.target.value })} maxLength={120} placeholder="cliente@correo.com" className={INPUT} />
      </div>
    </div>
  );
}
