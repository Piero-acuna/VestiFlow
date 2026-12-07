-- ═══════════════════════════════════════════════════════════════════════════
-- 0038_receipt_numbers.sql — NÚMERO DE COMPROBANTE GUARDADO (hallazgo B-6)
--
-- PROBLEMA: el número de comprobante se pedía al contador cada vez que se
-- imprimía (next_invoice_number) y nunca se guardaba. Reimprimir una venta
-- consumía un número nuevo: la misma venta podía tener varios números, la
-- numeración tenía saltos, y una venta de 3 prendas (3 filas en `transactions`,
-- una por línea del carrito) se reimprimía como 3 recibos sueltos.
--
-- SOLUCIÓN:
--   · receipt_numbers: un número por RECIBO, compartido por todas sus líneas.
--   · assign_receipt_number(): asigna el número UNA sola vez (atómico, con
--     candado por empresa+tipo) y, si ya existe, devuelve el mismo número y el
--     grupo completo de líneas (para reimprimir el recibo entero).
--   · Sin saltos: el contador solo avanza cuando de verdad se asigna.
--   · Permisos = los mismos que ya dan acceso a ver ese movimiento (RLS).
-- Las ventas ANTERIORES a esta migración no tienen número guardado: el primer
-- reimpreso les asigna uno (no se puede recuperar el que se entregó entonces).
-- ═══════════════════════════════════════════════════════════════════════════
create table if not exists public.receipt_numbers (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  source_type  text not null check (source_type in ('transaction','supplier_sale')),
  source_id    uuid not null,
  number       integer not null check (number > 0),
  created_by   text,
  created_at   timestamptz not null default now(),
  unique (company_id, source_type, source_id)
);
create index if not exists receipt_numbers_number_idx
  on public.receipt_numbers(company_id, source_type, number);

alter table public.receipt_numbers enable row level security;
drop policy if exists receipt_numbers_select on public.receipt_numbers;
create policy receipt_numbers_select on public.receipt_numbers
  for select using (
    public.has_perm(company_id,'ver_metricas_financieras')
    or public.has_perm(company_id,'registrar_ventas')
    or public.has_perm(company_id,'registrar_compras')
    or public.has_perm(company_id,'ver_proveedores')
    or public.has_perm(company_id,'gestionar_proveedores')
  );
-- Solo lectura desde el cliente: TODA escritura pasa por assign_receipt_number().
revoke insert, update, delete on public.receipt_numbers from anon, authenticated;

create or replace function public.assign_receipt_number(
  p_company     uuid,
  p_source_type text,
  p_source_ids  uuid[],
  p_user_name   text default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_n int;
  v_found int;
  v_ids uuid[];
  v_numbers int[];
  v_with int;
  v_number int;
  v_is_copy boolean;
  v_group uuid[];
  r record;
begin
  if p_source_type not in ('transaction','supplier_sale') then
    raise exception 'Tipo de comprobante inválido.';
  end if;
  if p_source_ids is null or coalesce(array_length(p_source_ids,1),0) = 0 then
    raise exception 'Indica al menos un movimiento para el comprobante.';
  end if;
  select array_agg(distinct x) into v_ids from unnest(p_source_ids) x;
  v_n := array_length(v_ids,1);
  if v_n > 200 then raise exception 'Demasiadas líneas para un solo comprobante.'; end if;

  -- 1) Que existan, sean de la empresa, y que quien llama tenga el permiso que ya
  --    le permite ver ese movimiento (mismo criterio que la política de lectura).
  if p_source_type = 'transaction' then
    select count(*) into v_found from public.transactions where company_id = p_company and id = any(v_ids);
    if v_found <> v_n then raise exception 'El movimiento no existe.'; end if;
    for r in select distinct type from public.transactions where company_id = p_company and id = any(v_ids) loop
      if not (
        public.has_perm(p_company,'ver_metricas_financieras')
        or (r.type in ('venta','devolucion_cliente') and public.has_perm(p_company,'registrar_ventas'))
        or (r.type = 'compra' and public.has_perm(p_company,'registrar_compras'))
      ) then
        raise exception 'No autorizado.';
      end if;
      if r.type not in ('venta','compra','devolucion_cliente') then
        raise exception 'Ese movimiento no lleva comprobante.';
      end if;
    end loop;
  else
    if not (public.has_perm(p_company,'ver_proveedores') or public.has_perm(p_company,'gestionar_proveedores')) then
      raise exception 'No autorizado.';
    end if;
    select count(*) into v_found from public.supplier_sales where company_id = p_company and id = any(v_ids);
    if v_found <> v_n then raise exception 'El movimiento no existe.'; end if;
  end if;

  -- 2) Candado por empresa+tipo: dos impresiones simultáneas del mismo recibo
  --    no pueden asignar dos números distintos.
  perform pg_advisory_xact_lock(hashtextextended(p_company::text || '|' || p_source_type, 0));

  select array_agg(distinct number), count(*) into v_numbers, v_with
    from public.receipt_numbers
    where company_id = p_company and source_type = p_source_type and source_id = any(v_ids);

  if coalesce(array_length(v_numbers,1),0) > 1 then
    raise exception 'Esas líneas pertenecen a comprobantes distintos.';
  end if;

  if coalesce(array_length(v_numbers,1),0) = 1 then
    v_number := v_numbers[1];
    v_is_copy := true;
    if v_with < v_n then   -- carrito numerado a medias: se completa con el MISMO número
      insert into public.receipt_numbers (company_id, source_type, source_id, number, created_by)
        select p_company, p_source_type, x, v_number, p_user_name from unnest(v_ids) x
        on conflict (company_id, source_type, source_id) do nothing;
    end if;
  else
    insert into public.invoice_counters (company_id, value, updated_at)
      values (p_company, 1, now())
      on conflict (company_id) do update set value = public.invoice_counters.value + 1, updated_at = now()
      returning value into v_number;
    insert into public.receipt_numbers (company_id, source_type, source_id, number, created_by)
      select p_company, p_source_type, x, v_number, p_user_name from unnest(v_ids) x;
    v_is_copy := false;
  end if;

  select array_agg(source_id order by created_at, source_id) into v_group
    from public.receipt_numbers
    where company_id = p_company and source_type = p_source_type and number = v_number;

  return jsonb_build_object('number', v_number, 'is_copy', v_is_copy, 'source_ids', to_jsonb(v_group));
end;
$$;

revoke all on function public.assign_receipt_number(uuid, text, uuid[], text) from public, anon;
grant execute on function public.assign_receipt_number(uuid, text, uuid[], text) to authenticated;
