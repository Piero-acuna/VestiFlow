import { money, methods, sum, ops } from "./core";
export function Checkout({
  ctx,
  options: o,
  setOptions,
  price,
  payment,
  setPayment,
  products,
  go,
}) {
  const set = (key, value) => setOptions((prev) => ({ ...prev, [key]: value }));
  const clients = ctx.list("customer"),
    client = clients.find((x) => x.id === o.customer);
  const holds = ctx
    .list("hold")
    .filter((x) => x.state === "active" && x.data.customer === o.customer);
  const hold = holds.find((x) => x.id === o.id);
  const beforeVoucher =
    (price.quote?.total || 0) -
    Number(hold?.data.paid || 0) -
    (o.redeem ? 10 : 0);
  const due = Number(
    Math.max(0, beforeVoucher - (o.voucherBalance || 0)).toFixed(2),
  );
  async function checkVoucher() {
    try {
      const { balance } = await ops(ctx.company, "voucher", { id: o.voucher });
      setOptions((prev) =>
        prev.voucher === o.voucher
          ? { ...prev, voucherBalance: balance, voucherError: "" }
          : prev,
      );
    } catch {
      setOptions((prev) => ({
        ...prev,
        voucherBalance: null,
        voucherError: "Vale no disponible",
      }));
    }
  }
  return (
    <section className="vfops space-y-3 mb-4">
      {!ctx.shift && (
        <button type="button" className="gold" onClick={() => go("cash")}>
          Abrir caja antes de vender
        </button>
      )}
      <label>
        Cliente registrado
        <select
          value={o.customer || ""}
          onChange={(e) =>
            setOptions({
              ...o,
              customer: e.target.value,
              id: "",
              redeem: false,
            })
          }
        >
          <option value="">Venta sin ficha</option>
          {clients.map((x) => (
            <option key={x.id} value={x.id}>
              {x.data.name} · {x.data.doc}
            </option>
          ))}
        </select>
      </label>
      {client && (
        <p>
          {client.data.points} puntos{" "}
          {client.data.points >= 100 && (
            <label>
              <input
                type="checkbox"
                checked={!!o.redeem}
                onChange={(e) => set("redeem", e.target.checked)}
              />{" "}
              Usar 100 puntos por S/ 10
            </label>
          )}
        </p>
      )}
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
                {products.find((p) => p.id === x.data.product)?.name} ×{" "}
                {x.data.qty} · {money(x.data.paid)}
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
        {(ctx.owner || ctx.manualMax > 0) && (
          <label>
            Descuento manual %
            <input
              type="number"
              min="0"
              max={ctx.owner ? 90 : ctx.manualMax}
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
        Vale de cambio
        <input
          placeholder="Código del vale, si corresponde"
          value={o.voucher || ""}
          onChange={(e) =>
            setOptions({
              ...o,
              voucher: e.target.value.trim(),
              voucherBalance: null,
              voucherError: "",
            })
          }
        />
      </label>
      {o.voucher && (
        <>
          <button type="button" onClick={checkVoucher}>
            Consultar y aplicar vale
          </button>
          {o.voucherBalance > 0 && (
            <p>
              Saldo del vale {money(o.voucherBalance)} · Quedará{" "}
              {money(Math.max(0, o.voucherBalance - beforeVoucher))}
            </p>
          )}
          {o.voucherError && <p role="alert">{o.voucherError}</p>}
        </>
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
          {o.voucher && !o.voucherBalance
            ? "Verifica el vale antes de cobrar."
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
