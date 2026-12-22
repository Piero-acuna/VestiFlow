-- Un periodo se activa por fecha, sin cron. Solo la RPC de pago escribe la programación.
alter table public.subscriptions add column periods jsonb not null default '[]' check(jsonb_typeof(periods)='array');
-- Impedir que un servidor antiguo inicie cobros al precio retirado.
alter table public.subscription_payments add constraint vf_pending_price
 check(status<>'pending' or (amount_cents is not null and amount_cents in (4900,7400,9900,12400,14900))) not valid;
revoke insert,update,delete on public.subscriptions from anon,authenticated;
create function public.vf_tier(c uuid) returns text language sql stable security definer set search_path='' as $$
 select coalesce((select p->>'tier' from public.subscriptions s, lateral jsonb_array_elements(s.periods) with ordinality v(p,n)
 where s.company_id=c and (p->>'at')::timestamptz<=now() order by n desc limit 1),'max')
$$;
create function public.vf_has_sunat(c uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.is_subscription_active(c) and coalesce((select p->>'tier'='max' or (p->>'addon')::boolean
 from public.subscriptions s,lateral jsonb_array_elements(s.periods) with ordinality v(p,n)
 where s.company_id=c and (p->>'at')::timestamptz<=now() order by n desc limit 1),true)
$$;
create function public.vf_seats(c uuid) returns int language sql stable security definer set search_path='' as $$
 select case public.vf_tier(c) when 'start' then 2 when 'pro' then 5 else 10 end
$$;
-- Al bajar de plan se conserva el dueño y se priorizan las cuentas activas más antiguas.
create function public.vf_has_seat(c uuid,who uuid) returns boolean language sql stable security definer set search_path='' as $$
 select who in (select id from public.users where company_id=c and active order by (role='owner') desc,created_at,id limit public.vf_seats(c))
$$;
revoke all on function public.vf_tier(uuid),public.vf_has_sunat(uuid),public.vf_seats(uuid),public.vf_has_seat(uuid,uuid) from public,anon,authenticated;
grant execute on function public.vf_has_sunat(uuid),public.vf_has_seat(uuid,uuid) to service_role;
create or replace function public.is_active() returns boolean language sql security definer stable set search_path='' as $$
 select exists(select from public.users u join auth.users a on a.id=u.id
 where u.id=auth.uid() and u.active and (a.raw_user_meta_data->>'must_change_password') is distinct from 'true'
 and public.vf_has_seat(u.company_id,u.id))
$$;
create or replace function public.has_perm(target_company uuid,perm_key text) returns boolean language sql security definer stable set search_path='' as $$
 select public.is_same_company(target_company) and case
 when public.vf_tier(target_company)='start' and perm_key in ('ver_almacen','gestionar_almacen','ver_proveedores','gestionar_proveedores') then false
 when public.is_owner(target_company) then true
 when public.vf_tier(target_company)='start' and perm_key not in ('ver_inventario','registrar_ventas') then false
 else coalesce((select (permissions->perm_key)::boolean from public.users where id=auth.uid()),false) end
$$;
create function public.vf_advanced(c uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.is_same_company(c) and public.is_subscription_active(c) and public.vf_tier(c) in ('pro','max')
$$;
revoke all on function public.vf_advanced(uuid) from public,anon;
grant execute on function public.vf_advanced(uuid) to authenticated;
create function public.vf_limits() returns trigger language plpgsql security definer set search_path='' as $$
declare c uuid:=new.company_id;
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||c::text,0));
 if tg_table_name='users' then
   if new.active and (tg_op='INSERT' or not old.active or old.company_id<>c)
     and (select count(*) from public.users where company_id=c and active)>=public.vf_seats(c)
     then raise exception 'Alcanzaste el límite de usuarios. Desactiva una cuenta o mejora tu plan.'; end if;
   if new.role<>'owner' and public.vf_tier(c)='start' and (tg_op='INSERT' or old.permissions is distinct from new.permissions)
     and exists(select from jsonb_each(new.permissions) where key not in ('ver_inventario','registrar_ventas') and value<>'false'::jsonb)
     then raise exception 'Start solo admite un vendedor básico. Mejora a Pro para personalizar permisos.'; end if;
 elsif (tg_op='INSERT' or old.company_id<>c) and public.vf_tier(c)='start' and (select count(*) from public.products where company_id=c)>=1000 then
   raise exception 'Llegaste a 1,000 variantes. Mejora a Pro para agregar más.';
 end if;
 return new;
