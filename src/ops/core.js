import {timedRequest} from "./recovery";
import {reportClientError} from "../utils/telemetry";
import { supabase } from "../lib/supabaseClient";
import { useCallback, useEffect, useState, useRef } from "react";
import { newRequestId } from "../utils/requestId";

export const money = (n) => "S/ " + Number(n || 0).toFixed(2);
export const day = (date = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Lima" }).format(
    new Date(date),
  );
export const methods = ["Efectivo", "Yape", "Plin", "Tarjeta", "Transferencia"];
export const sum = (rows, fn) =>
  rows.reduce((a, x) => a + Number(fn(x) || 0), 0);
export const group = (rows, key) =>
  rows.reduce((m, x) => {
    const k = key(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
    return m;
  }, new Map());
export async function ops(company, action, data = {}, request = null) {
  const start=Date.now();
  const rpc = supabase.rpc("vf_ops", {
    p_company: company,
    p_action: action,
    p_data: data,
    p_request: request,
  });
  const {error,data:result}=await (["sale","read","quote"].includes(action) ? timedRequest(rpc,action==="quote"?12000:20000) : Promise.resolve(rpc)).catch(error=>{
    if (["sale","read","quote"].includes(action)) reportClientError(new Error("Sin respuesta de "+action),{context:"POS"});
    throw error;
  });
  const elapsed=Date.now()-start;
  if (elapsed>=3000 && ["sale","quote","read"].includes(action))
    reportClientError(new Error("Operación lenta "+action+(elapsed>=10000?" (10 s o más)":" (3–10 s)")), {context:"POS",level:"warn"});
  if (error) {
    const failure=new Error(
      ["reserve","deposit","cancel","refund_excess"].includes(action) && error.message === "Acción no autorizada"
        ? "Revisa el permiso Registrar ventas en Panel → Equipo. Si eres dueño, revisa la conexión y la versión de vf_ops."
        : action === "reserve" && error.message?.includes("Operación no disponible")
        ? "El servidor de reservas está desactualizado. Revisa la versión de vf_ops."
        : error.code === "PGRST202"
        ? "No se encuentra la función vf_ops. Verifica el proyecto y la versión del servidor."
        : error.message,
    );
    failure.code=error.code;
    if (action==="sale" && !error.code) reportClientError(new Error("Venta sin respuesta confirmada"),{context:"POS"});
    throw failure;
  }
  return result;
}
export function useOperations(company) {
  const [state, set] = useState({}),
    [busy, lock] = useState(false),
    [notice, msg] = useState("");
  const request = useRef(null),
    sequence = useRef(0);
  const reload = useCallback(async () => {
    if (!company) return;
    const seq = ++sequence.current;
    try {
      const result = await ops(company, "read");
      if (sequence.current === seq) set({ ...result, company, revision: seq });
    } catch (e) {
      if (sequence.current === seq) set({ company, error: e.message });
    }
  }, [company]);
  useEffect(() => {
    const t = setTimeout(reload, 0);
    window.addEventListener("focus", reload);
    window.addEventListener("online", reload);
    return () => {
      clearTimeout(t);
      window.removeEventListener("focus", reload);
      window.removeEventListener("online", reload);
    };
  }, [reload]);
  async function send(action, data) {
    if (busy) return false;
    lock(true);
    msg("");
    const sig = JSON.stringify([company, action, data]);
    if (request.current?.sig !== sig)
      request.current = { sig, id: newRequestId() };
    try {
      await ops(company, action, data, request.current.id);
      request.current = null;
      msg(action === "reserve" ? "Reserva guardada" : "Operación guardada");
      await reload();
      return true;
    } catch (e) {
      if (["reserve","deposit","refund_excess"].includes(action)) await reload();
      msg(e.message);
      return false;
    } finally {
      lock(false);
    }
  }
  const view = state.company === company ? state : {};
  const list = (kind) => (view.records || []).filter((r) => r.kind === kind);
  return { ...view, list, send, busy, notice, reload, company };
}
