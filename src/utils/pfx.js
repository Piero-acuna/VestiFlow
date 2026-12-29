import forge from "node-forge";

/**
 * Abre un PKCS#12 (.pfx/.p12) en base64. Lanza Error con mensaje legible si la clave es incorrecta,
 * no trae clave privada/certificado, o el certificado venció.
 * @returns {{ key: object, mine: object, notAfter: Date, subject: string }}
 */
export function openPfx(pfxBase64, passphrase) {
  let p12;
  try {
    const der = forge.util.decode64(String(pfxBase64 || "").replace(/\s+/g, ""));
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), false, String(passphrase ?? ""));
  } catch (e) {
    const msg = String(e?.message || "");
    if (/mac|password|invalid/i.test(msg)) throw new Error("La contraseña del certificado es incorrecta.");
    throw new Error("El archivo del certificado no es un .pfx/.p12 válido.");
  }
  const oid = forge.pki.oids;
  const bags = (t) => p12.getBags({ bagType: t })[t] || [];
  const key = [...bags(oid.pkcs8ShroudedKeyBag), ...bags(oid.keyBag)].map((b) => b.key).find(Boolean);
  if (!key) throw new Error("El certificado no contiene clave privada.");
  const certs = bags(oid.certBag).map((b) => b.cert).filter(Boolean);
  const mine = certs.find((c) => c.publicKey?.n && key.n && c.publicKey.n.compareTo(key.n) === 0);
  if (!mine) throw new Error("No hay un certificado RSA que corresponda a la clave privada.");
  const now = new Date();
  if (mine.validity.notAfter < now) throw new Error(`El certificado venció el ${mine.validity.notAfter.toISOString().slice(0, 10)}.`);
  if (mine.validity.notBefore > now) throw new Error("El certificado todavía no es válido.");
  const cn = mine.subject.getField("CN")?.value || "";
  return {key,mine,notAfter:mine.validity.notAfter,subject:cn};
}

export function checkFile(certificate,password){
  const {notAfter}=openPfx(certificate,password);
  return "Archivo y contraseña verificados en este dispositivo. El certificado vence el "+notAfter.toISOString().slice(0,10)+". No se guardó ni se comprobó el acceso SOL.";
}
