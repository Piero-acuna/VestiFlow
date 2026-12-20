import { useState } from "react";
import { Field, Form, Stats, Table } from "./Widgets";
import { money, methods, day, sum, group } from "./core";
const productOptions = (items) =>
  items.map((p) => [p.id, p.name + " · " + (p.sku || "")]);
export function Cash({ ctx, go }) {
  const { shift } = ctx;
  const flows = ctx.list("flow").filter((r) => r.data.shift === shift?.id);
  const [counted, set] = useState("");
  const [coins, change] = useState({});
  const open = Number(shift?.data.opening || 0);
  const total = (m) =>
    sum(
      flows.filter((x) => x.data.method === m),
      (x) => x.data.amount,
    );
  const expected = open + total("Efectivo");
  return (
    <>
      {!shift ? (
        <div className="box">
          <Form ctx={ctx} action="open" title="Nuevo turno" button="Abrir caja">
            <Field
              name="amount"
              label="Efectivo inicial (S/)"
              type="number"
              value="0"
            />
            <Field name="note" label="Turno o referencia" optional />
          </Form>
        </div>
      ) : (
        <>
          <div className="row">
            <span className="badge">
              {shift.data.seller} · Desde{" "}
              {new Date(shift.created).toLocaleString("es-PE")}
            </span>
            <button onClick={() => go("movements")}>Ir a ventas</button>
          </div>
          <Stats
            items={[
              ["Fondo", money(open)],
              ["Efectivo esperado", money(expected)],
              ...methods.slice(1).map((m) => [m, money(total(m))]),
            ]}
          />
          <div className="box">
            <Form
              ctx={ctx}
              action="flow"
              title="Movimiento de caja"
              button="Registrar"
            >
              <Field
                name="type"
                label="Operación"
                options={["Gasto", "Ingreso", "Retiro"]}
              />
              <Field
                name="amount"
                label="Importe (S/)"
                type="number"
                min=".01"
              />
              <Field
                name="method"
                label="Medio"
                options={methods}
                value="Efectivo"
              />
              <Field name="note" label="Motivo" minLength="2" />
            </Form>
          </div>
          <div className="box">
            <Table
              title="Libro de turno"
              rows={flows.map(({ created, data: d }) => ({
                Hora: new Date(created).toLocaleTimeString("es-PE"),
                Tipo: d.type,
                Medio: d.method,
                Importe: d.amount,
                Detalle: d.note,
              }))}
            />
          </div>
          <div className="box">
            <h3>Arqueo de efectivo</h3>
            <details>
              <summary>Contar por billetes y monedas</summary>
              <div className="fields">
                {[200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1].map((v) => (
                  <label key={v}>
                    {money(v)}
                    <input
                      type="number"
                      step="1"
                      min="0"
                      value={coins[v] || ""}
                      onChange={(e) => {
                        const next = {
                          ...coins,
                          [v]: Math.max(0, Math.floor(Number(e.target.value))),
                        };
                        change(next);
                        set(
                          sum(
                            Object.entries(next),
                            ([k, n]) => Number(k) * n,
                          ).toFixed(2),
                        );
                      }}
                    />
                  </label>
                ))}
              </div>
            </details>
            <label>
              Efectivo contado (S/)
              <input
                type="number"
                min="0"
                step=".01"
                value={counted}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            {counted !== "" && (
              <p className="mt-2">
                Diferencia {money(Number(counted) - expected)}
              </p>
            )}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const note = new FormData(e.currentTarget).get("note");
                if (
                  confirm("¿Cerrar el turno con " + money(counted) + "?") &&
                  (await ctx.send("close", { amount: counted, note }))
                ) {
                  set("");
                  change({});
                }
              }}
            >
              <Field
                name="note"
                label="Justificación de la diferencia"
                optional={Math.round((counted - expected) * 100) === 0}
              />
              <button disabled={ctx.busy || !counted} className="gold mt-3">
                Cerrar turno
              </button>
            </form>
          </div>
        </>
      )}
      <div className="box">
        <div className="row">
          <h3>Cierres anteriores</h3>
          <button onClick={() => window.print()}>Imprimir / PDF</button>
        </div>
        {ctx
          .list("shift")
          .filter((r) => r.state === "closed")
          .map(({ id, data: d }) => (
            <details key={id}>
              <summary>
                {day(d.closed)} · {d.seller} · Diferencia {money(d.difference)}
              </summary>
              <p>
                Inicial {money(d.opening)} · Esperado {money(d.expected)} ·
                Contado {money(d.counted)} · {d.reason}
              </p>
              <p>
                {Object.entries(d.methods)
                  .map(([k, v]) => k + " " + money(v))
                  .join(" · ")}
              </p>
            </details>
          ))}
      </div>
    </>
  );
}
const modes = [
  ["percent", "Porcentaje"],
  ["fixed", "Importe fijo"],
  ["2x1", "2 × 1"],
  ["3x2", "3 × 2"],
  ["second", "Segunda unidad (%)"],
  ["wholesale", "Mayorista por unidad"],
  ["bundle", "Pack de cantidad exacta"],
  ["combo", "Combo de dos prendas"],
];
export function Promos({ ctx, products }) {
  const [mode, set] = useState("percent");
  const simple = ["2x1", "3x2"].includes(mode),
    combo = mode === "combo";
  return (
    <>
      <div className="box">
        <Form
          ctx={ctx}
          title="Crear promoción"
          action="promo"
          button="Activar promoción"
          extra={{
            mode,
            ...(simple ? { value: 1 } : {}),
            ...(combo ? { qty: 2 } : {}),
          }}
          after={() => set("percent")}
        >
          <Field label="Nombre" name="name" />
          <label>
            Regla
            <select value={mode} onChange={(e) => set(e.target.value)}>
              {modes.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          {!simple && (
            <Field
              label={
                ["percent", "second"].includes(mode)
                  ? "Descuento (%)"
                  : mode === "fixed"
                    ? "Descuento (S/)"
                    : "Precio final (S/)"
              }
              type="number"
              name="value"
              min=".01"
            />
          )}
          {!combo && (
            <Field
              label={mode === "bundle" ? "Cantidad exacta" : "Cantidad mínima"}
              name="qty"
              type="number"
              value="1"
              min="1"
              step="1"
            />
          )}
          <Field
            label="Compra mínima (S/)"
            name="minimum"
            type="number"
            value="0"
          />
          <Field name="start" type="date" label="Desde" value={day()} />
          <Field name="end" type="date" label="Hasta" />
          <Field
            name="startHour"
            label="Hora inicial (Perú)"
            type="time"
            optional
          />
          <Field
            name="endHour"
            type="time"
            label="Hora final (Perú)"
            optional
          />
          <Field
            name="margin"
            label="Margen mínimo (%)"
            type="number"
            max="99"
            optional
          />
          <Field
            name="idle"
            type="number"
            step="1"
            min="1"
            label="Días sin venta"
            optional
          />
          <Field
            name="birth"
            label="Cumpleaños"
            options={[["yes", "Solo el día del cumpleaños"]]}
            optional
          />
          <Field
            name="perCustomer"
            type="number"
            step="1"
            min="1"
            label="Usos por cliente"
            optional
          />
          <Field
            name="limit"
            type="number"
            step="1"
            label="Usos máximos"
            optional
            placeholder="Sin límite"
          />
          <Field
            name="code"
            label="Cupón opcional"
            optional
            placeholder="Ej. MODA20"
          />
          <Field
            name="product"
            label="Variante"
            options={productOptions(products)}
            optional={!combo}
          />
          {combo ? (
            <Field
              name="second"
              label="Segunda variante"
              options={productOptions(products)}
            />
          ) : (
            Object.entries({
              category: "Categoría",
              brand: "Marca",
              size: "Talla",
              color: "Color",
            }).map(([k, l]) => (
              <Field
                key={k}
                label={l}
                name={k}
                optional
                options={[
                  ...new Set(products.map((p) => p[k]).filter(Boolean)),
                ]}
              />
            ))
          )}
        </Form>
        <p className="hint mt-3">
          Se elige el mayor ahorro sin acumular descuentos. En 2×1, 3×2 y
          segunda unidad se toma el precio menor del grupo elegible por cada
          bloque completo. El combo exige una unidad de cada variante. Los
          filtros se combinan.
        </p>
      </div>
      <div className="box">
        <h3>Campañas</h3>
        {ctx.list("promo").map(({ data: d, id, state }) => (
          <div key={id} className="row item">
            <div>
              <b>{d.name}</b> · {modes.find((x) => x[0] === d.mode)?.[1]}{" "}
              {["2x1", "3x2"].includes(d.mode) ? "" : d.value}
              <small>
                {d.start} — {d.end} · {d.startHour} {d.endHour}{" "}
                {d.limit ? " · Máx. " + d.limit : ""} ·{" "}
                {state !== "active"
                  ? "Pausada"
                  : day() < d.start
                    ? "Programada"
                    : day() > d.end
                      ? "Finalizada"
                      : "Vigente"}{" "}
                · {d.code || "Automática"} · mín. {d.qty} uds. /{" "}
                {money(d.minimum)}
              </small>
            </div>
            <button
              disabled={ctx.busy}
              onClick={() => ctx.send("toggle", { id })}
            >
              {state === "active" ? "Pausar" : "Reactivar"}
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
export function Clients({ ctx }) {
  const [search, set] = useState(""),
    [edit, select] = useState(null);
  return (
    <>
      <div className="box">
        <Form
          key={edit?.id || "new"}
          ctx={ctx}
          action="customer"
          title={edit ? "Editar cliente" : "Registro de cliente"}
          extra={{ id: edit?.id || "" }}
          after={() => select(null)}
        >
          {Object.entries({
            name: "Nombre",
            doc: "DNI o RUC",
            phone: "Teléfono",
            email: "Correo",
            birth: "Cumpleaños",
            size: "Talla habitual",
            likes: "Preferencias",
            address: "Dirección",
          }).map(([k, l]) => (
            <Field
              key={k}
              name={k}
              label={l}
              type={k === "email" ? "email" : k === "birth" ? "date" : "text"}
              value={edit?.data[k] || ""}
              optional={k !== "name"}
            />
          ))}
        </Form>
        {edit && <button onClick={() => select(null)}>Cancelar edición</button>}
        <p className="hint mt-3">
          1 punto por cada S/ 10 completos por ticket. Canje de 100 puntos por
          S/ 10. Las devoluciones ajustan el saldo.
        </p>
      </div>
      <div className="box">
        <input
          type="search"
          placeholder="Nombre, documento o teléfono"
          value={search}
          onChange={(e) => set(e.target.value)}
        />
        {ctx
          .list("customer")
          .filter(({ data: d }) =>
            [d.name, d.doc, d.phone]
              .join(" ")
              .toLowerCase()
              .includes(search.toLowerCase()),
          )
          .map((r) => {
            const d = r.data,
              t = ctx.list("ticket").filter((x) => x.data.customer === r.id);
            return (
              <div className="item" key={r.id}>
                <div className="row">
                  <b>
                    {d.name} · {d.doc}
                  </b>
                  <span className="badge">{d.points} puntos</span>
                  <button onClick={() => select(r)}>Editar</button>
                </div>
                <small>
                  {d.phone} · {d.email} · {d.size} {d.likes}
                </small>
                <details>
                  <summary>Compras registradas ({t.length})</summary>
                  {t.map((x) => (
                    <p key={x.id}>
                      {day(x.created)} · {money(x.data.total)} · {x.data.method}
                    </p>
                  ))}
                </details>
              </div>
            );
          })}
      </div>
    </>
  );
}
export function Holds({ ctx, products, go }) {
  const clients = ctx.list("customer");
  return (
    <>
      <div className="box">
        <Form
          ctx={ctx}
          action="hold"
          title="Separar una variante"
          button="Reservar"
        >
          <Field
            name="customer"
            label="Cliente"
            options={clients.map((x) => [x.id, x.data.name + " " + x.data.doc])}
          />
          <Field
            name="product"
            label="Prenda"
            options={productOptions(products)}
          />
          <Field
            name="qty"
            type="number"
            min="1"
            step="1"
            label="Cantidad"
            value="1"
          />
          <Field name="due" type="date" label="Vencimiento" min={day()} />
        </Form>
      </div>
      <div className="box">
        <h3>Reservas abiertas</h3>
        <p className="hint">
          Para cobrar agrega la prenda al carrito y elige el cliente y su
          reserva. Las vencidas conservan el stock hasta liquidarlas o
          cancelarlas. Los adelantos y su reembolso se registran en efectivo.
        </p>
        {ctx
          .list("hold")
          .filter((x) => x.state === "active")
          .map(({ id, data: d }) => {
            const p = products.find((p) => p.id === d.product);
            return (
              <div key={id} className="item">
                <b>
                  {clients.find((x) => x.id === d.customer)?.data.name} ·{" "}
                  {p?.name} × {d.qty}
                </b>
                <p
                  className={d.due < day() ? "text-rose-300" : "text-slate-300"}
                >
                  {d.due} · Pagado {money(d.paid)} · Saldo antes de descuentos{" "}
                  {money(p?.price * d.qty - d.paid)}
                </p>
                <Form
                  ctx={ctx}
                  action="deposit"
                  extra={{ id }}
                  button="Registrar adelanto"
                >
                  <Field
                    name="amount"
                    label="Adelanto (S/)"
                    type="number"
                    min=".01"
                  />
                </Form>
                <div className="row">
                  <button onClick={() => go("movements")}>Ir a venta</button>
                  <button
                    disabled={ctx.busy}
                    onClick={() =>
                      confirm(
                        "¿Liberar stock y devolver en efectivo " +
                          money(d.paid) +
                          "?",
                      ) && ctx.send("cancel", { id })
                    }
                  >
                    Cancelar y reembolsar
                  </button>
                </div>
              </div>
            );
          })}
      </div>
      <div className="box">
        <h3>Vales de cambio</h3>
        <p>
          En Historial devuelve la prenda con el método Vale. Copia el código en
          la venta de reemplazo. Si la compra es menor, se conserva la
          diferencia.
        </p>
        {ctx.owner &&
          ctx
            .list("voucher")
            .filter((x) => x.state === "active")
            .map((x) => (
              <div className="row item" key={x.id}>
                <code>{x.id}</code>
                <b>{money(x.data.balance)}</b>
              </div>
            ))}
      </div>
    </>
  );
}
export function Matrix({ ctx, products, suppliers, perms }) {
  const groups = group(products, (p) => p.styleId || p.baseName || p.id);
  const [key, choose] = useState(""),
    [lines, set] = useState({});
  const rows = groups.get(key) || [],
    sizes = [...new Set(rows.map((x) => x.size || "Única"))];
  const items = rows
    .filter((p) => Number(lines[p.id]?.qty) > 0)
    .map((p) => ({ id: p.id, ...lines[p.id] }));
  return (
    <div className="box">
      <h3>Matriz de existencias · Piso de venta</h3>
      <select
        aria-label="Prenda"
        value={key}
        onChange={(e) => {
          choose(e.target.value);
          set({});
        }}
      >
        <option value="">Selecciona una prenda</option>
        {[...groups].map(([id, g]) => (
          <option value={id} key={id}>
            {g[0].baseName || g[0].name}
          </option>
        ))}
      </select>
      {!!rows.length && (
        <>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Color / Talla</th>
                  {sizes.map((s) => (
                    <th key={s}>{s}</th>
                  ))}
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {[...group(rows, (p) => p.color || "Sin color")].map(
                  ([color, g]) => (
                    <tr key={color}>
                      <td>{color}</td>
                      {sizes.map((s) => (
                        <td key={s}>
                          {g
                            .filter((p) => (p.size || "Única") === s)
                            .map((p) => (
                              <b
                                key={p.id}
                                className={
                                  p.stock <= 0
                                    ? "text-rose-400"
                                    : p.stock <= p.minStock
                                      ? "text-amber-400"
                                      : "text-emerald-400"
                                }
                              >
                                {p.stock}{" "}
                              </b>
                            ))}
                        </td>
                      ))}
                      <td>{sum(g, (p) => p.stock)}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
          {perms.registrarCompras && (
            <Form
              ctx={ctx}
              action="batch"
              extra={{ items }}
              after={() => set({})}
              title="Compra de variantes para tienda"
              button={
                "Registrar compra · " + money(sum(items, (i) => i.qty * i.cost))
              }
            >
              <Field
                name="supplier"
                label="Proveedor"
                options={suppliers.map((s) => [s.id, s.name])}
              />
              <Field
                name="method"
                label="Pago"
                options={["Efectivo", "Transferencia", "Yape"]}
              />
              <Field name="note" label="Nota" optional />
              <div className="col-span-full">
                {rows.map((p) => (
                  <div key={p.id} className="item">
                    <b>
                      {p.name} · {p.sku}
                    </b>
                    <div className="pair">
                      {["qty", "cost"].map((k) => (
                        <label key={k}>
                          {k === "qty" ? "Cantidad" : "Costo unitario"}
                          <input
                            type="number"
                            min="0"
                            step={k === "qty" ? 1 : ".01"}
                            value={lines[p.id]?.[k] || ""}
                            onChange={(e) =>
                              set({
                                ...lines,
                                [p.id]: { ...lines[p.id], [k]: e.target.value },
                              })
                            }
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </Form>
          )}
        </>
      )}
    </div>
  );
}
