import { useState } from "react";
import { exportToExcel } from "../utils/exportExcel";

export function Field({
  label,
  name,
  options,
  type = "text",
  value = "",
  optional = false,
  ...props
}) {
  const attrs = { name, required: !optional, defaultValue: value, ...props };
  return (
    <label>
      {label}
      {options ? (
        <select {...attrs}>
          <option value="">
            {optional ? "Todos / sin filtro" : "Selecciona…"}
          </option>
          {options.map((o) =>
            Array.isArray(o) ? (
              <option key={o[0]} value={o[0]}>
                {o[1]}
              </option>
            ) : (
              <option key={o}>{o}</option>
            ),
          )}
        </select>
      ) : (
        <input
          type={type}
          {...(type === "number" ? { min: 0, step: "0.01" } : {})}
          {...attrs}
        />
      )}
    </label>
  );
}
export function Form({
  ctx,
  action,
  title,
  children,
  button,
  extra = {},
  after,
}) {
  async function submit(e) {
    e.preventDefault();
    const f = e.currentTarget;
    const ok = await ctx.send(action, {
      ...Object.fromEntries(new FormData(f)),
      ...extra,
    });
    if (ok) {
      f.reset();
      after?.();
    }
  }
  return (
    <form onSubmit={submit}>
      {title && <h3>{title}</h3>}
      <div className="fields">{children}</div>
      <button className="gold" disabled={ctx.busy}>
        {button || "Guardar"}
      </button>
    </form>
  );
}
export function Stats({ items }) {
  return (
    <div className="stats">
      {items.map(([label, value]) => (
        <div key={label}>
          <small>{label}</small>
          <b>{value}</b>
        </div>
      ))}
    </div>
  );
}
export function Table({ rows, title }) {
  const [error, set] = useState("");
  if (!rows?.length)
    return <p className="hint">Sin registros para esta selección.</p>;
  const fields = Object.keys(rows[0]);
  return (
    <>
      <div className="row">
        <strong>
          {title} · {rows.length}
        </strong>
        <button
          onClick={() =>
            exportToExcel(rows, "VestiFlow_" + title, "Datos").catch(() =>
              set("Error al generar Excel"),
            )
          }
        >
          Excel
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {fields.map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {fields.map((k) => (
                  <td key={k}>{r[k] ?? "—"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
