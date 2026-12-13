// Helpers puros de la facturación electrónica en pantalla (separados de los componentes).
import { CheckCircle2, Clock, AlertCircle } from "lucide-react";
import { normalizeCustomer } from "../../utils/einvoiceRules";

export const EMPTY_CUSTOMER = { idType: "-", idNumber: "", name: "", address: "", email: "" };

/** Lo que espera la API. */
export const toApiCustomer = (docType, v) => ({
  docType: docType === "factura" ? "6" : v.idType, docNumber: v.idType === "-" && docType !== "factura" ? "-" : v.idNumber,
  name: v.name, address: v.address, email: v.email,
});

/** null si está bien; si no, el mensaje que se mostrará. */
export function customerError(docType, v, total) {
  const r = normalizeCustomer(toApiCustomer(docType, v), { docType, total });
  return r.ok ? null : r.error;
}

export function einvoiceState(doc) {
  if (!doc) return null;
  if (doc.status === "error") return { tone: "red", label: "Error", Icon: AlertCircle, hint: doc.errorMessage || "No se pudo emitir. Reintenta." };
  if (doc.status === "pending") return { tone: "amber", label: "Pendiente", Icon: Clock, hint: "Emisión sin confirmar: reintenta para completarla." };
  if (doc.sunatAccepted === true) return { tone: "emerald", label: doc.environment === "beta" ? "Aceptada (prueba)" : "Aceptada por SUNAT", Icon: CheckCircle2, hint: doc.sunatDescription || "" };
  if (doc.sunatAccepted === false) return { tone: "red", label: "Rechazada por SUNAT", Icon: AlertCircle, hint: doc.sunatDescription || "SUNAT rechazó el comprobante." };
  return { tone: "amber", label: "Enviada a SUNAT", Icon: Clock, hint: "Esperando la respuesta de SUNAT." };
}
