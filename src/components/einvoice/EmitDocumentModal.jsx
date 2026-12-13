// Ventana "Emitir comprobante electrónico": boleta o factura SUNAT para una venta guardada.
// Los montos NO se mandan: el servidor los lee de la venta. Aquí solo se elige el tipo y se
// capturan los datos del cliente. Si algo falla, la venta sigue intacta y se puede reintentar.
import { useState } from "react";
import { createPortal } from "react-dom";
import { X, Loader2, FileCheck2, CheckCircle2, AlertCircle, Printer, FileCode2 } from "lucide-react";
import CustomerFields from "./CustomerFields";
import { EMPTY_CUSTOMER, toApiCustomer, customerError } from "./helpers";
import { emitElectronicDocument } from "../../services/einvoice";
import { formatMoney } from "../../utils/currency";
import PdfButton from "./PdfButton";

export default function EmitDocumentModal({ companyId, sale, settings, getIdToken, currencySymbol = "S/", onClose, onDone }) {
  const [docType, setDocType] = useState("boleta");
  const [cust, setCust] = useState({ ...EMPTY_CUSTOMER, idType: sale.total > 700 ? "1" : "-", name: sale.clientName || "" });   // > S/ 700: SUNAT exige identificar
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);       // respuesta del servidor
  const issued = result?.ok ? result.document : null;

  const localError = customerError(docType, cust, sale.total);
  const serie = docType === "factura" ? settings?.serie_factura : settings?.serie_boleta;

  function pickType(t) {
    setDocType(t); setResult(null);
    setCust(c => ({ ...c, idType: t === "factura" ? "6" : (sale.total > 700 ? "1" : "-"), idNumber: "" }));
  }

  async function submit(e) {
    e.preventDefault();
    if (localError || busy) return;
    setBusy(true); setResult(null);
    const r = await emitElectronicDocument(getIdToken, { companyId, sourceIds: sale.ids, docType, customer: toApiCustomer(docType, cust) });
    setResult(r); setBusy(false);
    if (r.ok) onDone?.(r.document);
  }

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div role="dialog" aria-modal="true" aria-label="Emitir comprobante electrónico"
        className="relative z-10 w-full max-w-md max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between p-4 border-b border-slate-700">
          <h3 className="flex items-center gap-2 font-bold text-white text-sm"><FileCheck2 size={16} className="text-amber-400" /> Comprobante electrónico SUNAT</h3>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Cerrar" className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400"><X size={16} /></button>
        </div>

        {issued ? (
          <div className="p-5 space-y-4 text-center">
            <CheckCircle2 size={40} className="text-emerald-400 mx-auto" />
            <div>
              <p className="text-white font-bold">{issued.doc_type === "factura" ? "Factura" : "Boleta"} {issued.serie}-{issued.numero} {result.already ? "ya emitida" : "emitida"}</p>
              <p className="text-sm text-slate-400 mt-1">{issued.sunat_accepted === true ? (issued.environment === "beta" ? "Aceptada por SUNAT (pruebas)." : "Aceptada por SUNAT.") : issued.sunat_accepted === false ? `SUNAT la rechazó: ${issued.sunat_description || "revisa el detalle en tu cuenta"}.` : "Enviada a SUNAT; la respuesta puede tardar unos minutos."}</p>
              <p className="text-sm text-slate-300 mt-1 font-mono">{formatMoney(issued.total, currencySymbol)}</p>
            </div>
            {issued.environment === "beta" && (
              <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">Comprobante de PRUEBA (ambiente beta de SUNAT): no tiene validez tributaria.</p>
            )}
            <div className="flex gap-2">
              <PdfButton docId={issued.id} className="flex-1 flex items-center justify-center gap-1.5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-bold rounded-lg text-sm"><Printer size={14} /> Ver / imprimir PDF</PdfButton>
              <button type="button" onClick={onClose} className="px-4 py-2.5 bg-slate-800 border border-slate-700 text-slate-300 rounded-lg text-sm font-semibold">Cerrar</button>
            </div>
            <div className="flex justify-center gap-4 text-[11px]">
              <PdfButton docId={issued.id} kind="xml" title="Descargar el XML firmado" className="flex items-center gap-1 text-slate-400 hover:text-amber-400"><FileCode2 size={12} /> XML firmado</PdfButton>
              <PdfButton docId={issued.id} kind="cdr" title="Descargar la constancia de recepción de SUNAT" className="flex items-center gap-1 text-slate-400 hover:text-amber-400"><FileCode2 size={12} /> CDR de SUNAT</PdfButton>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="p-4 space-y-4">
            <div className="flex items-center justify-between bg-slate-800/60 border border-slate-700/60 rounded-lg px-3 py-2.5 text-sm">
              <span className="text-slate-400 truncate pr-2">{sale.label}</span>
              <span className="font-mono font-bold text-amber-400 whitespace-nowrap">{formatMoney(sale.total, currencySymbol)}</span>
            </div>

            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo de comprobante">
              {[["boleta", "Boleta", settings?.serie_boleta], ["factura", "Factura", settings?.serie_factura]].map(([id, label, s]) => (
                <button key={id} type="button" onClick={() => pickType(id)} aria-pressed={docType === id}
                  className={`px-3 py-2.5 rounded-lg border text-left transition-colors ${docType === id ? "bg-amber-500/15 border-amber-500 text-amber-400" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"}`}>
                  <span className="block text-sm font-semibold">{label}</span>
                  <span className="block text-[10px] opacity-70 font-mono">Serie {s}</span>
                </button>
              ))}
            </div>

            <CustomerFields docType={docType} total={sale.total} value={cust} onChange={setCust} />

            {result && !result.ok && (
              <div role="alert" className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-300">
                <AlertCircle size={14} className="flex-shrink-0 mt-0.5" /><span>{result.error}</span>
              </div>
            )}
            {localError && (cust.idNumber || cust.name || docType === "factura") && (
              <p className="text-[11px] text-amber-400">{localError}</p>
            )}

            <button type="submit" disabled={busy || Boolean(localError)}
              className="w-full flex items-center justify-center gap-2 py-3 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-lg text-sm transition-colors">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <FileCheck2 size={15} />}
              {busy ? "Emitiendo…" : `Emitir ${docType === "factura" ? "factura" : "boleta"} ${serie || ""}`}
            </button>
            <p className="text-[10px] text-slate-500 text-center">Se envía a SUNAT en el momento. El monto sale de la venta registrada.</p>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
