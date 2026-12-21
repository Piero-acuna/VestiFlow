-- 0055. Solo Culqi. No convertir ni borrar movimientos antiguos.
begin;
alter table public.subscription_payments drop constraint if exists subscription_payments_gateway_check;
alter table public.subscription_payments add constraint subscription_payments_gateway_check check (gateway='culqi');
alter table public.companies drop constraint if exists vf_company_pe;
alter table public.companies add constraint vf_company_pe check (country='PE' and payment_gateway='culqi' and currency_code='PEN' and currency_symbol='S/');
alter table public.subscriptions drop constraint if exists vf_subscription_pe;
alter table public.subscriptions add constraint vf_subscription_pe check ((payment_gateway is null or payment_gateway='culqi') and (currency_code is null or currency_code='PEN'));
create or replace function public.enforce_companies_update()
returns trigger language plpgsql as $$
begin
  if new.owner_id <> old.owner_id then
    raise exception 'No se puede cambiar el dueño de la empresa.';
  end if;
  if new.plan <> old.plan then
    raise exception 'El plan solo lo cambia el backend de pagos.';
  end if;
  if (new.country,new.payment_gateway,new.currency_code,new.currency_symbol)
     is distinct from ('PE'::text,'culqi'::text,'PEN'::text,'S/'::text) then
    raise exception 'La suscripción requiere Culqi en soles.' using errcode='22023';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create or replace function public.create_company(
  p_company_name text,
  p_country       text default 'PE',
  p_owner_name    text default 'Propietario',
  p_owner_email   text default ''
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_gateway text;
  v_currency_code text;
  v_currency_symbol text;
begin
  if v_uid is null then
    raise exception 'No autenticado.';
  end if;

  if p_country is distinct from 'PE' then
    raise exception 'VestiFlow solo admite empresas de Perú.' using errcode='22023';
  end if;
  v_gateway := 'culqi'; v_currency_code := 'PEN'; v_currency_symbol := 'S/';

  insert into public.companies (id, owner_id, name, plan, country, payment_gateway, currency_code, currency_symbol)
  values (v_uid, v_uid, p_company_name, 'free', coalesce(p_country,'OTHER'), v_gateway, v_currency_code, v_currency_symbol);

  insert into public.users (id, company_id, name, email, role, permissions, active)
  values (v_uid, v_uid, p_owner_name, p_owner_email, 'owner', '{}'::jsonb, true);

  insert into public.subscriptions (company_id, status, plan, trial_ends_at, payment_gateway, currency_code)
  values (v_uid, 'trial', 'trial', now() + interval '14 days', v_gateway, v_currency_code);

  return v_uid;
end;
$$;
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
begin
  if p_days is distinct from 30 or p_amount_cents is distinct from 8000 or p_currency is distinct from 'PEN' then
    raise exception 'Se requiere el plan de S/ 80 por 30 días.' using errcode = '22023';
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

  insert into public.subscriptions
    (company_id, status, plan, paid_until, last_payment_at, last_charge_id, payment_gateway, currency_code, updated_at)
  values
    (p_company, 'active', 'monthly', v_new, now(), p_charge_id, p_gateway, p_currency, now())
  on conflict (company_id) do update set
    status          = 'active',
    plan            = 'monthly',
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
revoke all on function public.apply_subscription_payment(uuid,text,text,integer,text,integer,uuid) from public,anon,authenticated;
grant execute on function public.apply_subscription_payment(uuid,text,text,integer,text,integer,uuid) to service_role;
notify pgrst,'reload schema';
commit;
