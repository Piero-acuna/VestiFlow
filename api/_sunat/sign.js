// ─────────────────────────────────────────────────────────────────────────────
// api/_sunat/sign.js — certificado digital (.pfx) y firma XMLDSig del comprobante
// Firma "enveloped" con canonicalización C14N 2001 y la firma dentro de
// ext:UBLExtensions/ext:UBLExtension/ext:ExtensionContent (lo que valida SUNAT).
// Algoritmo: RSA-SHA256 por defecto (SUNAT admite SHA-1 y SHA-256); se puede forzar con SUNAT_SIGN_ALGO=sha1.
// ─────────────────────────────────────────────────────────────────────────────
import forge from "node-forge";
import { SignedXml } from "xml-crypto";
import { SIGNATURE_ID } from "./ubl.js";

const ALGOS = {
  sha256: { sig: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", digest: "http://www.w3.org/2001/04/xmlenc#sha256" },
  sha1:   { sig: "http://www.w3.org/2000/09/xmldsig#rsa-sha1",        digest: "http://www.w3.org/2000/09/xmldsig#sha1" },
};

const cn = (attrs) => (attrs.find((x) => x.shortName === "CN") || {}).value || "";

/** Lee un .pfx/.p12 (base64) con su clave. Lanza Error con mensaje claro si no se puede. */
export function loadPfx(pfxBase64, password) {
  let p12;
  try {
    const der = forge.util.decode64(String(pfxBase64 || "").replace(/\s+/g, ""));
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), false, String(password ?? ""));
  } catch (err) {
    const wrongPass = /mac|password|invalid/i.test(String(err?.message));
    throw new Error(wrongPass ? "La clave del certificado digital es incorrecta." : "El archivo no es un certificado digital válido (.pfx / .p12).");
  }
  const keyBag = [...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || [])][0];
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).map((b) => b.cert).filter(Boolean);
  if (!keyBag?.key || certs.length === 0) throw new Error("El certificado digital no contiene la clave privada y el certificado.");
  // El certificado que corresponde a la clave (no el de la autoridad intermedia)
  const modulus = keyBag.key.n?.toString(16);
  const cert = certs.find((c) => c.publicKey?.n?.toString(16) === modulus) || certs[0];
  return {
    keyPem: forge.pki.privateKeyToPem(keyBag.key),
    certPem: forge.pki.certificateToPem(cert),
    subject: cn(cert.subject.attributes), issuer: cn(cert.issuer.attributes),
    serial: cert.serialNumber, notBefore: cert.validity.notBefore, notAfter: cert.validity.notAfter,
  };
}

/** Certificado autofirmado de PRUEBA (.pfx base64) para el ambiente beta de SUNAT. Nunca sirve en producción. */
export function createTestPfx({ commonName = "VESTIFLOW PRUEBAS", password = "vestiflow", days = 365 } = {}) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01" + forge.util.bytesToHex(forge.random.getBytesSync(8));
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date(Date.now() + days * 864e5);
  const attrs = [{ name: "commonName", value: commonName }, { name: "countryName", value: "PE" }];
  cert.setSubject(attrs); cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: "3des" });
  return { pfxBase64: forge.util.encode64(forge.asn1.toDer(p12).getBytes()), password };
}

/** Firma el XML. Devuelve { xml, digestValue } (el digest es el "hash" que va en el QR y la representación impresa). */
export function signInvoiceXml(xml, { keyPem, certPem }, algo = process.env.SUNAT_SIGN_ALGO === "sha1" ? "sha1" : "sha256") {
  const a = ALGOS[algo];
  const sig = new SignedXml({
    privateKey: keyPem, publicCert: certPem,
    signatureAlgorithm: a.sig,
    canonicalizationAlgorithm: "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
    getKeyInfoContent: SignedXml.getKeyInfoContent,
  });
  sig.addReference({
    xpath: "/*", isEmptyUri: true, digestAlgorithm: a.digest,
    transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature"],
  });
  sig.computeSignature(xml, {
    prefix: "ds", attrs: { Id: SIGNATURE_ID },
    location: { reference: "//*[local-name(.)='ExtensionContent']", action: "append" },
  });
  const signed = sig.getSignedXml();
  const digestValue = (signed.match(/<ds:DigestValue>([^<]+)<\/ds:DigestValue>/) || [])[1] || "";
  return { xml: signed, digestValue };
}

/** Verificación local (pruebas y diagnóstico): ¿la firma del XML es válida con ese certificado? */
export function verifySignedXml(signedXml, certPem) {
  const m = signedXml.match(/<ds:Signature[\s\S]*<\/ds:Signature>/);
  if (!m) return false;
  try {
    const v = new SignedXml({ publicCert: certPem });
    v.loadSignature(m[0]);
    return v.checkSignature(signedXml) === true;
  } catch {
    return false;      // xml-crypto lanza cuando la firma no coincide
  }
}
