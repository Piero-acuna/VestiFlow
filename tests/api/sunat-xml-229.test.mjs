import test from "node:test";
import assert from "node:assert/strict";
import {buildZip, interpretResponse, interpretStatus, interpretTicket} from "../../api/_sunatSoap.js";

const soap = body => `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="urn:prueba"><s:Body>${body}</s:Body></s:Envelope>`;
function cdr(code) {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <ApplicationResponse xmlns:cbc="urn:cbc" xmlns:cac="urn:cac">
      <cbc:Note>Observación 01</cbc:Note><cbc:Note>A &amp; B</cbc:Note>
      <cac:DocumentResponse><cac:Response>
        <cbc:ResponseCode>${code}</cbc:ResponseCode>
        <cbc:Description>Prueba de recepción</cbc:Description>
      </cac:Response></cac:DocumentResponse>
    </ApplicationResponse>`;
  return {xml, encoded:buildZip("R-prueba",xml).toString("base64")};
}
test("SOAP de factura mantiene notas, caracteres y XML original del CDR",()=>{
  const {xml,encoded}=cdr("0");
  const result=interpretResponse(200,soap(`<m:sendBillResponse><applicationResponse>${encoded}</applicationResponse></m:sendBillResponse>`));
  assert.deepEqual(result,{outcome:"accepted",code:"0",message:"Prueba de recepción",notes:["Observación 01","A & B"],cdrXml:xml});
});
test("SOAP conserva ceros iniciales del ticket y del código de rechazo",()=>{
  const ticket=interpretTicket(200,soap("<m:sendSummaryResponse><ticket>0000123</ticket></m:sendSummaryResponse>"));
  assert.deepEqual(ticket,{outcome:"pending",ticket:"0000123"});
  const result=interpretStatus(200,soap(`<m:getStatusResponse><status><statusCode>99</statusCode><content>${cdr("0123").encoded}</content></status></m:getStatusResponse>`));
  assert.equal(result.outcome,"rejected");
  assert.equal(result.code,"0123");
});
test("SOAP diferencia procesamiento pendiente y CDR ilegible",()=>{
  const pending=interpretStatus(200,soap("<m:getStatusResponse><status><statusCode>98</statusCode></status></m:getStatusResponse>"));
  assert.equal(pending.outcome,"pending");
  const bad=interpretResponse(200,soap("<m:sendBillResponse><applicationResponse>YWJj</applicationResponse></m:sendBillResponse>"));
  assert.equal(bad.outcome,"error");
});
