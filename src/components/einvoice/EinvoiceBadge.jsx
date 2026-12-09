// Insignia del comprobante SUNAT de una venta: serie-número + estado, con enlace al PDF.
import { FileText } from "lucide-react";
import { einvoiceState } from "./helpers";

const TONE = {
  emerald: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  amber: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  red: "bg-red-500/15 text-red-300 border-red-500/30",
};

export default function EinvoiceBadge({ doc }) {
  const st = einvoiceState(doc);
  if (!st) return null;
  const { Icon } = st;
  const label = doc.status === "issued" || doc.status === "pending" || doc.status === "error"
    ? `${doc.serie}-${String(doc.numero).padStart(doc.numero > 99999 ? 0 : 1, "0")}` : "";
  const href = doc.pdfUrl || doc.publicUrl;
  const inner = (<><Icon size={11} /><span className="font-mono">{label}</span><span className="hidden lg:inline">· {st.label}</span>{doc.status === "issued" && href && <FileText size={11} />}</>);
  const cls = `inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border whitespace-nowrap ${TONE[st.tone]}`;
  return doc.status === "issued" && href
    ? <a href={href} target="_blank" rel="noopener noreferrer" title={`${st.label}${st.hint ? ` — ${st.hint}` : ""}. Abrir PDF`} className={`${cls} hover:brightness-125`}>{inner}</a>
    : <span title={st.hint} className={cls}>{inner}</span>;
}
