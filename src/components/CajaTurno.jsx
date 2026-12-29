import {usePlan} from "./planContext";
import {Upgrade} from "./PlanDetails";
import { useCallback, useEffect, useRef, useState } from "react";
import { newRequestId } from "../utils/requestId";
import { supabase } from "../lib/supabaseClient";

const money = (v) =>
  "S/ " +
  Number(v).toLocaleString("es-PE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const date = (v) =>
  new Date(v).toLocaleString("es-PE", { timeZone: "America/Lima" });
const button =
  "rounded-lg border border-slate-600 px-3 py-2 text-sm hover:bg-slate-700 disabled:opacity-50";
const field =
  "block w-full rounded-lg bg-slate-800 p-3 mt-1 border border-slate-600";
const titles = {
  abrir: "Abrir turno",
  ingreso: "Ingreso de caja chica",
  retiro: "Retiro de caja chica",
  cerrar: "Cierre ciego",
  resultado: "Resultado del arqueo",
  abiertos: "Cajas de empleados",
  historial: "Historial de turnos",
};

function Resumen({ t }) {
  const diff = Number(t.diferencia);
  const row = (label, value) => (
    <div key={label} className="flex justify-between gap-4 py-1">
      <dt>{label}</dt>
      <dd>{money(value)}</dd>
    </div>
  );
  return (
    <div className="space-y-3 text-sm">
      <p>
        {t.nombre} · {date(t.apertura)} – {date(t.cierre)}
      </p>
      <h3 className="font-bold">Efectivo Físico</h3>
      <dl>
        {row("Fondo inicial", t.inicial)}
        {row("Ventas netas en efectivo", t.efectivo)}
        {t.anticipos == null ? <>
          {row("Ingresos y adelantos", t.ingresos)}
          {row("Retiros y reembolsos de reservas", -t.retiros)}
        </> : <>
          {row("Otros ingresos", t.ingresos - t.anticipos)}
          {row("Adelantos de reservas", t.anticipos)}
          {row("Otros retiros", -(t.retiros - t.reembolsos))}
          {row("Reembolsos de reservas", -t.reembolsos)}
        </>}
        {row("Efectivo esperado", t.esperado)}
        {row("Efectivo declarado", t.declarado)}
      </dl>
      <span
        className={
          "inline-block rounded-full px-3 py-1 font-semibold " +
          (diff === 0
            ? "bg-emerald-900 text-emerald-200"
            : diff > 0
              ? "bg-blue-900 text-blue-200"
              : "bg-red-900 text-red-200")
        }
      >
        {diff === 0
          ? "Cuadrado"
          : (diff > 0 ? "Sobrante +" : "Faltante -") + money(Math.abs(diff))}
      </span>
      <h3 className="border-t border-slate-700 pt-3 font-bold">
        Cobros Digitales
      </h3>
      <dl>
        {t.yape == null ? row("Yape/Plin", t.digital) : <>{row("Yape", t.yape)}{row("Plin", t.plin)}</>}
        {row("Transferencia", t.transferencia)}
        {row("Tarjeta", t.tarjeta)}
      </dl>
    </div>
  );
}

export default function CajaTurno({ companyId, isOwner, turno, setTurno, reservas = false }) {
  const plan=usePlan();
  const [mode, setMode] = useState(""),
    [amount, setAmount] = useState(""),
    [reason, setReason] = useState("");
  const [error, setError] = useState(""),
    [pending, setPending] = useState(false),
    [result, setResult] = useState(null);
  const [expanded,setExpanded]=useState(false);
  const [history, setHistory] = useState([]),
    [page, setPage] = useState(0);
  const revision = useRef(0),
    dialog = useRef(null),
    lock = useRef(false),
    request = useRef(null),
    selectedTurn = useRef(null);
  const rpc = useCallback(
    async (action, params = {}) => {
      const { data, error: err } = await supabase.rpc("caja_operar", {
        p_empresa: companyId,
        p_accion: action,
        ...params,
      });
      if (err) throw new Error(err.message);
      return data;
    },
    [companyId],
  );
  const refresh = useCallback(async () => {
    const seq = ++revision.current;
    try {
      const d = await rpc("estado");
      if (seq === revision.current) {
        setError("");
        setTurno(d.id);
      }
    } catch (e) {
      if (seq === revision.current) {
        setError(e.message);
        setTurno(undefined);
      }
    }
  }, [rpc, setTurno]);
  useEffect(() => {
    const requestRevision = revision;
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      requestRevision.current++;
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);
  useEffect(() => {
    if (mode && !dialog.current.open) dialog.current.showModal();
    if (!mode && dialog.current.open) dialog.current.close();
  }, [mode]);
  function start(action, target = null) {
    setEmployee(target);
    selectedTurn.current = target?.id ?? turno;
    request.current = newRequestId();
    setError("");
    setAmount("");
    setReason("");
    setMode(action);
  }
  const [employee, setEmployee] = useState(null);
  async function list(n, action = "historial") {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    setMode(action);
    setPage(n);
    setHistory([]);
    try {
      setHistory(await rpc(action, { p_pagina: n }));
      setPage(n);
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const data = await rpc(mode, {
        p_turno: selectedTurn.current ?? null,
        p_monto: Number(amount),
        p_motivo: reason,
        p_solicitud: request.current,
      });
      if (mode === "cerrar") {
        setResult(data);
        await refresh();
        setMode("resultado");
      } else {
        revision.current++;
        setTurno(data.id);
        setMode("");
      }
    } catch (e) {
      await refresh();
      setError(e.message);
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  return (
    <section className="vf-register rounded-xl border border-slate-700 bg-slate-800/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong className={turno ? "text-emerald-300" : "text-amber-300"}>
          {turno === undefined
            ? "Consultando caja…"
            : turno
              ? "Caja abierta"
              : "Caja cerrada"}
        </strong>
        {turno && !reservas && <button type="button" className="vf-toggle ml-auto"
          aria-expanded={expanded} onClick={()=>setExpanded(x=>!x)}>
          {expanded ? "Ocultar opciones" : "Opciones de caja"}
          <span aria-hidden="true">{expanded ? "−" : "+"}</span>
        </button>}
        <div className={turno && !reservas && !expanded ? "vf-register-actions" : "contents"}>
        {turno && reservas ? null : turno ? (
          <>
            {["ingreso", "retiro", "cerrar"].map((a) => (
              <button key={a} className={button} onClick={() => start(a)}>
                {a === "cerrar" ? "Cerrar turno" : titles[a]}
              </button>
            ))}
          </>
        ) : (
          <button
            className={button}
            disabled={turno === undefined}
            onClick={() => start("abrir")}
          >
            Abrir turno
          </button>
        )}
        {isOwner && !plan.advanced && <Upgrade>Las cajas de empleados y el historial de turnos requieren Pro o Max.</Upgrade>}
        {isOwner && plan.advanced && !reservas && (
          <button className={button} onClick={() => list(0, "abiertos")}>
            Cajas de empleados
          </button>
        )}
        {isOwner && plan.advanced && !reservas && (
          <button className={button} onClick={() => list(0)}>
            Historial de turnos
          </button>
        )}
      </div>
      </div>
      {turno === null && (
        <p role="status" className="text-sm text-amber-200">
          {reservas ? (plan.advanced ? "Puedes reservar sin adelanto. Abre un turno para recibir o devolver efectivo." : "Abre un turno para cobrar o devolver efectivo.") : "Abre un turno para confirmar la venta."}
        </p>
      )}
      {error && !mode && (
        <p role="alert">
          {error}{" "}
          <button onClick={refresh} className={button}>
            Actualizar
          </button>
        </p>
      )}
      <dialog
        ref={dialog}
        aria-labelledby="caja-title"
        onCancel={(e) => {
          e.preventDefault();
          if (!pending) setMode("");
        }}
        className="m-auto w-[min(94vw,32rem)] max-h-[86vh] overflow-auto rounded-xl bg-slate-900 text-slate-100 p-5 backdrop:bg-black/70"
      >
        <header className="flex items-center justify-between mb-4">
          <h2 id="caja-title" className="font-bold text-lg">
            {titles[mode]}
          </h2>
          <button
            className={button}
            disabled={pending}
            onClick={() => setMode("")}
          >
            Cerrar
          </button>
        </header>
        {error && (
          <p role="alert" className="text-red-300 mb-2">
            {error}
          </p>
        )}
        {mode === "abiertos" && (
          <div className="space-y-2">
            {pending
              ? "Consultando…"
              : history.length === 0
                ? "Sin cajas de empleados abiertas."
                : history.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2"
                    >
                      <span>
                        {t.nombre} · {date(t.apertura)}
                      </span>
                      <button
                        className={button}
                        onClick={() => start("cerrar", t)}
                      >
                        Cerrar caja
                      </button>
                    </div>
                  ))}
          </div>
        )}
        {mode === "abiertos" && (page > 0 || history.length === 20) && (
          <div className="flex gap-2">
            <button
              className={button}
              disabled={pending || !page}
              onClick={() => list(page - 1, "abiertos")}
            >
              Anterior
            </button>
            <button
              className={button}
              disabled={pending || history.length < 20}
              onClick={() => list(page + 1, "abiertos")}
            >
              Siguiente
            </button>
          </div>
        )}
        {mode === "cerrar" && employee && (
          <p className="mb-3">
            Caja de {employee.nombre} · Apertura {date(employee.apertura)}
          </p>
        )}
        {mode === "resultado" && result && <Resumen t={result} />}
        {mode === "historial" && (
          <div className="space-y-3">
            {pending
              ? "Consultando…"
              : !history.length
                ? "Sin turnos cerrados en esta página."
                : history.map((t) => (
                    <details className="rounded-lg bg-slate-800 p-3" key={t.id}>
                      <summary>
                        {t.nombre} · {date(t.cierre)}
                      </summary>
                      <Resumen t={t} />
                    </details>
                  ))}
            <div className="flex gap-2">
              <button
                disabled={pending || page === 0}
                className={button}
                onClick={() => list(page - 1)}
              >
                Anterior
              </button>
              <button
                disabled={pending || history.length < 20}
                className={button}
                onClick={() => list(page + 1)}
              >
                Siguiente
              </button>
            </div>
          </div>
        )}
        {["abrir", "cerrar", "ingreso", "retiro"].includes(mode) && (
          <form onSubmit={submit} className="space-y-4">
            <label className="block">
              {mode === "abrir"
                ? "Fondo inicial"
                : mode === "cerrar"
                  ? "Efectivo físico contado"
                  : "Monto"}{" "}
              (S/)
              <input
                required
                autoFocus
                className={field}
                type="number"
                inputMode="decimal"
                step="0.01"
                min={["ingreso", "retiro"].includes(mode) ? "0.01" : "0"}
                max="999999999999.99"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            {["ingreso", "retiro"].includes(mode) && (
              <label className="block">
                Motivo
                <input
                  className={field}
                  required
                  maxLength={180}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Ej. movilidad o cambio para caja"
                />
              </label>
            )}
            <button
              disabled={pending}
              className="rounded-lg bg-amber-500 text-slate-950 font-bold px-4 py-3"
            >
              {pending
                ? "Guardando…"
                : mode === "cerrar"
                  ? "Confirmar cierre"
                  : mode === "abrir"
                    ? "Confirmar apertura"
                    : "Registrar movimiento"}
            </button>
          </form>
        )}
      </dialog>
    </section>
  );
}
