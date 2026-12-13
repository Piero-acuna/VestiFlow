// Insignia del comprobante SUNAT de una venta: serie-número + estado; al tocarla abre el PDF.
import { FileText } from "lucide-react";
import { einvoiceState } from "./helpers";
import PdfButton from "./PdfButton";

const TONE = {
  emerald: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  amber: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  red: "bg-red-500/15 text-red-300 border-red-500/30",
};

export default function EinvoiceBadge({ doc }) {
  const st = einvoiceState(doc);
  if (!st) return null;
  const { Icon } = st;
  const label = `${doc.serie}-${doc.numero}`;
  const cls = `inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border whitespace-nowrap ${TONE[st.tone]}`;
  const inner = (<><Icon size={11} /><span className="font-mono">{label}</span><span className="hidden lg:inline">· {st.label}</span>{doc.environment === "beta" && <span className="px-1 rounded bg-black/30 text-[9px] font-bold">PRUEBA</span>}{doc.status === "issued" && <FileText size={11} />}</>);
  return doc.status === "issued"
    ? <PdfButton docId={doc.id} title={`${st.label}${st.hint ? ` — ${st.hint}` : ""}. Abrir PDF`} className={`${cls} hover:brightness-125`}>{inner}</PdfButton>
    : <span title={st.hint} className={cls}>{inner}</span>;
}
