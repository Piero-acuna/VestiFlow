import {PromoCheck} from "./PromoCheck";
import {getSellablePresentations} from "../utils/packaging";
import {useCampaignWindow,useLimaClock,availability,ruleMinimum,campaignWindow} from "./promoTime";
import { useQuote } from "./useQuote";
import CajaTurno from "../components/CajaTurno";
import { useState,useEffect } from "react";
import { Field, Form } from "./Widgets";
import { money, day, ops } from "./core";
const productOptions = (items) =>
  items.map((p) => [p.id, p.name + " · " + (p.sku || "")]);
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
  const now=useLimaClock();
  const [past,showPast]=useState(false);
  const campaigns=ctx.list("promo").filter(p=>p?.data && p.id && p.state!=="deleted")
    .map(p=>({...p,status:availability(p.data,p.state,now)}));
  const ended=campaigns.filter(p=>p.status==="Finalizada");
  const [page,setPage]=useState(0);
  const [archive,setArchive]=useState(null);
  const [retry,refresh]=useState(0);
  const key=JSON.stringify([ctx.company,ctx.revision,page,retry,ended.length]);
  useEffect(()=>{
    if(!past || !ctx.company) return;
    let active=true;
    ops(ctx.company,"read",{scope:"past_promos",page}).then(({records})=>{
      if(active) setArchive({key,records});
    }).catch(()=>{if(active) setArchive({key,error:true,records:[]});});
    return ()=>{active=false;};
  },[ctx.company,key,past,page]);
  const pending=past && ctx.company && archive?.key!==key;
  const failed=past && !pending && archive?.error;
  const archived=ctx.company ? (pending?[]:archive?.records || []) : ended;
  const visible=past ? archived.slice(0,25).map(p=>({...p,status:"Finalizada"})) : campaigns.filter(p=>p.status!=="Finalizada");
  const [limits,showLimits]=useState(false);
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
            ...(simple ? { value: 1, qty: ruleMinimum({mode}) } : {}),
            ...(combo ? { qty: 2 } : {}),
          }}
          after={() => { set("percent"); showLimits(false); }}
        >
          <Field label="Nombre" name="name" />
          <label>
            Regla
            <select value={mode} onChange={(e) => { set(e.target.value); showLimits(false); }}>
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
              min=".01" max={mode==="percent"?99.99:mode==="second"?100:undefined}
            />
          )}
          {simple && <p className="col-span-full text-sm text-amber-200">
            {mode==="2x1"?"Lleva 2 y paga 1. Dos prendas de S/ 50 cuestan S/ 50 en total.":"Lleva 3 y paga 2. Tres prendas de S/ 50 cuestan S/ 100 en total."}
            {" "}Agrega todas las unidades al carrito. Se descuenta el precio menor por cada grupo completo.
            Deja los filtros vacíos para combinar tallas y colores.
          </p>}
          {!combo && !simple && (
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
          <label className="col-span-full">
            <input type="checkbox" style={{width:"auto"}} checked={limits} onChange={e=>showLimits(e.target.checked)} /> Limitar horario, margen, antigüedad o usos
          </label>
          {!limits && <small className="col-span-full">Todo el día, sin límite de usos. También incluye prendas nuevas.</small>}
          {limits && <>
          <p className="hint col-span-full">Horario diario de Lima. Deja los campos vacíos si no quieres restringir la oferta. Los días sin venta excluyen prendas nuevas y ventas recientes. Cada ticket cuenta como un uso.</p>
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
            label="Antigüedad y días sin venta"
            optional
          />
          <Field
            name="limit"
            type="number"
            step="1"
            min="1" label="Usos máximos"
            optional
            placeholder="Sin límite"
          />
          </>}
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
          Se aplica el mayor ahorro sin acumular descuentos. En 2×1, 3×2 y segunda unidad se ordenan las prendas de mayor a menor precio y se descuenta la más barata de cada grupo completo. Cada par del combo recibe el precio especial. Los filtros se combinan.
          {mode==="fixed" && " El importe se descuenta una vez y debe ser menor que el subtotal elegible."}
          {mode==="percent" && " El máximo es 99,99 %. La venta debe conservar un precio positivo."}
        </p>
      </div>
      <PromoCheck company={ctx.company} products={products} revision={[ctx.revision,campaignWindow(campaigns,now)]}/>
      <div className="box">
        <h3>Campañas</h3>
        <div className="flex gap-2 flex-wrap mb-3">
          <button type="button" aria-pressed={!past} onClick={()=>showPast(false)}>En curso y programadas ({campaigns.length-ended.length})</button>
          <button type="button" aria-pressed={past} onClick={()=>{setPage(0);showPast(true);}}>Finalizadas{!ctx.company && " ("+ended.length+")"}</button>
        </div>
        {past && ctx.company && <div className="flex items-center gap-3 text-sm mb-3">
          <button type="button" disabled={!page||pending} onClick={()=>setPage(page-1)}>Anterior</button>
          Página {page+1}
          <button type="button" disabled={pending||archived.length<=25} onClick={()=>setPage(page+1)}>Siguiente</button>
        </div>}
        {pending && <p role="status">Cargando campañas…</p>}
        {failed && <button type="button" onClick={()=>refresh(retry+1)}>No se pudieron cargar las campañas. Reintentar</button>}
        {!pending && !failed && !visible.length && <p className="text-sm text-slate-400">{past?"No hay campañas finalizadas.":"No hay campañas vigentes ni programadas."}</p>}
        {visible.map(({ data: d, id, state,status,used }) => (
          <div key={id} className="row item">
            <div>
              <b>{d.name || "Promoción sin nombre"}</b> · {modes.find((x) => x[0] === d.mode)?.[1]}{" "}
              {["2x1", "3x2"].includes(d.mode) ? "" : d.value}
              <small>
                {!past && Number(d.limit)>0 && used>=Number(d.limit) ? "Agotada" : status} · {d.start} — {d.end} · {d.startHour || d.endHour ? (d.startHour||"00:00")+" a "+(d.endHour||"fin del día")+" (Lima)" : "Todo el día"}
                {" · Mín. "}{ruleMinimum(d)} uds. · {money(d.minimum)}
                {d.limit && Number(d.limit)>0 ? (!past && used!=null ? " · Usos disponibles "+Math.max(0,Number(d.limit)-used)+" de "+d.limit : " · Límite de "+d.limit+" tickets") : ""}
                {d.margin && " · Margen mínimo "+d.margin+"%"}
                {d.idle && " · Exige "+d.idle+" día(s) de antigüedad y sin ventas"}
                {[d.product,d.second].filter(Boolean).map(pid=>" · "+(products.find(p=>p.id===pid)?.name || "Variante no disponible")).join("")}
                {[d.category,d.brand,d.size,d.color].filter(Boolean).map(v=>" · "+v).join("")}
              </small>
            </div>
            <div className="flex flex-wrap gap-2">
              {!past && <button type="button" disabled={ctx.busy} onClick={()=>ctx.send("toggle",{id})}>
                {state==="active"?"Pausar":"Reactivar"}
              </button>}
              <button type="button" className="vf-promo-delete" disabled={ctx.busy}
                aria-label={"Eliminar promoción "+(d.name || "sin nombre")}
                onClick={()=>{
                  if(window.confirm("¿Eliminar la promoción «"+(d.name || "sin nombre")+"»? Las ventas anteriores conservarán sus descuentos."))
                    void ctx.send("remove_promo",{id});
                }}>Eliminar</button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
function reserveUnit(product) {
  if (!product) return;
  const unit = getSellablePresentations(product).find(p => Number(p.multiplier) === 1);
  if (unit?.id && unit.id !== "legacy_pack" && Number(unit.price) > 0) return unit;
}

function ReservationForm({ ctx, products, turno, windowKey }) {
  const [product, setProduct] = useState("");
  const [qty, setQty] = useState("1");
  const [advance, setAdvance] = useState("");
  const selected = products.find(p => p.id === product);
  const unit = reserveUnit(selected);
  const total = Math.round(Number(unit?.price || 0) * Number(qty) * 100);
  const paid = Math.round(Number(advance) * 100);
  const validQty = unit && Number.isInteger(Number(qty)) && Number(qty) > 0;
  const pricing = useQuote(ctx.company, validQty ? [{ id: product, qty: Number(qty), presentationId: unit.id }] : [],
    { revision: JSON.stringify([ctx.revision, windowKey, unit?.price, ctx.list("promo").map(p => [p.id, p.state])]) });
  const discount = Math.round(Number(pricing.quote?.discount || 0) * 100);
  const estimate = pricing.quote ? Math.round(pricing.quote.total * 100) : total;
  const waiting = validQty && paid > 0 && !pricing.quote && !pricing.error;
  const blocked = paid > 0 && !!pricing.error;
  const needsShift = paid > 0 && !turno;
  const exceeds = !!selected && paid > estimate;
  const reserved = new Map();
  for (const { state, data } of ctx.list("hold")) {
    if (state === "active") reserved.set(data.product, (reserved.get(data.product) || 0) + Number(data.qty));
  }
  const available = p => Math.max(0, Number(p.stock) - (reserved.get(p.id) || 0));
  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    data.name = data.name.trim();
    data.phone = data.phone.replace(/[ ()-]/g, "");
    data.amount = advance || "0";
    if (!validQty || waiting || blocked || needsShift || exceeds || !(await ctx.send("reserve", data))) return;
    form.reset();
    setProduct("");
    setQty("1");
    setAdvance("");
  }
  return (
    <form className="box reservation-form" onSubmit={submit}>
      <h3>Nueva reserva</h3>
      <div className="fields">
        <Field label="Nombre del cliente" name="name" minLength={2} maxLength={80}
          placeholder="Nombre y apellido" autoComplete="off" />
        <Field label="Teléfono del cliente" name="phone" type="tel" inputMode="tel"
          placeholder="987 654 321" maxLength={24} autoComplete="off"
          pattern={String.raw`\+?(?:[ ()\-]*[0-9]){7,15}[ ()\-]*`}
          title="Escribe de 7 a 15 dígitos, con prefijo internacional opcional." />
        <Field name="due" type="date" label="Vencimiento" min={day()} />
        <label>Prenda
          <select required name="product" value={product} onChange={e => setProduct(e.target.value)}>
            <option value="">Selecciona…</option>
            {products.map(p => (
              <option key={p.id} value={p.id} disabled={available(p) < 1 || !reserveUnit(p)}>
                {[p.name, p.size, p.color, p.sku].filter((v,i) => v && (!i || !p.name.split(" · ").includes(v))).join(" · ")} · {available(p)} disp.{!reserveUnit(p) && " · Revisa el precio unitario"}
              </option>
            ))}
          </select>
        </label>
        <label>Cantidad
          <input required name="qty" type="number" min="1" step="1" max={selected ? available(selected) : undefined}
            value={qty} onChange={e => setQty(e.target.value)} />
        </label>
        <label>Adelanto en efectivo (S/) · opcional
          <input name="amount" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00"
            max={selected ? estimate / 100 : undefined} value={advance} onChange={e => setAdvance(e.target.value)} />
        </label>
      </div>
      <div className="reservation-summary" aria-live="polite">
        <div><small>Total antes de descuentos</small><b>{money(total / 100)}</b></div>
        <div><small>Adelanto</small><b className="text-emerald-300">{money(paid / 100)}</b></div>
        <div><small>{discount ? "Saldo estimado con promoción" : "Saldo pendiente"}</small><b className="text-amber-300">{exceeds ? "—" : money((estimate - paid) / 100)}</b></div>
      </div>
      <div className="row">
        {discount > 0 && <p className="hint w-full">Descuento vigente de {money(discount / 100)} · Total de hoy {money(estimate / 100)}. La promoción se vuelve a calcular al cobrar.</p>}
        {pricing.error && <p className="hint w-full">No se pudo consultar la promoción. Actualiza antes de recibir dinero.</p>}
        {exceeds ? <p role="alert" className="text-rose-300 text-sm">El adelanto supera el total de la reserva.</p>
          : <p className="hint">{needsShift ? "Abre tu turno arriba para registrar el adelanto. Los datos se conservarán." : "El adelanto se descontará al cobrar la venta."}</p>}
        <button type="submit" className="gold" disabled={ctx.busy || !validQty || exceeds || needsShift || waiting || blocked}>
          {waiting ? "Consultando precio…" : paid > 0 ? "Reservar y registrar adelanto" : "Reservar"}
        </button>
      </div>
    </form>
  );
}

function useBalances(ctx, products) {
  const holds = ctx.list("hold").filter(h => h.state === "active");
  const windowKey = useCampaignWindow(ctx.list("promo"), !!(ctx.canReserve || ctx.closeOnly));
  const [response, setResponse] = useState({});
  const company = ctx.company;
  const byId = new Map(products.map(p => [p.id,p]));
  const key = holds.length && (ctx.canReserve || ctx.closeOnly) ? JSON.stringify([
    company, ctx.revision, windowKey, holds.map(({id,data}) =>
      [id,data.product,data.qty,reserveUnit(byId.get(data.product))?.price])
  ]) : "";
  useEffect(() => {
    if (!key || !company) return;
    let active = true;
    ops(company,"read",{scope:"hold_totals"}).then(result => {
      if (active) setResponse({key, totals:result?.totals || {}});
    }).catch(() => { if (active) setResponse({key, totals:{}}); });
    return () => {active = false;};
  },[company,key]);
  return {holds, byId, windowKey, totals:key && response.key === key ? response.totals : undefined};
}

function HoldBalance({ ctx, id, data, product, turno, totals }) {
  const total = totals?.[data.product + ":" + data.qty];
  const cents = Math.round(Number(total ?? NaN) * 100) - Math.round(Number(data.paid) * 100);
  const excess = -cents / 100;
  return <>
    <p className={data.due < day() ? "text-rose-300" : "text-slate-300"}>
      {data.due} · Pagado {money(data.paid)} · {Number.isFinite(cents)
        ? <>Total de hoy {money(total)} · Saldo {money(Math.max(cents,0)/100)}</>
        : totals || !product ? "Saldo no disponible. Pulsa Actualizar." : "Consultando saldo…"}
    </p>
    {!ctx.closeOnly && cents > 0 && turno && <Form ctx={ctx} action="deposit" extra={{id}} button="Registrar adelanto">
      <Field name="amount" label="Nuevo adelanto (S/)" max={(cents/100).toFixed(2)} type="number" min=".01" />
    </Form>}
    {cents < 0 && <button className="gold" disabled={!turno || ctx.busy} onClick={() => {
      if (confirm("¿Registrar la devolución en efectivo de " + money(excess) + " a " + data.reference + " y mantener la reserva?"))
        ctx.send("refund_excess", {id,amount:excess.toFixed(2)});
    }}>Devolver exceso de {money(excess)}</button>}
    {!turno && (Number(data.paid) > 0 || cents > 0) && <p className="hint">Abre tu turno para recibir o devolver efectivo.</p>}
  </>;
}

export function Holds({ ctx, products, go }) {
  const [turno, setTurno] = useState(undefined);
  const {holds,byId,windowKey,totals} = useBalances(ctx,products);
  if (typeof ctx.canReserve !== "boolean") return <p role="alert">Esta base no reconoce las reservas actuales. Verifica la conexión de VestiFlow y la versión de vf_ops antes de recibir dinero.</p>;
  if (ctx.canReserve === false && !ctx.closeOnly) return <p role="alert">Pide al dueño que active Registrar ventas en Panel → Equipo.</p>;
  return (
    <>
      <div className="mb-4">
        <CajaTurno companyId={ctx.company} isOwner={ctx.owner} turno={turno} setTurno={setTurno} reservas />
      </div>
      {ctx.closeOnly ? <p className="mb-4 rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-sm text-amber-200">En Start puedes cobrar o cancelar tus reservas anteriores. Para crear reservas o recibir nuevos adelantos, cambia a Pro o Max.</p> : <ReservationForm windowKey={windowKey} ctx={ctx} products={products} turno={turno} />}
      <div className="box">
        <h3>Reservas abiertas</h3>
        <p className="hint">
          Pulsa «Ir a venta» para cargar la prenda, la cantidad y el adelanto. Las vencidas conservan el stock hasta liquidarlas o
          cancelarlas. Los adelantos y su reembolso se registran en efectivo.
        </p>
        {holds.map(({ id, data: d }) => {
            const p = byId.get(d.product);
            return (
              <div key={id} className="item">
                <b>
                  {d.reference} {d.phone && <a className="text-amber-300 underline" href={`tel:${d.phone}`}>{d.phone}</a>} ·{" "}
                  {p?.name} × {d.qty}
                </b>
                <HoldBalance totals={totals} ctx={ctx} id={id} data={d} product={p} turno={turno} />
                <div className="row">
                  <button disabled={!reserveUnit(p) || p.stock < Number(d.qty)} onClick={() => go("movements", id)}>Ir a venta</button>
                  <button
                    disabled={ctx.busy || (!turno && Number(d.paid) > 0)}
                    onClick={() =>
                      confirm(
                        "¿Liberar stock y devolver en efectivo " +
                          money(d.paid) +
                          "?",
                      ) && ctx.send("cancel", { id })
                    }
                  >
                    {Number(d.paid) > 0 ? "Cancelar y reembolsar" : "Cancelar reserva"}
                  </button>
                </div>
              </div>
            );
          })}
      </div>
    </>
  );
}
