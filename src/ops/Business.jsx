import { useState, useEffect } from "react";
import { Cash, Clients, Holds, Matrix, Promos } from "./Retail";
import { day, money, group, sum, ops } from "./core";
import { Table, Field, Stats, Form } from "./Widgets";
import { metrics } from "./metrics";
import PdfButton from "../components/einvoice/PdfButton";
import { PLAN_AMOUNT_SOLES } from "../config/pricing";
const number = (n) => (n == null ? "Sin datos" : money(n));

function Accounts({ ctx }) {
  const rows = ctx.list("account");
  const balance = (k) =>
    sum(
      rows.filter((x) => x.data.direction === k),
      (x) => x.data.balance,
    );
  return (
    <div className="box">
      <h3>Control de cuentas</h3>
      <Stats
        items={[
          ["Por cobrar", money(balance("Cobrar"))],
          ["Por pagar", money(balance("Pagar"))],
        ]}
      />
      <p className="hint">
        Cuentas manuales. Los abonos se registran en caja sin repetir ingresos o
        gastos del resultado operativo.
      </p>
      {ctx.owner && (
        <Form ctx={ctx} action="account" button="Crear cuenta">
          <Field
            name="direction"
            label="Acción"
            options={["Cobrar", "Pagar"]}
          />
          <Field name="note" label="Cliente o proveedor y concepto" />
          <Field name="amount" label="Total" type="number" min=".01" />
          <Field name="due" type="date" label="Vence" />
        </Form>
      )}
      {rows.map((x) => (
        <details key={x.id}>
          <summary>
            {x.data.direction} · {x.data.note} · {money(x.data.balance)} ·{" "}
            {x.state === "paid"
              ? "Liquidada"
              : x.data.due < day()
                ? "Vencida"
                : x.data.due}
          </summary>
          {x.state === "active" && ctx.owner && (
            <Form
              ctx={ctx}
              action="settle"
              extra={{ id: x.id }}
              button="Registrar abono"
            >
              <Field
                name="method"
                label="Medio"
                options={[
                  "Efectivo",
                  "Yape",
                  "Plin",
                  "Tarjeta",
                  "Transferencia",
                ]}
              />
              <Field
                name="amount"
                label="Abono"
                type="number"
                max={x.data.balance}
                min=".01"
              />
            </Form>
          )}
        </details>
      ))}
    </div>
  );
}
function Reports({ ctx }) {
  const [from, start] = useState(day().slice(0, 8) + "01"),
    [to, end] = useState(day()),
    [key, choose] = useState("product");
  const [result, set] = useState({});
  useEffect(() => {
    let active = true;
    ops(ctx.company, "report", { from, to })
      .then((data) => {
        if (active) set({ ...data, from, to });
      })
      .catch((e) => {
        if (active) set({ error: e.message, from, to });
      });
    return () => {
      active = false;
    };
  }, [ctx.company, from, to, ctx.records]);
  const lines =
    result.lines?.filter(
      (t) => t.type === "venta" || t.type === "devolucion_cliente",
    ) || [];
  const expenses = -sum(
    ctx
      .list("flow")
      .filter(
        (x) =>
          x.data.type === "Gasto" &&
          day(x.created) >= from &&
          day(x.created) <= to,
      ),
    (x) => x.data.amount,
  );
  const m = metrics(lines, expenses);
  const amounts = (items) => {
    const v = metrics(items);
    return {
      Unidades: v.qty,
      "Ventas netas": v.net,
      Descuentos: v.discount,
      Costo: v.cost,
      "Utilidad bruta": v.gross,
      "Margen %": v.margin,
    };
  };
  const names = {
    product: "Prenda",
    sku: "SKU",
    category: "Categoría",
    size: "Talla",
    color: "Color",
    brand: "Marca",
    payment_method: "Método de pago",
    date: "Fecha",
  };
  const staff = ctx.sellers || [];
  return (
    <>
      <div className="box">
        <div className="fields">
          <label>
            Desde
            <input
              type="date"
              value={from}
              onChange={(e) => start(e.target.value)}
            />
          </label>
          <label>
            Hasta
            <input
              type="date"
              value={to}
              onChange={(e) => end(e.target.value)}
            />
          </label>
          <button onClick={() => window.print()}>Imprimir / PDF</button>
        </div>
        {result.from !== from || result.to !== to ? (
          "Consultando…"
        ) : result.error ? (
          <p role="alert">{result.error}</p>
        ) : (
          <>
            <Stats
              items={[
                ["Ventas netas", money(m.net)],
                ["Costo vendido", number(m.cost)],
                ["Utilidad bruta", number(m.gross)],
                ["Margen bruto", m.margin == null ? "—" : m.margin + " %"],
                ["Gastos de caja", money(expenses)],
                ["Comisiones", number(m.commission)],
                ["Resultado estimado", number(m.operating)],
                ["Descuento otorgado", money(m.discount)],
              ]}
            />
            <p className="hint">
              Ventas del POS menos devoluciones. El resultado descuenta costo al
              vender, gastos registrados en caja y comisiones calculadas. Las
              compras de stock no se descuentan por segunda vez. No incluye
              impuestos ni otros costos externos.
            </p>
            {m.missing > 0 && (
              <p className="text-amber-300">
                {m.missing} movimientos sin costo histórico. Se ocultan los
                resultados incompletos.
              </p>
            )}
            <div className="fields">
              <Field
                label="Agrupar por"
                name="group"
                options={Object.entries(names)}
                value={key}
                onChange={(e) => choose(e.target.value || "product")}
              />
            </div>
            <Table
              title="Rentabilidad"
              rows={[...group(lines, (t) => t[key] || "Sin dato")]
                .map(([label, g]) => ({ [names[key]]: label, ...amounts(g) }))
                .sort((a, b) => b["Ventas netas"] - a["Ventas netas"])}
            />
            <Table
              title="Comisiones"
              rows={staff.map((s) => {
                const v = metrics(lines.filter((t) => t.actor === s.id));
                const target = ctx
                  .list("goal")
                  .find((x) => x.data.seller === s.id)?.data;
                return {
                  Vendedor: s.name,
                  Ventas: v.net,
                  Meta: Number(target?.amount || 0),
                  "Avance %": target
                    ? Number(((100 * v.net) / target.amount).toFixed(2))
                    : null,
                  "Tasa vigente %": target?.rate || 0,
                  Comisión: v.commission,
                };
              })}
            />
            <p className="hint">
              La meta vigente se compara con el intervalo elegido. Las tasas se
              guardan en cada venta y se revierten al devolver. Los vendedores
              sin identificador histórico no se asignan por nombre.
            </p>
          </>
        )}
      </div>
      <Accounts ctx={ctx} />
      <br />
      {ctx.owner && (
        <div className="box">
          <Form ctx={ctx} title="Metas y comisiones futuras" action="goal">
            <Field
              name="seller"
              label="Vendedor"
              options={staff.map((s) => [s.id, s.name])}
            />
            <Field name="amount" label="Meta (S/)" type="number" min=".01" />
            <Field
              name="rate"
              label="Comisión sobre ventas (%)"
              type="number"
              max="100"
            />
            <Field
              name="manualMax"
              label="Descuento autorizado (%)"
              type="number"
              value="0"
              max="90"
            />
          </Form>
        </div>
      )}
    </>
  );
}
function Documents({ einvoice, perms, ctx }) {
  const [status, set] = useState(""),
    [search, find] = useState("");
  const all = einvoice.docs || [];
  const filtered = all.filter(
    (d) =>
      (!status || status === d.status) &&
      [d.customerName, d.customerDocNumber, d.serie + "-" + d.numero]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const labels = {
    issued: "Emitidos",
    pending: "Pendientes",
    error: "Con error",
  };
  return (
    <div className="box">
      <div className="row">
        <b>
          {einvoice.settings?.enabled
            ? "Emisión habilitada"
            : "Verifica la configuración en Panel → Facturación"}
        </b>
        <button onClick={() => einvoice.reload()}>Revisar configuración</button>
      </div>
      <Stats
        items={Object.entries(labels).map(([k, v]) => [
          v,
          all.filter((d) => d.status === k).length,
        ])}
      />
      <div className="fields">
        <label>
          Buscar
          <input
            placeholder="Serie, cliente o documento"
            value={search}
            onChange={(e) => find(e.target.value)}
          />
        </label>
        <Field
          name="status"
          label="Estado"
          options={Object.entries(labels)}
          optional
          onChange={(e) => set(e.target.value)}
        />
      </div>
      <Table
        title="Comprobantes"
        rows={filtered.map((d) => ({
          Fecha: day(d.createdAt),
          Tipo: d.docType,
          Número: d.serie + "-" + d.numero,
          Ambiente: d.environment,
          Cliente: d.customerName,
          Estado: labels[d.status],
          ...(perms.verMetricas ? { Total: d.total } : {}),
          Respuesta: d.sunatDescription || d.errorMessage,
        }))}
      />
      <p className="hint">
        Últimos 1 000 documentos. Para reintentar una emisión con error, revisa
        la venta en Historial y verifica el estado antes de reenviar.
      </p>
      {ctx.owner && (
        <details>
          <summary>Seguimiento de notas y bajas externas</summary>
          <p className="hint">
            Registro interno para seguimiento. No genera ni envía documentos a
            SUNAT. Adjunta la referencia emitida externamente al cerrar el caso.
          </p>
          <Form ctx={ctx} action="adjustment" button="Registrar solicitud">
            <Field
              name="id"
              label="Documento"
              options={all
                .filter((d) => d.status === "issued")
                .map((d) => [
                  d.id,
                  d.serie + "-" + d.numero + " · " + d.environment,
                ])}
            />
            <Field
              name="type"
              label="Trámite"
              options={["Nota de crédito", "Nota de débito", "Baja"]}
            />
            <Field name="amount" type="number" label="Importe (S/)" value="0" />
            <Field name="note" label="Motivo" minLength="3" />
          </Form>
          {ctx.list("adjustment").map((x) => (
            <div key={x.id} className="item">
              {x.data.type} · {all.find((d) => d.id === x.data.id)?.numero} ·{" "}
              {x.data.note} · {money(x.data.amount)}
              {x.state === "active" ? (
                <Form
                  ctx={ctx}
                  action="resolved"
                  extra={{ id: x.id }}
                  button="Cerrar caso"
                >
                  <Field name="note" label="Referencia externa" minLength="3" />
                </Form>
              ) : (
                <small>{x.data.evidence}</small>
              )}
            </div>
          ))}
        </details>
      )}
      {filtered.map((d) => (
        <div key={d.id} className="row item">
          <div>
            <b>
              {d.serie}-{d.numero} · {d.customerName} ·{" "}
              {d.environment === "beta" ? "PRUEBA" : d.environment}
            </b>
            <small>
              {d.errorMessage || d.sunatDescription || labels[d.status]}
            </small>
          </div>
          {d.status === "issued" && (
            <div className="row">
              {["pdf", "xml", "cdr"].map((k) => (
                <PdfButton key={k} docId={d.id} kind={k}>
                  {k.toUpperCase()}
                </PdfButton>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
function Admin({ ctx }) {
  const [data, set] = useState({});
  useEffect(() => {
    let alive = true;
    ops(ctx.company, "admin")
      .then((r) => {
        if (alive) set(r);
      })
      .catch((e) => {
        if (alive) set({ error: e.message });
      });
    return () => {
      alive = false;
    };
  }, [ctx.company, ctx.records]);
  const companies = data.companies || [],
    now = new Date();
  const active = companies.filter(
    (x) => x.status === "active" && new Date(x.paid_until) > now,
  ).length;
  const trial = companies.filter(
    (x) => x.status === "trial" && new Date(x.trial_ends_at) > now,
  ).length;
  return (
    <div className="box">
      {data.error && <p role="alert">{data.error}</p>}
      <Stats
        items={[
          ["Empresas", companies.length],
          ["Activas", active],
          ["Prueba", trial],
          ["Sin vigencia", companies.length - active - trial],
          ["A revisar", sum(companies, (x) => x.review)],
        ]}
      />
      <p className="hint">
        Referencia mensual a tarifa completa para las cuentas activas{" "}
        {money(active * PLAN_AMOUNT_SOLES)}. Puede incluir cortesías y no
        representa cobros confirmados.
      </p>
      <Table
        title="Empresas"
        rows={companies.map((x) => ({
          Empresa: x.name,
          Estado: x.status,
          Vigencia: x.paid_until || x.trial_ends_at,
          Usuarios: x.users,
          Revisar: x.review,
        }))}
      />
      <Table
        title="Últimos pagos"
        rows={(data.payments || []).map((x) => ({
          Empresa: companies.find((c) => c.id === x.company_id)?.name,
          Fecha: day(x.created_at),
          Importe: x.amount_cents / 100,
          Moneda: x.currency_code,
          Pasarela: x.gateway,
          Estado: x.status,
        }))}
      />
      <p className="hint">Variantes en plataforma · {data.usage}</p>
      <Table
        title="Incidencias recientes"
        rows={(data.incidents || []).map((x) => ({
          Origen: x.source,
          Nivel: x.level,
          Versión: x.release,
          Veces: x.count,
          Fecha: x.last_seen,
        }))}
      />
      <details>
        <summary>Extender acceso con justificación</summary>
        <Form ctx={ctx} action="grant" button="Conceder días sin cobro">
          <Field
            name="id"
            label="Empresa"
            options={companies.map((x) => [
              x.id,
              x.name + " · " + x.id.slice(0, 8),
            ])}
          />
          <Field
            label="Días"
            type="number"
            min="1"
            step="1"
            max="365"
            name="days"
          />
          <Field name="note" label="Motivo" minLength="3" />
        </Form>
      </details>
    </div>
  );
}
const pages = {
  cash: ["Caja y turnos", Cash],
  clients: ["Clientes y puntos", Clients],
  holds: ["Reservas y vales", Holds],
  promo: ["Promociones", Promos],
  matrix: ["Tallas y compras", Matrix],
  reports: ["Finanzas y metas", Reports],
  docs: ["Comprobantes electrónicos", Documents],
  admin: ["Administración SaaS", Admin],
};
export default function Business(props) {
  const [title, Page] = pages[props.page],
    ctx = props.ctx;
  return (
    <div className="vfops">
      <header className="row pb-2">
        <h2>{title}</h2>
        <button onClick={ctx.reload}>Actualizar</button>
      </header>
      {ctx.notice && (
        <p className="badge mb-3" role="status">
          {ctx.notice}
        </p>
      )}
      <fieldset disabled={ctx.busy} className="min-w-0">
        {ctx.uid ? <Page {...props} /> : ctx.error || "Cargando…"}
      </fieldset>
    </div>
  );
}
