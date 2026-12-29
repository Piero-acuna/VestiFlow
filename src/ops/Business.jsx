import { useState, useEffect } from "react";
import { Holds, Promos } from "./Retail";
import { money, sum, ops } from "./core";
import { Table, Field, Stats, Form } from "./Widgets";
import { planAt, quotePlan } from "../config/pricing";
const lima = new Intl.DateTimeFormat("es-PE",{dateStyle:"short",timeStyle:"short",timeZone:"America/Lima"});
const dateTime = value => value ? lima.format(new Date(value)) : "—";
const label = plan => plan ? plan.name+(plan.addon?" + SUNAT":"") : "—";
function account(x, now) {
  const plan=planAt(x,now);
  const next=plan.pending[0];
  const paid=x.status==="active" && Date.parse(x.paid_until)>now;
  const trial=(x.status==="trial" || (paid && next && plan.pending.length===x.periods.length)) &&
    Date.parse(x.trial_ends_at)>now;
  return { ...x, plan, trial, paid:paid && !trial, next };
}
function Admin({ ctx }) {
  const [data, set] = useState({});
  useEffect(() => {
    let alive = true;
    ops(ctx.company, "admin")
      .then((r) => {
        if (alive) set({...r, checkedAt:Date.now()});
      })
      .catch((e) => {
        if (alive) set({ error: e.message });
      });
    return () => {
      alive = false;
    };
  }, [ctx.company, ctx.records]);
  const now=data.checkedAt;
  const companies=(data.companies || []).map(x=>account(x,now));
  const active=companies.filter(x=>x.paid).length;
  const trial=companies.filter(x=>x.trial).length;
  const review=sum(companies,x=>x.review);
  const names=new Map(companies.map(c=>[c.id,c.name]));
  return (
    <div className="box">
      {data.error && <p role="alert">{data.error}</p>}
      <Stats
        items={[
          ["Empresas", companies.length],
          ["Activas", active],
          ["Prueba", trial],
          ["Sin vigencia", companies.length - active - trial],
          ["A revisar", review],
        ]}
      />
      <p className="hint">
        Referencia mensual a tarifa completa para las cuentas activas{" "}
        {money(sum(companies.filter(x=>x.paid),x=>x.plan.amount))}. Puede incluir cortesías y no
        representa cobros confirmados.
      </p>
      {review>0 && <section className="my-4 rounded-xl border border-amber-400/40 bg-amber-400/5 p-4">
        <p role="alert" className="font-semibold text-amber-300">Pagos por revisar · {review}</p>
        <p className="hint">Incluye pendientes de 30 minutos o más y operaciones sin confirmar. Compara el ID de pago con paymentId en Culqi, el importe y el cargo antes de reintentar o acreditar días. Horario de Lima.</p>
        {review>100 && <p>Se muestran los 100 casos más antiguos.</p>}
        {data.reviewPayments?.length>0 && <Table title="Conciliación Culqi" rows={data.reviewPayments.map(x=>({
          Empresa:names.get(x.company_id), Fecha:dateTime(x.created_at), Importe:money(x.amount_cents/100),
          Estado:({pending:"Pendiente",unknown:"Sin confirmar",charged:"Cobrado sin aplicar",refund_failed:"Reembolso fallido"})[x.status] || x.status,
          "ID de pago":x.id, "Cargo Culqi":x.charge_id || "Sin confirmar",
        }))} />}
      </section>}
      <Table
        title="Empresas"
        rows={companies.map((x) => ({
          Empresa: x.name,
          Estado: x.trial ? "Prueba" : x.paid ? "Activo" : "Sin vigencia",
          Plan: x.trial ? "Max (prueba)" : x.paid ? label(x.plan) : "—",
          Vigencia: dateTime(x.paid_until || x.trial_ends_at),
          "Próximo periodo": x.next ? label(quotePlan(x.next.tier,x.next.addon)) : "—",
          "Inicio (Lima)": dateTime(x.next?.at),
          Usuarios: x.users,
          Revisar: x.review,
        }))}
      />
      <Table
        title="Últimos pagos"
        rows={(data.payments || []).map((x) => ({
          Empresa: names.get(x.company_id),
          Fecha: dateTime(x.created_at),
          Referencia: x.id?.slice(0,8) || "—",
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
