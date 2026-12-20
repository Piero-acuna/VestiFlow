import { money, methods, sum } from "./core";
export function Checkout({
  ctx,
  options: o,
  setOptions,
  price,
  payment,
  setPayment,
  products,
}) {
  const set = (key, value) => setOptions((prev) => ({ ...prev, [key]: value }));
  const holds = ctx
    .list("hold")
    .filter((x) => x.state === "active");
  const hold = holds.find((x) => x.id === o.id);
  const net = Number(price.quote?.total || 0) - Number(hold?.data.paid || 0);
  const due = Number(Math.max(0, net).toFixed(2));
  return (
    <section className="vfops space-y-3 mb-4">
      {!!holds.length && (
        <label>
          Aplicar reserva del carrito
          <select
            value={o.id || ""}
            onChange={(e) => set("id", e.target.value)}
          >
            <option value="">Sin reserva</option>
            {holds.map((x) => (
              <option key={x.id} value={x.id}>
                {x.data.reference}{x.data.phone && " · " + x.data.phone} · {products.find((p) => p.id === x.data.product)?.name} ×{" "}
                {x.data.qty} · Adelanto {money(x.data.paid)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="pair">
        <label>
          Cupón
          <input
            value={o.coupon || ""}
            onChange={(e) => set("coupon", e.target.value)}
          />
        </label>
        {ctx.owner && (
          <label>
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
      </div>
      <button
        type="button"
        onClick={() => set("revision", (o.revision || 0) + 1)}
      >
        Actualizar promociones
      </button>
      {price.error && <p role="alert">{price.error}</p>}
      {price.quote?.discount > 0 && (
        <strong className="text-emerald-300">
          {price.quote.promo} · Ahorro {money(price.quote.discount)}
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
          {o.id && !hold ? "Reserva no disponible. Actualiza la selección antes de cobrar."
            : net < 0 ? "El adelanto supera el total en " + money(-net) + ". Revisa la promoción y la reserva antes de confirmar."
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
