import {usePlan} from "../components/planContext";
import { money, methods, sum } from "./core";
export function Checkout({
  ctx,
  options: o,
  setOptions,
  price,
  payment,
  setPayment,
}) {
  const plan=usePlan();
  const set = (key, value) => setOptions((prev) => ({ ...prev, [key]: value }));
  const holds = ctx
    .list("hold")
    .filter((x) => x.state === "active");
  const hold = holds.find((x) => x.id === o.id);
  const net = Number(price.quote?.total || 0) - Number(hold?.data.paid || 0);
  const due = Number(Math.max(0, net).toFixed(2));
  return (
    <section className="vfops space-y-3 mb-4">
      {hold && (
        <p className="text-sm text-emerald-300">
          Reserva de {hold.data.reference} · Adelanto {money(hold.data.paid)}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        {ctx.owner && (
          <label className="flex-1 basis-40">
            Descuento manual %
            <input
              type="number"
              min="0"
              max={90}
              value={o.manual || ""}
              onChange={(e) => set("manual", e.target.value)}
            />
          </label>
        )}
        {plan.advanced&&<button
          type="button"
          onClick={() => set("revision", (o.revision || 0) + 1)}
        >
          Actualizar promociones
        </button>}
      </div>
      {price.error && <p role="alert">{price.error}</p>}
      {price.quote?.hint && <p role="status" className="text-amber-300">{price.quote.hint}</p>}
      {price.quote?.discount > 0 && (
        <strong role="status" className="block rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-300">
          {price.quote.promo} · Ahorro {money(price.quote.discount)}
          <span className="block text-sm font-normal">Antes {money(price.quote.gross)} · Ahora {money(price.quote.total)}</span>
        </strong>
      )}
      <label>
        Pago
        <select value={payment} onChange={(e) => setPayment(e.target.value)}>
          {[...methods, "Mixto"].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      {payment === "Mixto" && (
        <div className="pair">
          {methods.map((m) => (
            <label key={m}>
              {m}
              <input
                type="number"
                min="0"
                step=".01"
                value={o.split?.[m] || ""}
                onChange={(e) =>
                  set("split", { ...o.split, [m]: e.target.value })
                }
              />
            </label>
          ))}
        </div>
      )}
      {price.quote && (
        <p className="text-amber-300">
          {o.id && !hold ? "Reserva no disponible. Vuelve a Reservas para comprobar su estado."
            : net < 0 ? "El adelanto supera el total en " + money(-net) + ". Revisa el descuento o devuelve el exceso desde Reservas."
            : payment === "Mixto"
              ? "Por distribuir " +
                money(due - sum(Object.values(o.split || {}), (x) => x))
              : "Por cobrar " + money(due)}
        </p>
      )}
      {payment === "Efectivo" && due > 0 && (
        <label>
          Efectivo recibido para calcular vuelto
          <input
            type="number"
            min="0"
            step=".01"
            value={o.received || ""}
            onChange={(e) => set("received", e.target.value)}
          />
          {o.received && (
            <span>
              {o.received >= due
                ? "Vuelto " + money(o.received - due)
                : "Falta " + money(due - o.received)}
            </span>
          )}
        </label>
      )}
    </section>
  );
}
