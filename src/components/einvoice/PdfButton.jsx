// Botón que abre la representación impresa (PDF) de un comprobante emitido a SUNAT.
// El PDF se arma en el navegador con los datos guardados al emitir (no sale a ningún tercero).
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { openElectronicPdf, downloadElectronicFile } from "../../services/einvoiceFiles";

export default function PdfButton({ docId, kind = "pdf", className = "", title, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function click(e) {
    e.stopPropagation();
    if (busy) return;
    setBusy(true); setError("");
    try {
      if (kind === "pdf") await openElectronicPdf(docId); else await downloadElectronicFile(docId, kind);
    } catch (err) {
      setError(err?.message || "No se pudo abrir el archivo.");
    }
    setBusy(false);
  }
  return (
    <>
      <button type="button" onClick={click} disabled={busy} title={error || title} className={className}>
        {busy ? <Loader2 size={12} className="animate-spin" /> : children}
      </button>
      {error && <span role="alert" className="block text-[10px] text-red-400 mt-1">{error}</span>}
    </>
  );
}
