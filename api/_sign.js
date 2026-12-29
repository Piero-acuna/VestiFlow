import {openPfx} from "../src/utils/pfx.js";
// Firma digital XMLDSig (enveloped) del comprobante con el certificado .pfx de la empresa.
// Parámetros que SUNAT acepta para el SEE: c14n 1.0, RSA-SHA1/SHA1, Reference URI="" y la firma dentro
// de ext:UBLExtensions/ext:UBLExtension/ext:ExtensionContent. La clave privada solo vive en memoria.
import { SignedXml } from "xml-crypto";
import forge from "node-forge";
import { SIGNATURE_ID } from "./_ubl.js";

const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";

export function loadPfx(pfxBase64,passphrase){
  const {key,mine,notAfter,subject}=openPfx(pfxBase64,passphrase);
  return {privateKeyPem:forge.pki.privateKeyToPem(key),certPem:forge.pki.certificateToPem(mine),notAfter,subject};
}

/** Firma el XML UBL y devuelve { xml, digest } (digest = DigestValue, para el código QR). */
export function signUbl(xml, { privateKeyPem, certPem }) {
  const sig = new SignedXml({
    privateKey: privateKeyPem,
    publicCert: certPem,
    signatureAlgorithm: "http://www.w3.org/2000/09/xmldsig#rsa-sha1",
    canonicalizationAlgorithm: C14N,
    getKeyInfoContent: SignedXml.getKeyInfoContent,
  });
  sig.addReference({
    xpath: "/*",
    isEmptyUri: true,
    digestAlgorithm: "http://www.w3.org/2000/09/xmldsig#sha1",
    transforms: [ENVELOPED, C14N],
  });
  sig.computeSignature(xml, {
    prefix: "ds",
    attrs: { Id: SIGNATURE_ID },
    location: { reference: "//*[local-name(.)='ExtensionContent']", action: "append" },
  });
  const signed = sig.getSignedXml();
  const digest = /<(?:ds:)?DigestValue>([^<]+)<\/(?:ds:)?DigestValue>/.exec(signed)?.[1] || null;
  return { xml: signed, digest };
}

/** Verifica una firma (usado en pruebas y como autochequeo antes de enviar). */
export function verifySignature(signedXml, certPem) {
  const v = new SignedXml({ publicCert: certPem });
  const m = /<ds:Signature[\s\S]*<\/ds:Signature>/.exec(signedXml);
  if (!m) return false;
  v.loadSignature(m[0]);
  return v.checkSignature(signedXml);
}
