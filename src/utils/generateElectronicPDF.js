// ─────────────────────────────────────────────────────────────────────────────
// src/utils/generateElectronicPDF.js
//
// REPRESENTACIÓN IMPRESA de una boleta / factura electrónica emitida a SUNAT: emisor, cliente,
// detalle, totales, monto en letras, código QR y código hash (el DigestValue de la firma).
// Se arma en el navegador con los datos guardados al emitir (electronic_document_files.document_data):
// no se vuelve a calcular nada. En el ambiente de PRUEBAS (beta) lleva una marca visible porque ese
// comprobante no tiene validez tributaria.
// ─────────────────────────────────────────────────────────────────────────────
const INK = [30, 41, 59], SUB = [100, 116, 139], LINE = [203, 213, 225], ALT = [248, 250, 252], HEAD = [30, 41, 59];
const TITLES = { factura: "FACTURA ELECTRÓNICA", boleta: "BOLETA DE VENTA ELECTRÓNICA" };
const DOC_LABEL = { "6": "RUC", "1": "DNI", "4": "CARNET EXT.", "7": "PASAPORTE", "-": "SIN DOCUMENTO", "0": "SIN DOCUMENTO" };

const money = (n) => `S/ ${Number(n || 0).toFixed(2)}`;
const dmy = (iso) => { const [y, m, d] = String(iso || "").slice(0, 10).split("-"); return d ? `${d}/${m}/${y}` : ""; };
const fill = (p, c) => p.setFillColor(c[0], c[1], c[2]);
const draw = (p, c) => p.setDrawColor(c[0], c[1], c[2]);
const ink = (p, c) => p.setTextColor(c[0], c[1], c[2]);

