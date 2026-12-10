// Estado de la facturación electrónica para la sesión: configuración pública + comprobantes en vivo.
// Solo carga si el usuario puede vender o ver finanzas (la base lo exige igual).
//   status: "loading" | "ready" | "unavailable" (falta la migración 0042 en la base) | "error" (red u otro fallo)
// Los comprobantes solo se piden cuando la configuración cargó bien (no se llena la consola de 404).
import { useState, useEffect, useCallback, useRef } from "react";
import { getEinvoiceSettings, subscribeToElectronicDocuments } from "../services/einvoice";
import { logError } from "../utils/logger";

export default function useEinvoice(companyId, allowed) {
  const [state, setState] = useState({ status: "loading", settings: null });
  const [docs, setDocs] = useState([]);
  const unsubRef = useRef(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!companyId || !allowed) return undefined;
    let cancelled = false;
    getEinvoiceSettings(companyId)
      .then((settings) => {
        if (cancelled) return;
        setState({ status: "ready", settings });
        unsubRef.current = subscribeToElectronicDocuments(companyId, (rows) => { if (!cancelled) setDocs(rows); });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.notInstalled) setState({ status: "unavailable", settings: { configured: false, enabled: false, unavailable: true } });
        else { logError("[einvoice] no se pudo leer la configuración:", err); setState({ status: "error", settings: null }); }
      });
    return () => {
      cancelled = true;
      if (typeof unsubRef.current === "function") unsubRef.current();
      unsubRef.current = null;
    };
  }, [companyId, allowed, attempt]);

  /** Vuelve a leer la configuración (tras guardar) o reintenta tras un error. */
  const reload = useCallback(async () => {
    if (!companyId || !allowed) return;
    try { setState({ status: "ready", settings: await getEinvoiceSettings(companyId) }); }
    catch (err) {
      if (err?.notInstalled) setState({ status: "unavailable", settings: { configured: false, enabled: false, unavailable: true } });
      else { logError("[einvoice] no se pudo leer la configuración:", err); setAttempt(a => a + 1); }
    }
  }, [companyId, allowed]);

  return { status: state.status, settings: state.settings, docs, reload };
}