end $$;
revoke all on function public.vf_limits() from public,anon,authenticated;
create trigger vf_user_cap before insert or update of company_id,active,permissions on public.users for each row execute function public.vf_limits();
create trigger vf_catalog_cap before insert or update of company_id on public.products for each row execute function public.vf_limits();
do $$
declare t text;
begin
 foreach t in array array['warehouse_products','warehouse_stock','warehouse_locations','warehouse_movements','suppliers','supplier_sales','assorted_lots','assorted_lot_items'] loop
 execute format('create policy vf_plan on public.%I as restrictive for all to authenticated using(public.vf_advanced(company_id)) with check(public.vf_advanced(company_id))',t);
 end loop;
end $$;
create function public.vf_invoice_access(c uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.is_same_company(c) and public.vf_has_sunat(c)
$$;
revoke all on function public.vf_invoice_access(uuid) from public,anon;
grant execute on function public.vf_invoice_access(uuid) to authenticated;
create policy vf_invoice_plan on public.vf_electronic_documents as restrictive for select to authenticated using(public.vf_invoice_access(company_id));

-- Los procedimientos SECURITY DEFINER también validan el destino antes de tocar existencias.
do $rpc$
declare f record; src text; patched text; restriction text; checked int:=0;
begin
 for f in select oid,proname from pg_proc where pronamespace='public'::regnamespace
 and proname in ('add_warehouse_movement','adjust_warehouse_stock','cancel_assorted_lot',
 'cancel_supplier_sale','classify_assorted_lot','delete_warehouse_product','record_assorted_purchase',
 'record_garment_purchase','record_purchase','record_purchase_by_presentation','record_warehouse_purchase',
 'return_floor_to_supplier','sell_warehouse_to_supplier','send_warehouse_to_inventory')
 and has_function_privilege('authenticated',oid,'execute') loop
  src:=replace(pg_get_functiondef(f.oid),chr(13)||chr(10),chr(10));
  restriction:=case when f.proname in ('record_purchase','record_purchase_by_presentation','record_garment_purchase')
    then $x$(p_supplier_id is not null or nullif(btrim(p_supplier_name),'') is not null$x$ ||
    case when f.proname='record_garment_purchase' then $x$ or p_destination is distinct from 'piso'$x$ else '' end || ')'
    else 'true' end;
  patched:=regexp_replace(src,'(?im)^begin[[:blank:]]*$','begin'||chr(10)||
   '  if '||restriction||$x$ and public.vf_tier(p_company)='start' then raise exception 'Almacén y proveedores requieren Pro o Max.'; end if;$x$);
  if patched=src then raise exception 'Falta revisar %',f.proname; end if;
  execute patched;
  checked:=checked+1;
 end loop;
 if checked<>14 then raise exception 'Revisar firmas de almacén y compras (%).',checked; end if;
end $rpc$;

-- Conservar la lógica de venta, stock y caja existente y comprobar cada punto de inserción.
do $migration$
declare r record; def text;
begin
 for r in select * from (values
 ('create_company(text,text,text,text)','14 days','10 days'),
 ('vf_price(uuid,jsonb)',$f$kind='promo' and state='active'$f$,$f$kind='promo' and state='active' and public.vf_tier(c)<>'start'$f$),
 ('vf_ops(uuid,text,jsonb,uuid)','select name into nm',$f$if public.vf_tier(c)='start' and (a in ('promo','toggle','reserve','deposit','cancel','refund_excess') or (a in ('quote','sale') and rid is not null)) then raise exception 'Esta función requiere Pro o Max.'; end if;
 select name into nm$f$),
 ('vf_ops(uuid,text,jsonb,uuid)','s.status,s.paid_until','s.status,s.periods,s.paid_until'),
 ('vf_ops(uuid,text,jsonb,uuid)',$f$'canReserve',sell$f$,$f$'canReserve',sell and public.vf_tier(c)<>'start'$f$),
 ('vf_ops(uuid,text,jsonb,uuid)','from vf_records v where tenant=c and (',$f$from vf_records v where tenant=c and public.vf_tier(c)<>'start' and ($f$),
 ('caja_operar(uuid,text,uuid,numeric,text,uuid,integer)','owner_ok boolean:=coalesce(is_owner(c),false)',$f$owner_ok boolean:=coalesce(is_owner(c),false) and public.vf_tier(c)<>'start'$f$)
 ) as changes(sig,needle,replacement) loop
 def:=pg_get_functiondef(('public.'||r.sig)::regprocedure);
 if strpos(def,r.needle)=0 then raise exception 'Revisar versión de %',r.sig; end if;
 execute replace(def,r.needle,r.replacement);
 end loop;
end $migration$;
create or replace function public.apply_subscription_payment(
  p_company      uuid,
  p_gateway      text,
  p_charge_id    text,
  p_amount_cents integer,
  p_currency     text,
  p_days         integer,
  p_payment_id   uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_pay  public.subscription_payments;
  v_sub  public.subscriptions;
  v_base timestamptz := now();
  v_new  timestamptz;
  schedule jsonb;
  tier text:=case when p_amount_cents in (4900,7400) then 'start' when p_amount_cents in (9900,12400) then 'pro' else 'max' end;
begin
  if p_days is distinct from 30 or p_amount_cents is null or p_amount_cents not in (4900,7400,9900,12400,14900) or p_currency is distinct from 'PEN' then
    raise exception 'Importe, moneda o duración de plan inválidos.' using errcode = '22023';
  end if;
  if p_charge_id is null or btrim(p_charge_id) = '' then
    raise exception 'charge_id es obligatorio.' using errcode = '22023';
  end if;
  if p_gateway is distinct from 'culqi' then
    raise exception 'Pasarela desconocida.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.companies where id = p_company) then
    raise exception 'La empresa no existe.' using errcode = 'P0002';
  end if;

  -- Serializa TODO lo de facturación de esta empresa (cubre también el caso de
  -- empresa sin fila en subscriptions, donde un FOR UPDATE no tendría qué bloquear).
  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_company::text, 0));

  -- Fila del libro de pagos
  if p_payment_id is not null then
    select * into v_pay from public.subscription_payments where id = p_payment_id for update;
    if not found or v_pay.company_id <> p_company or v_pay.gateway <> p_gateway then
      raise exception 'El pago no existe o no coincide con la empresa.' using errcode = 'P0002';
    end if;
  else
    insert into public.subscription_payments (company_id, gateway, charge_id, amount_cents, currency_code, status)
    values (p_company, p_gateway, p_charge_id, p_amount_cents, p_currency, 'charged')
    on conflict (gateway, charge_id) where charge_id is not null do nothing;
    select * into v_pay from public.subscription_payments
      where gateway = p_gateway and charge_id = p_charge_id for update;
    if v_pay.company_id <> p_company then
      raise exception 'Ese cobro ya pertenece a otra empresa.' using errcode = '42501';
    end if;
  end if;

  if v_pay.amount_cents is distinct from p_amount_cents or v_pay.currency_code is distinct from p_currency
     or (v_pay.charge_id is not null and v_pay.charge_id <> p_charge_id) then
    raise exception 'El cargo no coincide con el registro del pago.' using errcode='22023';
  end if;
  -- Idempotencia: el mismo cobro nunca extiende dos veces.
  if v_pay.status = 'applied' then
    return jsonb_build_object('paid_until', v_pay.paid_until_after, 'already_applied', true);
  end if;
  if v_pay.status = 'refunded' then
    raise exception 'Ese cobro fue reembolsado y no puede activar la suscripción.' using errcode = '42501';
  end if;

  -- Suma sobre lo que reste (si sigue vigente); si venció, desde ahora.
  select * into v_sub from public.subscriptions where company_id = p_company for update;
  if found and v_sub.status = 'active' and v_sub.paid_until is not null and v_sub.paid_until > v_base then
    v_base := v_sub.paid_until;
  elsif v_sub.status = 'trial' and v_sub.trial_ends_at > v_base then
    v_base := v_sub.trial_ends_at;
  end if;
  v_new := v_base + make_interval(days => p_days);

  select coalesce(jsonb_agg(p order by n),'[]'::jsonb) into schedule
    from jsonb_array_elements(v_sub.periods) with ordinality v(p,n) where (p->>'at')::timestamptz<v_base;
  schedule:=schedule||jsonb_build_array(jsonb_build_object('tier',tier,'at',v_base,'addon',p_amount_cents in (7400,12400)));
  insert into public.subscriptions
    (company_id, status, plan, periods, paid_until, last_payment_at, last_charge_id, payment_gateway, currency_code, updated_at)
  values
    (p_company, 'active', 'monthly', schedule, v_new, now(), p_charge_id, p_gateway, p_currency, now())
  on conflict (company_id) do update set
    status          = 'active',
    plan            = 'monthly', periods=excluded.periods,
    paid_until      = excluded.paid_until,
    last_payment_at = excluded.last_payment_at,
    last_charge_id  = excluded.last_charge_id,
    payment_gateway = excluded.payment_gateway,
    currency_code   = excluded.currency_code,
    updated_at      = now();

  update public.subscription_payments set
    status           = 'applied',
    charge_id        = p_charge_id,
    amount_cents     = coalesce(amount_cents, p_amount_cents),
    currency_code    = coalesce(currency_code, p_currency),
    paid_until_after = v_new,
    error            = null,
    updated_at       = now()
  where id = v_pay.id;

  insert into public.subscription_audit (company_id, action, actor_user_id, details)
  values (p_company, 'payment_applied', null, jsonb_build_object(
    'payment_id', v_pay.id, 'gateway', p_gateway, 'charge_id', p_charge_id,
    'days', p_days, 'paid_until_before', v_sub.paid_until, 'paid_until_after', v_new));

  return jsonb_build_object('paid_until', v_new, 'already_applied', false);
end;
$$;
notify pgrst,'reload schema';
