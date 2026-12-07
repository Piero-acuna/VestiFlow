// ─────────────────────────────────────────────────────────────────────────────
// src/utils/requestId.js — claves de idempotencia (hallazgo A-13, ver 0039)
//
// Cada operación que mueve dinero (venta, compra, lote, devolución) envía un
// request_id. Si el envío se repite (reintento tras un corte de red, doble
// clic), el servidor devuelve el resultado de la primera vez en vez de
// registrarla de nuevo. Regla de uso:
//   · se pide la clave al ENVIAR (get) y se reutiliza si hay que reintentar;
//   · se renueva (reset) SOLO cuando la operación terminó bien, o cuando el
//     servidor dijo que esa clave ya se usó con otros datos.
// Una operación que falla NO guarda la clave en el servidor, así que
// reintentarla con la misma clave es seguro.
// ─────────────────────────────────────────────────────────────────────────────
import { useRef } from "react";

export function newRequestId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Mensaje que devuelve el servidor cuando la clave ya se usó con otros datos. */
export const isRequestIdConflict = (err) => /ya se registr[oó] con otros datos/i.test(err?.message || "");

/** Clave estable entre reintentos de UNA misma operación. */
export function useRequestKey() {
  const ref = useRef(null);
  return {
    get: () => (ref.current ??= newRequestId()),
    reset: () => { ref.current = null; },
  };
}