/** @param {object} data  document_data guardado al emitir  @returns {Promise<{ pdf, filename }>} */
export async function buildElectronicPdf(data) {
  const [pdfMod, qrMod] = await Promise.all([import("jspdf"), import("qrcode")]);
  const JsPDF = pdfMod.jsPDF || pdfMod.default?.jsPDF || pdfMod.default;        // el export cambia entre Vite (navegador) y Node
  const QRCode = qrMod.toDataURL ? qrMod : qrMod.default;
  const pdf = new JsPDF({ unit: "mm", format: "a4" });
  const W = 210, M = 14, R = W - M;
  const { issuer, customer, items, totals } = data;
  const number = `${data.serie}-${data.numero}`;
  const test = data.environment === "beta";

  // ── Emisor (izquierda) y recuadro del comprobante (derecha) ──
  let y = 18;
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(13); ink(pdf, INK);
  const nameLines = pdf.splitTextToSize(issuer.razonSocial || "", 112);
  pdf.text(nameLines, M, y); y += nameLines.length * 5.2;
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(8.5); ink(pdf, SUB);
  if (issuer.nombreComercial) { pdf.text(issuer.nombreComercial, M, y); y += 4.2; }
  const addr = pdf.splitTextToSize([issuer.direccion, [issuer.distrito, issuer.provincia, issuer.departamento].filter(Boolean).join(" - ")].filter(Boolean).join(" · "), 112);
  pdf.text(addr, M, y);

  draw(pdf, INK); pdf.setLineWidth(0.5); pdf.roundedRect(R - 66, 12, 66, 32, 2, 2);
  pdf.setFont("helvetica", "bold"); ink(pdf, INK);
  pdf.setFontSize(10); pdf.text(`R.U.C. ${issuer.ruc}`, R - 33, 20, { align: "center" });
  pdf.setFontSize(9.5); pdf.text(pdf.splitTextToSize(TITLES[data.docType], 60), R - 33, 27, { align: "center" });
  pdf.setFontSize(13); pdf.text(number, R - 33, 39, { align: "center" });

  // ── Cliente ──
  y = 54;
  fill(pdf, ALT); pdf.rect(M, y - 4.5, R - M, 20, "F");
  pdf.setFontSize(8.5);
  const row = (label, value, x, yy, w = 70) => {
    pdf.setFont("helvetica", "bold"); ink(pdf, SUB); pdf.text(label, x, yy);
    pdf.setFont("helvetica", "normal"); ink(pdf, INK); pdf.text(pdf.splitTextToSize(String(value || "—"), w), x + 28, yy);
  };
  row("Fecha de emisión:", `${dmy(data.issueDate)}  ${data.issueTime || ""}`, M + 2, y);
  row(`${DOC_LABEL[customer.docType] || "Documento"}:`, customer.docType === "-" ? "—" : customer.docNumber, M + 100, y, 60);
  row("Señor(es):", customer.name, M + 2, y + 6, 150);
  row("Dirección:", customer.address, M + 2, y + 12, 150);
  y += 24;

  // ── Detalle ──
  const col = { qty: M + 2, code: M + 20, desc: M + 44, unit: R - 38, total: R - 2 };
  const header = () => {
    fill(pdf, HEAD); pdf.rect(M, y, R - M, 7, "F");
    pdf.setFont("helvetica", "bold"); pdf.setFontSize(8); pdf.setTextColor(255, 255, 255);
    pdf.text("CANT.", col.qty, y + 4.7); pdf.text("CÓDIGO", col.code, y + 4.7); pdf.text("DESCRIPCIÓN", col.desc, y + 4.7);
    pdf.text("P. UNIT.", col.unit, y + 4.7, { align: "right" }); pdf.text("IMPORTE", col.total, y + 4.7, { align: "right" });
    y += 13;
  };
  header();
  pdf.setFontSize(8.5);
  items.forEach((it, i) => {
    const desc = pdf.splitTextToSize(it.description || "", col.unit - col.desc - 14);
    const h = Math.max(6, desc.length * 4.2 + 2);
    if (y + h > 245) { pdf.addPage(); y = 18; header(); pdf.setFontSize(8.5); }
    if (i % 2) { fill(pdf, ALT); pdf.rect(M, y - 3.6, R - M, h, "F"); }
    pdf.setFont("helvetica", "normal"); ink(pdf, INK);
    pdf.text(String(it.qty), col.qty, y); pdf.text(String(it.sku || "").slice(0, 14), col.code, y);
    pdf.text(desc, col.desc, y);
    pdf.text(Number(it.unitPrice).toFixed(2), col.unit, y, { align: "right" }); pdf.text(Number(it.total).toFixed(2), col.total, y, { align: "right" });
    y += h;
  });
  draw(pdf, LINE); pdf.setLineWidth(0.3); pdf.line(M, y - 1, R, y - 1);

  // ── Totales y monto en letras ──
  y += 5;
  if (y > 232) { pdf.addPage(); y = 20; }
  const y0 = y;
  const tot = (label, value, bold = false) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal"); pdf.setFontSize(bold ? 10.5 : 9); ink(pdf, bold ? INK : SUB);
    pdf.text(label, R - 62, y); pdf.text(money(value), R - 2, y, { align: "right" }); y += bold ? 7 : 5.5;
  };
  tot("Op. Gravada", totals.gravada); tot("IGV (18%)", totals.igv);
  draw(pdf, INK); pdf.setLineWidth(0.4); pdf.line(R - 62, y - 3.6, R, y - 3.6); y += 1.5;
  tot("IMPORTE TOTAL", totals.total, true);
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(8.5); ink(pdf, INK);
  pdf.text(pdf.splitTextToSize(data.legend, 112), M, y0);

  // ── QR + hash ──
  const qr = await QRCode.toDataURL(data.qrText, { errorCorrectionLevel: "M", margin: 0, width: 260 });
  y = Math.max(y + 6, 238);
  pdf.addImage(qr, "PNG", M, y, 30, 30);
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(7.5); ink(pdf, SUB);
  pdf.text(pdf.splitTextToSize(`Representación impresa de la ${TITLES[data.docType].toLowerCase()}. Consulte su validez en www.sunat.gob.pe`, 140), M + 35, y + 6);
  pdf.setFont("helvetica", "bold"); ink(pdf, INK); pdf.text("Hash:", M + 35, y + 14);
  pdf.setFont("courier", "normal"); pdf.setFontSize(7.5); pdf.text(data.hash || "", M + 46, y + 14);

  // ── Marca de PRUEBA ──
  if (test) {
    const total = pdf.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      pdf.setPage(p);
      pdf.setFont("helvetica", "bold"); pdf.setTextColor(210, 215, 222); pdf.setFontSize(46);
      pdf.text("PRUEBA", W / 2, 150, { align: "center", angle: 35 });
      pdf.setFontSize(10); pdf.setTextColor(180, 83, 9);
      pdf.text("COMPROBANTE DE PRUEBA (SUNAT beta) — SIN VALIDEZ TRIBUTARIA", W / 2, 8, { align: "center" });
    }
  }
  return { pdf, filename: `${issuer.ruc}-${data.docType === "factura" ? "01" : "03"}-${number}.pdf` };
}
