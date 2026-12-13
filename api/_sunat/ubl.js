// ─────────────────────────────────────────────────────────────────────────────
// api/_sunat/ubl.js — XML UBL 2.1 de Factura (01) y Boleta (03) para SUNAT
// Estructura verificada contra la plantilla de la implementación abierta Greenter y la guía
// de SUNAT (CustomizationID 2.0, InvoiceTypeCode con listID de tipo de operación, IGV 1000/VAT).
// Esta función solo ARMA el XML sin firma (deja el ExtensionContent vacío para la firma).
// ─────────────────────────────────────────────────────────────────────────────
export const DOC_CODES = { factura: "01", boleta: "03" };
export const SIGNATURE_ID = "SIGN-VESTIFLOW";
/** Cliente sin documento (boleta ≤ S/ 700): tipo 0 y "-" (como "Clientes varios"). Ajustable en un solo lugar. */
export const ANON_CUSTOMER_DOC = { type: "0", number: "-" };

const xesc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cdata = (s) => `<![CDATA[${String(s ?? "").replace(/\]\]>/g, "]]&gt;")}]]>`;
const money = (n) => (Math.round((Number(n) + Number.EPSILON) * 100) / 100).toFixed(2);
/** Hasta 10 decimales (precios/valores unitarios), mínimo 2. */
const dec = (n, max = 10) => { const s = Number(Number(n).toFixed(max)).toString(); const [i, f = ""] = s.split("."); return f.length >= 2 ? s : `${i}.${f.padEnd(2, "0")}`; };
const qty = (n) => Number(Number(n).toFixed(10)).toString();

/**
 * @param {object} p
 * @param {"factura"|"boleta"} p.docType
 * @param {object} p.issuer   { ruc, razonSocial, nombreComercial?, ubigeo, direccion, departamento?, provincia?, distrito?, codLocal }
 * @param {object} p.customer { docType, docNumber, name, address? }  (docType SUNAT: 6,1,4,7,"-")
 * @param {string} p.serie  @param {number} p.numero  @param {string} p.issueDate "YYYY-MM-DD"  @param {string} p.issueTime "HH:MM:SS"
 * @param {object} p.computed  { items, totalGravada, totalIgv, total }  (ver computeDocument)
 * @param {string} p.legend    monto en letras
 */
