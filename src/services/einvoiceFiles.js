// Archivos de un comprobante emitido: representación impresa (PDF), XML firmado y CDR de SUNAT.
// Se leen bajo demanda (pesan más que la fila del comprobante) y solo los ve quien puede ver ventas/finanzas.
import { supabase } from "../lib/supabaseClient";
import { assertNoError } from "./firestore/shared";
import { buildElectronicPdf } from "../utils/generateElectronicPDF";

export async function getElectronicDocumentFiles(documentId) {
  const { data, error } = await supabase.from("electronic_document_files").select("xml_signed, cdr_xml, document_data").eq("document_id", documentId).maybeSingle();
  assertNoError(error, "getElectronicDocumentFiles");
  if (!data) throw new Error("No se encontraron los archivos de este comprobante.");
  return { xml: data.xml_signed, cdr: data.cdr_xml, data: data.document_data };
}

const download = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

/** Abre el PDF en una pestaña nueva (o lo descarga si el navegador bloquea la ventana). Devuelve true si funcionó. */
export async function openElectronicPdf(documentId) {
  const win = window.open("", "_blank");              // se abre YA (dentro del clic) para que no la bloquee el navegador
  try {
    const { data } = await getElectronicDocumentFiles(documentId);
    const { pdf, filename } = await buildElectronicPdf(data);
    if (win) { win.location.href = URL.createObjectURL(pdf.output("blob")); } else { pdf.save(filename); }
    return true;
  } catch (err) {
    if (win) win.close();
    throw err;
  }
}

/** Descarga el XML firmado (kind "xml") o el CDR (kind "cdr"). */
export async function downloadElectronicFile(documentId, kind) {
  const { xml, cdr, data } = await getElectronicDocumentFiles(documentId);
  const base = `${data.issuer.ruc}-${data.docType === "factura" ? "01" : "03"}-${data.serie}-${data.numero}`;
  const content = kind === "cdr" ? cdr : xml;
  if (!content) throw new Error("Este archivo no está disponible.");
  download(new Blob([content], { type: "application/xml" }), kind === "cdr" ? `R-${base}.xml` : `${base}.xml`);
}
