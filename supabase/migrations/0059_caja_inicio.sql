-- VestiFlow 2.16.0. Conservar el costo de cada movimiento nuevo.
begin;
create or replace function public.vf_capture_cost() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if new.action='sale' then
  insert into public.vf_costs(tx,tenant,actor,unit_cost)
  select t.id,new.tenant,new.actor,case when p.cost>0 then p.cost end
  from public.transactions t left join public.products p on p.id=t.product_id and p.company_id=t.company_id
  where t.company_id=new.tenant and t.type='venta'
    and t.id in (select value::uuid from jsonb_array_elements_text(new.result->'ids'))
  on conflict(tx) do nothing;
 elsif new.action='return' then
  insert into public.vf_costs(tx,tenant,actor,unit_cost)
  select t.id,new.tenant,new.actor,case when (new.payload->>'restock')::boolean is false then 0 else v.unit_cost end
  from public.transactions t left join public.vf_costs v on v.tx=t.ref_transaction_id and v.tenant=t.company_id
  where t.company_id=new.tenant and t.type='devolucion_cliente' and t.id=(new.result->>'transaction_id')::uuid
  on conflict(tx) do nothing;
 end if;
 return new;
end $$;
revoke all on function public.vf_capture_cost() from public,anon,authenticated;
drop trigger if exists vf_cost_on_log on public.vf_log;
create trigger vf_cost_on_log after insert on public.vf_log for each row
 when (new.action in ('sale','return')) execute function public.vf_capture_cost();

create or replace function public.vf_day_profit(c uuid,d date) returns numeric
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if public.has_perm(c,'ver_metricas_financieras') is not true or public.is_subscription_active(c) is not true then return null; end if;
 return (select case when count(*) filter(where vc.unit_cost is null)>0 then null
   else coalesce(round(sum((case when t.type='venta' then 1 else -1 end)*(t.total-t.qty*vc.unit_cost)),2),0) end
   from public.transactions t left join public.vf_costs vc on vc.tx=t.id and vc.tenant=t.company_id
   where t.company_id=c and t.date=d and t.type in ('venta','devolucion_cliente'));
end $$;
revoke all on function public.vf_day_profit(uuid,date) from public,anon;
grant execute on function public.vf_day_profit(uuid,date) to authenticated;

CREATE OR REPLACE FUNCTION public.dashboard_transactions_summary(p_company uuid, p_client_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_date date := coalesce(p_client_date, (now() at time zone 'America/Lima')::date);
  v_result jsonb;
begin
  select jsonb_build_object(
    'profit',public.vf_day_profit(p_company,v_date),
    'salesToday', (
      select jsonb_build_object('gross',coalesce(sum(total) filter(where type='venta'),0),
                                'returns',coalesce(sum(total) filter(where type='devolucion_cliente'),0),
                                'discounts',coalesce(sum(discount_amount) filter(where type='venta'),0),
                                'count', count(distinct coalesce(ticket_id,id)) filter (where type = 'venta'),
                                'total', coalesce(sum(case when type = 'venta' then total else -total end), 0))
      from public.transactions
      where company_id = p_company and type in ('venta', 'devolucion_cliente') and date = v_date
    ),
    'purchasesToday', (
      select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0))
      from public.transactions
      where company_id = p_company and type = 'compra' and date = v_date
    ),
    'recent', (
      select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) from (
        select id, type, date, product, sku, qty, total, client, supplier, created_at
        from public.transactions
        where company_id = p_company and type in ('venta', 'compra', 'devolucion_cliente')
        order by created_at desc
        limit 5
      ) r
    ),
    -- Un renglón por SKU (o nombre, si no tiene SKU) con el total vendido —
    -- el ranking top/menos-vendidos en sí lo sigue armando el JS en
    -- DashboardModule.jsx (misma lógica de siempre), pero ahora ordenando
    -- ~cientos de productos en vez de potencialmente miles de transacciones.
    'topProductsAgg', (
      select coalesce(jsonb_agg(row_to_json(a)), '[]'::jsonb) from (
        select coalesce(nullif(sku,''), product) as key, max(product) as name,
               sum(case when type = 'venta' then qty else -qty end) as qty
        from public.transactions
        where company_id = p_company and type in ('venta', 'devolucion_cliente')
        group by coalesce(nullif(sku,''), product)
      ) a
    )
  ) into v_result;

  return v_result;
end;
$function$;

