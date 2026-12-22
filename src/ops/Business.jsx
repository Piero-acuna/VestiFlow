import { useState, useEffect } from "react";
import { Holds, Promos } from "./Retail";
import { day, money, sum, ops } from "./core";
import { Table, Field, Stats, Form } from "./Widgets";
import { planAt } from "../config/pricing";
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
        {money(sum(companies.filter(x=>x.status==="active" && new Date(x.paid_until)>now),x=>planAt(x).amount))}. Puede incluir cortesías y no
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
  holds: ["Reservas", Holds],
  promo: ["Promociones", Promos],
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