export function buildInvoiceXml({ docType, issuer, customer, serie, numero, issueDate, issueTime, computed, legend }) {
  const cur = "PEN";
  const a = (n) => `<cbc:TaxAmount currencyID="${cur}">${money(n)}</cbc:TaxAmount>`;
  const igvScheme = `<cac:TaxScheme><cbc:ID>1000</cbc:ID><cbc:Name>IGV</cbc:Name><cbc:TaxTypeCode>VAT</cbc:TaxTypeCode></cac:TaxScheme>`;

  const cId = customer.docType === "-" ? ANON_CUSTOMER_DOC : { type: customer.docType, number: customer.docNumber };
  const addr = issuer;
  const lines = computed.items.map((it, i) => `
  <cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="NIU">${qty(it.qty)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${cur}">${money(it.lineValue)}</cbc:LineExtensionAmount>
    <cac:PricingReference>
      <cac:AlternativeConditionPrice>
        <cbc:PriceAmount currencyID="${cur}">${dec(it.unitPrice)}</cbc:PriceAmount>
        <cbc:PriceTypeCode>01</cbc:PriceTypeCode>
      </cac:AlternativeConditionPrice>
    </cac:PricingReference>
    <cac:TaxTotal>
      ${a(it.igv)}
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="${cur}">${money(it.lineValue)}</cbc:TaxableAmount>
        ${a(it.igv)}
        <cac:TaxCategory>
          <cbc:Percent>18.00</cbc:Percent>
          <cbc:TaxExemptionReasonCode>10</cbc:TaxExemptionReasonCode>
          ${igvScheme}
        </cac:TaxCategory>
      </cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Description>${cdata(it.description)}</cbc:Description>${it.sku ? `
      <cac:SellersItemIdentification><cbc:ID>${xesc(it.sku)}</cbc:ID></cac:SellersItemIdentification>` : ""}
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${cur}">${dec(it.unitValue)}</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>`).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">
  <ext:UBLExtensions>
    <ext:UBLExtension>
      <ext:ExtensionContent/>
    </ext:UBLExtension>
  </ext:UBLExtensions>
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>2.0</cbc:CustomizationID>
  <cbc:ID>${xesc(serie)}-${numero}</cbc:ID>
  <cbc:IssueDate>${issueDate}</cbc:IssueDate>
  <cbc:IssueTime>${issueTime}</cbc:IssueTime>
  <cbc:InvoiceTypeCode listID="0101">${DOC_CODES[docType]}</cbc:InvoiceTypeCode>
  <cbc:Note languageLocaleID="1000">${cdata(legend)}</cbc:Note>
  <cbc:DocumentCurrencyCode>${cur}</cbc:DocumentCurrencyCode>
  <cac:Signature>
    <cbc:ID>${xesc(issuer.ruc)}</cbc:ID>
    <cac:SignatoryParty>
      <cac:PartyIdentification><cbc:ID>${xesc(issuer.ruc)}</cbc:ID></cac:PartyIdentification>
      <cac:PartyName><cbc:Name>${cdata(issuer.razonSocial)}</cbc:Name></cac:PartyName>
    </cac:SignatoryParty>
    <cac:DigitalSignatureAttachment>
      <cac:ExternalReference><cbc:URI>#${SIGNATURE_ID}</cbc:URI></cac:ExternalReference>
    </cac:DigitalSignatureAttachment>
  </cac:Signature>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyIdentification><cbc:ID schemeID="6">${xesc(issuer.ruc)}</cbc:ID></cac:PartyIdentification>${issuer.nombreComercial ? `
      <cac:PartyName><cbc:Name>${cdata(issuer.nombreComercial)}</cbc:Name></cac:PartyName>` : ""}
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${cdata(issuer.razonSocial)}</cbc:RegistrationName>
        <cac:RegistrationAddress>
          <cbc:ID>${xesc(addr.ubigeo)}</cbc:ID>
          <cbc:AddressTypeCode>${xesc(addr.codLocal || "0000")}</cbc:AddressTypeCode>${addr.provincia ? `
          <cbc:CityName>${xesc(addr.provincia)}</cbc:CityName>` : ""}${addr.departamento ? `
          <cbc:CountrySubentity>${xesc(addr.departamento)}</cbc:CountrySubentity>` : ""}${addr.distrito ? `
          <cbc:District>${xesc(addr.distrito)}</cbc:District>` : ""}
          <cac:AddressLine><cbc:Line>${cdata(addr.direccion)}</cbc:Line></cac:AddressLine>
          <cac:Country><cbc:IdentificationCode>PE</cbc:IdentificationCode></cac:Country>
        </cac:RegistrationAddress>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyIdentification><cbc:ID schemeID="${xesc(cId.type)}">${xesc(cId.number)}</cbc:ID></cac:PartyIdentification>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${cdata(customer.name)}</cbc:RegistrationName>${customer.address ? `
        <cac:RegistrationAddress>
          <cac:AddressLine><cbc:Line>${cdata(customer.address)}</cbc:Line></cac:AddressLine>
          <cac:Country><cbc:IdentificationCode>PE</cbc:IdentificationCode></cac:Country>
        </cac:RegistrationAddress>` : ""}
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>${docType === "factura" ? `
  <cac:PaymentTerms>
    <cbc:ID>FormaPago</cbc:ID>
    <cbc:PaymentMeansID>Contado</cbc:PaymentMeansID>
  </cac:PaymentTerms>` : ""}
  <cac:TaxTotal>
    ${a(computed.totalIgv)}
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${cur}">${money(computed.totalGravada)}</cbc:TaxableAmount>
      ${a(computed.totalIgv)}
      <cac:TaxCategory>${igvScheme}</cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${cur}">${money(computed.totalGravada)}</cbc:LineExtensionAmount>
    <cbc:TaxInclusiveAmount currencyID="${cur}">${money(computed.total)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${cur}">${money(computed.total)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${lines}
</Invoice>
`;
}
