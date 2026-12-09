// Estado de la facturación electrónica para la sesión: configuración pública + comprobantes en vivo.
// Solo carga si el usuario puede vender o ver finanzas (la base lo exige igual).
import { useState, useEffect, useCallback } from "react";
import { getEinvoiceSettings, subscribeToElectronicDocuments } from "../services/einvoice";
import { logError } from "../utils/logger";

export default function useEinvoice(companyId, allowed) {
  const [settings, setSettings] = useState(null);
  const [docs, setDocs] = useState([]);

  const reload = useCallback(async () => {
    if (!companyId || !allowed) return;
    try { setSettings(await getEinvoiceSettings(companyId)); }
    catch (err) { logError("[einvoice] no se pudo leer la configuración:", err); }
  }, [companyId, allowed]);

  useEffect(() => {
    if (!companyId || !allowed) return undefined;
    let cancelled = false;
    getEinvoiceSettings(companyId)
      .then((s) => { if (!cancelled) setSettings(s); })
      .catch((err) => logError("[einvoice] no se pudo leer la configuración:", err));
    const unsub = subscribeToElectronicDocuments(companyId, (rows) => { if (!cancelled) setDocs(rows); });
    return () => { cancelled = true; if (typeof unsub === "function") unsub(); };
  }, [companyId, allowed]);

  return { settings, docs, reload };
}