create or replace function public.caja_operar(p_empresa uuid,p_accion text,p_turno uuid default null,p_monto numeric default null,
 p_motivo text default '',p_solicitud uuid default null,p_pagina integer default 0)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_empresa; u uuid:=auth.uid(); a text:=p_accion; owner_ok boolean:=coalesce(is_owner(c),false);
 t vf_records; prev vf_log; r jsonb; d jsonb; expected numeric; name1 text;
 payload jsonb:=jsonb_build_object('id',p_turno,'amount',p_monto,'reason',p_motivo);
begin
 if u is null or is_same_company(c) is not true or is_subscription_active(c) is not true or has_perm(c,'registrar_ventas') is not true then raise exception 'Sin permiso de caja'; end if;
 if a='estado' then
  select id into p_turno from vf_records where tenant=c and actor=u and kind='turno' and state='active';
  return jsonb_build_object('id',p_turno);
 end if;
 if a in ('historial','abiertos') then
  if not owner_ok then raise exception 'Solo el titular puede consultar otras cajas'; end if;
  select coalesce(jsonb_agg(h.item order by h.fecha desc,h.id),'[]') into r from (
   select data||jsonb_build_object('id',id) item,coalesce((data->>'cierre')::timestamptz,created) fecha,id
   from vf_records where tenant=c and kind='turno' and
    ((a='abiertos' and actor<>u and state='active') or (a='historial' and state='closed'))
   order by fecha desc,id limit 20 offset greatest(0,p_pagina::bigint)*20
  ) h;
  return r;
 end if;
 if p_solicitud is null or a is null or a not in ('abrir','cerrar','ingreso','retiro') or p_monto is null or p_monto not between 0 and 999999999999.99 or p_monto<>round(p_monto,2) then raise exception 'Operación o monto inválido'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_solicitud;
 if found then
  if prev.actor<>u or prev.action<>'caja_'||a or prev.payload<>payload then raise exception 'La solicitud ya se usó con otros datos'; end if;
  return prev.result;
 end if;
 if a='abrir' then
  select name into strict name1 from users where id=u and company_id=c;
  if exists(select 1 from vf_records where tenant=c and actor=u and kind='turno' and state='active') then raise exception 'Ya tienes un turno abierto'; end if;
  insert into vf_records(tenant,kind,actor,data) values(c,'turno',u,jsonb_build_object('nombre',name1,'inicial',p_monto,'apertura',clock_timestamp())) returning id into p_turno;
  r:=jsonb_build_object('id',p_turno);
 else
  select * into t from vf_records where tenant=c and id=p_turno and kind='turno' and state='active' for update;
  if not found or (t.actor<>u and not (a='cerrar' and owner_ok)) then raise exception 'Turno cerrado o no disponible'; end if;
  if a='cerrar' then
   select jsonb_build_object('efectivo',coalesce(sum((data->>'Efectivo')::numeric),0),
    'yape',coalesce(sum((data->>'Yape')::numeric),0),
    'plin',coalesce(sum((data->>'Plin')::numeric),0),
    'anticipos',coalesce(sum((data->>'ingreso')::numeric) filter(where data ? 'reserva'),0),
    'reembolsos',coalesce(sum((data->>'retiro')::numeric) filter(where data ? 'reserva'),0),
    'digital',coalesce(sum((data->>'Yape')::numeric),0)+coalesce(sum((data->>'Plin')::numeric),0),
    'transferencia',coalesce(sum((data->>'Transferencia')::numeric),0),
    'tarjeta',coalesce(sum((data->>'Tarjeta')::numeric),0),
    'ingresos',coalesce(sum((data->>'ingreso')::numeric),0),
    'retiros',coalesce(sum((data->>'retiro')::numeric),0))
   into d from vf_records where tenant=c and kind='cobro' and data->>'turno'=p_turno::text;
   expected:=(t.data->>'inicial')::numeric+(d->>'efectivo')::numeric+(d->>'ingresos')::numeric-(d->>'retiros')::numeric;
   r:=t.data||d||jsonb_build_object('id',p_turno,'cierre',clock_timestamp(),'cerrado_por',u,'declarado',p_monto,'esperado',expected,'diferencia',p_monto-expected);
   update vf_records set state='closed',data=r where id=t.id;
  else
   if p_monto<=0 or length(trim(coalesce(p_motivo,''))) not between 1 and 180 then raise exception 'Indica monto y motivo'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',jsonb_build_object('turno',p_turno,a,p_monto,'motivo',p_motivo));
   r:=jsonb_build_object('id',p_turno);
  end if;
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_solicitud,u,'caja_'||a,payload,r);
 return r;
end $$;
notify pgrst,'reload schema';
commit;
