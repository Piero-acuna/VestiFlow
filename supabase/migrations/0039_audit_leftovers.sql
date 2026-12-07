-- ═══════════════════════════════════════════════════════════════════════════
-- 0039_audit_leftovers.sql — hallazgos abiertos de la auditoría
--
--  A-10  is_subscription_active(p_company) ya no revela el estado de la suscripción de
--        OTRA empresa a quien llama por la API (los triggers que la usan siempre
--        preguntan por la empresa de quien escribe, así que no cambia nada legítimo).
--  A-12  Anular un lote ya no deja el egreso sin rastro: antes de borrarlo se guarda una
--        copia completa en voided_transactions (constancia contable, solo lectura).
--  A-13  IDEMPOTENCIA en las operaciones que mueven dinero: record_sale,
--        record_garment_purchase, record_assorted_purchase, record_customer_return y
--        return_floor_to_supplier aceptan un p_request_id opcional. Si la misma operación
--        se envía dos veces (reintento tras un corte de red, doble clic) se devuelve el
--        resultado de la primera en vez de registrarla de nuevo. Sin p_request_id se
--        comportan exactamente como antes.
-- Las funciones se regeneran a partir de su definición vigente (solo se agrega el
-- parámetro y el bloque de idempotencia); los permisos y reglas no cambian.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── A-13: tabla de claves de idempotencia ──────────────────────────────────
create table if not exists public.idempotency_keys (
  company_id   uuid not null references public.companies(id) on delete cascade,
  request_id   uuid not null,
  fn           text not null,
  fingerprint  text not null,          -- huella de los datos: misma clave + otros datos = error
  result       jsonb not null,
  created_at   timestamptz not null default now(),
  primary key (company_id, request_id)
);
create index if not exists idempotency_keys_company_created_idx
  on public.idempotency_keys(company_id, created_at);
alter table public.idempotency_keys enable row level security;
revoke all on public.idempotency_keys from anon, authenticated;   -- solo las funciones la usan

-- ── A-12: constancia de egresos anulados ───────────────────────────────────
create table if not exists public.voided_transactions (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  original    jsonb not null,           -- la fila completa de transactions tal como estaba
  reason      text,
  voided_by   text,
  voided_at   timestamptz not null default now(),
  lot_id      uuid
);
create index if not exists voided_transactions_company_idx on public.voided_transactions(company_id, voided_at desc);
alter table public.voided_transactions enable row level security;
drop policy if exists voided_transactions_select on public.voided_transactions;
create policy voided_transactions_select on public.voided_transactions
  for select using (public.has_perm(company_id, 'ver_metricas_financieras'));
revoke insert, update, delete on public.voided_transactions from anon, authenticated;

-- ── A-10: no revelar la suscripción de otra empresa ────────────────────────
-- Quien llama por la API (rol authenticated/anon) solo puede preguntar por SU empresa;
-- para otra empresa responde false (indistinguible de "inactiva"). service_role y las
-- funciones internas no cambian. Los triggers de escritura preguntan por la empresa de
-- la fila escrita, que siempre es la del usuario.
create or replace function public.is_subscription_active(p_company uuid)
returns boolean
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select case
    when coalesce(current_setting('role', true), '') in ('authenticated', 'anon')
         and p_company is distinct from public.my_company_id()
      then false
    else exists (
      select 1 from public.subscriptions
      where company_id = p_company
        and (
          (status = 'trial'  and trial_ends_at is not null and trial_ends_at > now())
          or
          (status = 'active' and paid_until   is not null and paid_until   > now())
        )
    )
  end;
$$;

-- ── A-12: anular lote con constancia ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.cancel_assorted_lot(p_company uuid, p_lot_id uuid, p_reason text, p_user_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_lot public.assorted_lots%rowtype;
  v_orders integer; v_spent numeric;
begin
  if not public.has_perm(p_company,'eliminar_registros') then
    raise exception 'No autorizado: anular un lote requiere el permiso eliminar_registros.';
  end if;
  select * into v_lot from public.assorted_lots
    where id = p_lot_id and company_id = p_company for update;
  if not found then raise exception 'El lote no existe.'; end if;
  if v_lot.status = 'anulado' then return; end if;
  if v_lot.qty_classified > 0 then
    raise exception 'Este lote ya tiene % unidades clasificadas; no se puede anular.', v_lot.qty_classified;
  end if;

  -- A-12: antes de borrar el egreso se guarda una COPIA completa (constancia contable).
  insert into public.voided_transactions (company_id, original, reason, voided_by, lot_id)
    select p_company, to_jsonb(t), nullif(trim(coalesce(p_reason,'')), ''), p_user_name, p_lot_id
    from public.transactions t where t.lot_id = p_lot_id and t.company_id = p_company;
  delete from public.transactions where lot_id = p_lot_id and company_id = p_company;

  if v_lot.supplier_id is not null then
    select total_orders, total_spent into v_orders, v_spent
      from public.suppliers where id = v_lot.supplier_id and company_id = p_company for update;
    if found then
      update public.suppliers
         set total_orders = greatest(coalesce(v_orders,0) - 1, 0),
             total_spent  = greatest(coalesce(v_spent,0) - v_lot.total, 0), updated_at = now()
       where id = v_lot.supplier_id;
    end if;
  end if;

  update public.assorted_lots
     set status = 'anulado', cancelled_at = now(), cancelled_by = p_user_name,
         cancel_reason = nullif(trim(coalesce(p_reason,'')), ''), updated_at = now()
   where id = p_lot_id;
end;
$function$;

-- ── A-13: funciones con idempotencia (mismas reglas + p_request_id opcional) ──
drop function if exists public.record_garment_purchase(uuid,uuid,text,text,uuid,uuid,numeric,numeric,text,text,text,date,text);
CREATE OR REPLACE FUNCTION public.record_garment_purchase(p_company uuid, p_supplier_id uuid, p_supplier_name text, p_destination text, p_product_id uuid, p_location_id uuid, p_qty numeric, p_unit_cost numeric, p_payment_method text, p_note text, p_user_name text, p_client_date date DEFAULT NULL::date, p_client_time text DEFAULT NULL::text, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_idem_prev public.idempotency_keys%rowtype;
  v_idem_result jsonb;
  v_fp text := md5(concat_ws('|', p_supplier_id::text, p_supplier_name::text, p_destination::text, p_product_id::text, p_location_id::text, p_qty::text, p_unit_cost::text, p_payment_method::text, p_note::text));
  v_date  date := coalesce(p_client_date, current_date);
  v_time  text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
  v_total numeric(14,2);
  v_pay   text := coalesce(nullif(p_payment_method,''), 'Efectivo');
  v_name text; v_sku text; v_desc text;
  v_stock numeric; v_min numeric; v_cost numeric; v_new_stock numeric; v_new_cost numeric;
  v_loc_name text;
  v_orders integer; v_spent numeric;
  v_tx_id uuid;
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;

  -- Idempotencia (A-13): si esta misma operación (mismo request_id) ya se registró,
  -- se devuelve el resultado guardado en vez de volver a ejecutarla (reintento tras un
  -- corte de red, doble clic, etc.). El candado evita que dos envíos simultáneos con la
  -- misma clave se ejecuten a la vez. Si la clave existe con OTROS datos, se rechaza.
  if p_request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_company::text || ':' || p_request_id::text, 0));
    select * into v_idem_prev from public.idempotency_keys where company_id = p_company and request_id = p_request_id;
    if found then
      if v_idem_prev.fn <> 'record_garment_purchase' or v_idem_prev.fingerprint <> v_fp then
        raise exception 'Esta operación ya se registró con otros datos. Actualiza la pantalla e inténtalo de nuevo.';
      end if;
      return v_idem_prev.result;
    end if;
  end if;
  perform public._assert_supplier_in_company(p_company, p_supplier_id);
  if p_destination not in ('piso','almacen') then
    raise exception 'Destino inválido.';
  end if;
  if p_qty is null or p_qty <= 0 or p_qty <> trunc(p_qty) then
    raise exception 'La cantidad debe ser un entero mayor que cero.';
  end if;
  if p_unit_cost is null or p_unit_cost < 0 then
    raise exception 'El costo unitario no puede ser negativo.';
  end if;
  if v_pay not in ('Efectivo','Transferencia','Yape') then
    raise exception 'Método de pago inválido.';
  end if;

  v_total := round(p_qty * p_unit_cost, 2);

  if p_destination = 'piso' then
    select name, sku, description, stock, min_stock, cost
      into v_name, v_sku, v_desc, v_stock, v_min, v_cost
      from public.products where id = p_product_id and company_id = p_company for update;
    if not found then raise exception 'La prenda ya no existe en el piso de venta.'; end if;

    v_new_stock := v_stock + p_qty;
    v_new_cost  := case when v_stock > 0 and coalesce(v_cost,0) > 0
                        then round((v_stock * v_cost + p_qty * p_unit_cost) / v_new_stock, 2)
                        else p_unit_cost end;

    update public.products
       set stock = v_new_stock, cost = v_new_cost,
           status = public._stock_status(v_new_stock, v_min), updated_at = now()
     where id = p_product_id;

    insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
      values (p_company, p_product_id, v_date, 'Compra', p_qty, p_user_name, p_note);

    insert into public.transactions (
      company_id, type, date, time, product, sku, description, qty, unit_cost, total,
      supplier, supplier_id, note, created_by, payment_method
    ) values (
      p_company, 'compra', v_date, v_time, v_name, v_sku, coalesce(v_desc,''), p_qty, p_unit_cost, v_total,
      p_supplier_name, p_supplier_id, coalesce(p_note,''), p_user_name, v_pay
    ) returning id into v_tx_id;
  else
    if p_location_id is null then raise exception 'Elige la ubicación de almacén.'; end if;
    select name into v_loc_name from public.warehouse_locations
      where id = p_location_id and company_id = p_company;
    if not found then raise exception 'La ubicación de almacén no existe.'; end if;

    select name, sku, description, cost
      into v_name, v_sku, v_desc, v_cost
      from public.warehouse_products where id = p_product_id and company_id = p_company for update;
    if not found then raise exception 'La prenda ya no existe en el almacén.'; end if;

    select coalesce(sum(qty),0) into v_stock
      from public.warehouse_stock where company_id = p_company and product_id = p_product_id;
    v_new_cost := case when v_stock > 0 and coalesce(v_cost,0) > 0
                       then round((v_stock * v_cost + p_qty * p_unit_cost) / (v_stock + p_qty), 2)
                       else p_unit_cost end;
    update public.warehouse_products set cost = v_new_cost, updated_at = now() where id = p_product_id;

    insert into public.transactions (
      company_id, type, target, date, time, product, sku, description, qty,
      unit_cost, total, supplier, supplier_id, location_id, location_name, note, created_by, payment_method
    ) values (
      p_company, 'compra', 'almacen', v_date, v_time, v_name, v_sku, coalesce(v_desc,''), p_qty,
      p_unit_cost, v_total, p_supplier_name, p_supplier_id, p_location_id, v_loc_name, coalesce(p_note,''), p_user_name, v_pay
    ) returning id into v_tx_id;

    perform public.add_warehouse_movement(
      p_company => p_company, p_type => 'entrada',
      p_product_id => p_product_id, p_product_name => v_name, p_sku => v_sku,
      p_qty => p_qty, p_to_location_id => p_location_id, p_to_location_name => v_loc_name,
      p_reason => 'Compra a proveedor: ' || coalesce(p_supplier_name,''),
      p_user_name => p_user_name, p_pack_name => 'Prenda', p_pack_qty => 1,
      p_client_date => v_date, p_client_time => v_time
    );
  end if;

  if p_supplier_id is not null then
    select total_orders, total_spent into v_orders, v_spent
      from public.suppliers where id = p_supplier_id and company_id = p_company for update;
    if found then
      update public.suppliers
         set total_orders = coalesce(v_orders,0) + 1, total_spent = coalesce(v_spent,0) + v_total,
             last_order = v_date::text, updated_at = now()
       where id = p_supplier_id;
    end if;
  end if;

  v_idem_result := to_jsonb(jsonb_build_object('transaction_id', v_tx_id, 'total', v_total, 'new_cost', v_new_cost, 'name', v_name));
  if p_request_id is not null then
    delete from public.idempotency_keys where company_id = p_company and created_at < now() - interval '7 days';
    insert into public.idempotency_keys (company_id, request_id, fn, fingerprint, result)
      values (p_company, p_request_id, 'record_garment_purchase', v_fp, v_idem_result);
  end if;
  return jsonb_build_object('transaction_id', v_tx_id, 'total', v_total, 'new_cost', v_new_cost, 'name', v_name);
end;
$function$;

drop function if exists public.record_assorted_purchase(uuid,uuid,text,text,numeric,numeric,text,text,text,date,text);
CREATE OR REPLACE FUNCTION public.record_assorted_purchase(p_company uuid, p_supplier_id uuid, p_supplier_name text, p_description text, p_qty numeric, p_unit_cost numeric, p_payment_method text, p_note text, p_user_name text, p_client_date date DEFAULT NULL::date, p_client_time text DEFAULT NULL::text, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_idem_prev public.idempotency_keys%rowtype;
  v_idem_result jsonb;
  v_fp text := md5(concat_ws('|', p_supplier_id::text, p_supplier_name::text, p_description::text, p_qty::text, p_unit_cost::text, p_payment_method::text, p_note::text));
  v_date  date := coalesce(p_client_date, current_date);
  v_time  text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
  v_pay   text := coalesce(nullif(p_payment_method,''), 'Efectivo');
  v_total numeric(14,2);
  v_lot_id uuid; v_tx_id uuid;
  v_orders integer; v_spent numeric;
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;

  -- Idempotencia (A-13): si esta misma operación (mismo request_id) ya se registró,
  -- se devuelve el resultado guardado en vez de volver a ejecutarla (reintento tras un
  -- corte de red, doble clic, etc.). El candado evita que dos envíos simultáneos con la
  -- misma clave se ejecuten a la vez. Si la clave existe con OTROS datos, se rechaza.
  if p_request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_company::text || ':' || p_request_id::text, 0));
    select * into v_idem_prev from public.idempotency_keys where company_id = p_company and request_id = p_request_id;
    if found then
      if v_idem_prev.fn <> 'record_assorted_purchase' or v_idem_prev.fingerprint <> v_fp then
        raise exception 'Esta operación ya se registró con otros datos. Actualiza la pantalla e inténtalo de nuevo.';
      end if;
      return v_idem_prev.result;
    end if;
  end if;
  perform public._assert_supplier_in_company(p_company, p_supplier_id);
  if coalesce(trim(p_description),'') = '' then
    raise exception 'Describe qué compraste (ej. fardo de polos surtido).';
  end if;
  if p_qty is null or p_qty <= 0 or p_qty <> trunc(p_qty) then
    raise exception 'La cantidad total debe ser un entero mayor que cero.';
  end if;
  if p_unit_cost is null or p_unit_cost < 0 then
    raise exception 'El costo unitario no puede ser negativo.';
  end if;
  if v_pay not in ('Efectivo','Transferencia','Yape') then
    raise exception 'Método de pago inválido.';
  end if;

  v_total := round(p_qty * p_unit_cost, 2);

  insert into public.assorted_lots (
    company_id, description, supplier_id, supplier_name, qty_total, unit_cost, total,
    payment_method, note, created_by, date
  ) values (
    p_company, trim(p_description), p_supplier_id, p_supplier_name, p_qty::integer, p_unit_cost, v_total,
    v_pay, p_note, p_user_name, v_date
  ) returning id into v_lot_id;

  -- El egreso se registra YA (la plata salió). target='lote' lo distingue de
  -- compras a almacén; sin product_id porque todavía no hay prenda concreta.
  insert into public.transactions (
    company_id, type, target, date, time, product, description, qty, unit_cost, total,
    supplier, supplier_id, note, created_by, payment_method, lot_id
  ) values (
    p_company, 'compra', 'lote', v_date, v_time, 'Lote surtido: ' || trim(p_description), '', p_qty,
    p_unit_cost, v_total, p_supplier_name, p_supplier_id, coalesce(p_note,''), p_user_name, v_pay, v_lot_id
 
  ) returning id into v_tx_id;

  if p_supplier_id is not null then
    select total_orders, total_spent into v_orders, v_spent
      from public.suppliers where id = p_supplier_id and company_id = p_company for update;
    if found then
      update public.suppliers
         set total_orders = coalesce(v_orders,0) + 1, total_spent = coalesce(v_spent,0) + v_total,
             last_order = v_date::text, updated_at = now()
       where id = p_supplier_id;
    end if;
  end if;

  v_idem_result := to_jsonb(jsonb_build_object('lot_id', v_lot_id, 'transaction_id', v_tx_id, 'total', v_total));
  if p_request_id is not null then
    delete from public.idempotency_keys where company_id = p_company and created_at < now() - interval '7 days';
    insert into public.idempotency_keys (company_id, request_id, fn, fingerprint, result)
      values (p_company, p_request_id, 'record_assorted_purchase', v_fp, v_idem_result);
  end if;
  return jsonb_build_object('lot_id', v_lot_id, 'transaction_id', v_tx_id, 'total', v_total);
end;
$function$;

drop function if exists public.record_customer_return(uuid,uuid,numeric,boolean,text,text,text,date,text);
CREATE OR REPLACE FUNCTION public.record_customer_return(p_company uuid, p_transaction_id uuid, p_qty numeric, p_restock boolean, p_refund_method text, p_reason text, p_user_name text, p_client_date date DEFAULT NULL::date, p_client_time text DEFAULT NULL::text, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_idem_prev public.idempotency_keys%rowtype;
  v_idem_result jsonb;
  v_fp text := md5(concat_ws('|', p_transaction_id::text, p_qty::text, p_restock::text, p_refund_method::text, p_reason::text));
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
  v_method text := coalesce(nullif(p_refund_method,''), 'Efectivo');
  v_tx public.transactions%rowtype;
  v_refund numeric(14,2);
  v_product_id uuid;
  v_matches int;
  v_stock numeric; v_min numeric; v_new numeric;
  v_ret_id uuid;
  v_restocked boolean := false;
begin
  if not public.has_perm(p_company,'eliminar_registros') then
    raise exception 'No autorizado: registrar una devolución requiere el permiso eliminar_registros.';
  end if;

  -- Idempotencia (A-13): si esta misma operación (mismo request_id) ya se registró,
  -- se devuelve el resultado guardado en vez de volver a ejecutarla (reintento tras un
  -- corte de red, doble clic, etc.). El candado evita que dos envíos simultáneos con la
  -- misma clave se ejecuten a la vez. Si la clave existe con OTROS datos, se rechaza.
  if p_request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_company::text || ':' || p_request_id::text, 0));
    select * into v_idem_prev from public.idempotency_keys where company_id = p_company and request_id = p_request_id;
    if found then
      if v_idem_prev.fn <> 'record_customer_return' or v_idem_prev.fingerprint <> v_fp then
        raise exception 'Esta operación ya se registró con otros datos. Actualiza la pantalla e inténtalo de nuevo.';
      end if;
      return v_idem_prev.result;
    end if;
  end if;
  if p_qty is null or p_qty <= 0 or p_qty <> trunc(p_qty) then
    raise exception 'La cantidad a devolver debe ser un entero mayor que cero.';
  end if;
  if v_method not in ('Efectivo','Transferencia','Yape') then
    raise exception 'Método de devolución inválido.';
  end if;

  select * into v_tx from public.transactions
    where id = p_transaction_id and company_id = p_company for update;
  if not found then raise exception 'La venta no existe.'; end if;
  if v_tx.type <> 'venta' then raise exception 'Solo se pueden devolver ventas.'; end if;
  if p_qty > v_tx.qty - v_tx.returned_qty then
    raise exception 'Solo quedan % unidades por devolver de esta venta (intentaste %).', v_tx.qty - v_tx.returned_qty, p_qty;
  end if;

  -- Reembolso proporcional y EXACTO: lo acumulado devuelto nunca excede el total.
  v_refund := round(v_tx.total * (v_tx.returned_qty + p_qty) / v_tx.qty, 2)
            - round(v_tx.total * v_tx.returned_qty / v_tx.qty, 2);

  if p_restock then
    v_product_id := v_tx.product_id;
    if v_product_id is null then
      -- Ventas anteriores a esta migración no guardaron product_id: se busca por SKU
      -- y solo se repone si hay UNA sola prenda con ese SKU (nunca se adivina).
      select count(*), (array_agg(id))[1] into v_matches, v_product_id
        from public.products where company_id = p_company and sku = v_tx.sku and coalesce(v_tx.sku,'') <> '';
      if v_matches <> 1 then v_product_id := null; end if;
    end if;
    if v_product_id is null then
      raise exception 'No se pudo identificar la prenda para reponer su stock. Registra la devolución sin reponer y ajusta el stock a mano.';
    end if;
    select stock, min_stock into v_stock, v_min
      from public.products where id = v_product_id and company_id = p_company for update;
    if not found then
      raise exception 'La prenda ya no existe en el catálogo; registra la devolución sin reponer stock.';
    end if;
    v_new := v_stock + p_qty;
    update public.products
       set stock = v_new, status = public._stock_status(v_new, v_min), updated_at = now()
     where id = v_product_id;
    insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
      values (p_company, v_product_id, v_date, 'Devolución de cliente', p_qty, p_user_name, nullif(trim(coalesce(p_reason,'')),''));
    v_restocked := true;
  end if;

  insert into public.transactions (
    company_id, type, date, time, product, sku, description, qty, unit_price, total,
    client, note, created_by, payment_method, product_id, ref_transaction_id
  ) values (
    p_company, 'devolucion_cliente', v_date, v_time, v_tx.product, v_tx.sku, coalesce(v_tx.description,''), p_qty,
    v_tx.unit_price, v_refund, v_tx.client,
    trim(both ' ' from coalesce(nullif(trim(coalesce(p_reason,'')),''), 'Devolución') || case when v_restocked then '' else ' (sin reponer stock)' end),
    p_user_name, v_method, v_tx.product_id, v_tx.id
  ) returning id into v_ret_id;

  update public.transactions set returned_qty = returned_qty + p_qty where id = v_tx.id;

  v_idem_result := to_jsonb(jsonb_build_object('transaction_id', v_ret_id, 'refund', v_refund, 'restocked', v_restocked));
  if p_request_id is not null then
    delete from public.idempotency_keys where company_id = p_company and created_at < now() - interval '7 days';
    insert into public.idempotency_keys (company_id, request_id, fn, fingerprint, result)
      values (p_company, p_request_id, 'record_customer_return', v_fp, v_idem_result);
  end if;
  return jsonb_build_object('transaction_id', v_ret_id, 'refund', v_refund, 'restocked', v_restocked);
end;
$function$;

drop function if exists public.return_floor_to_supplier(uuid,uuid,numeric,numeric,uuid,text,text,text,text,date);
CREATE OR REPLACE FUNCTION public.return_floor_to_supplier(p_company uuid, p_product_id uuid, p_qty numeric, p_unit_price numeric, p_supplier_id uuid, p_supplier_name text, p_note text, p_user_name text, p_status text DEFAULT 'Entregado'::text, p_client_date date DEFAULT NULL::date, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_idem_prev public.idempotency_keys%rowtype;
  v_idem_result jsonb;
  v_fp text := md5(concat_ws('|', p_product_id::text, p_qty::text, p_unit_price::text, p_supplier_id::text, p_supplier_name::text, p_note::text, p_status::text));
  v_date date := coalesce(p_client_date, current_date);
  v_status text := coalesce(nullif(p_status,''), 'Entregado');
  v_name text; v_sku text; v_desc text; v_stock numeric; v_min numeric; v_new numeric;
  v_sale_id uuid;
begin
  if not public.has_perm(p_company,'gestionar_proveedores') then
    raise exception 'No autorizado.';
  end if;

  -- Idempotencia (A-13): si esta misma operación (mismo request_id) ya se registró,
  -- se devuelve el resultado guardado en vez de volver a ejecutarla (reintento tras un
  -- corte de red, doble clic, etc.). El candado evita que dos envíos simultáneos con la
  -- misma clave se ejecuten a la vez. Si la clave existe con OTROS datos, se rechaza.
  if p_request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_company::text || ':' || p_request_id::text, 0));
    select * into v_idem_prev from public.idempotency_keys where company_id = p_company and request_id = p_request_id;
    if found then
      if v_idem_prev.fn <> 'return_floor_to_supplier' or v_idem_prev.fingerprint <> v_fp then
        raise exception 'Esta operación ya se registró con otros datos. Actualiza la pantalla e inténtalo de nuevo.';
      end if;
      return (v_idem_prev.result #>> '{}')::uuid;
    end if;
  end if;
  perform public._assert_supplier_in_company(p_company, p_supplier_id);
  if v_status not in ('Entregado','Pendiente') then
    raise exception 'Estado inválido.';
  end if;
  if p_qty is null or p_qty <= 0 or p_qty <> trunc(p_qty) then
    raise exception 'La cantidad debe ser un entero mayor que cero.';
  end if;
  if p_unit_price is null or p_unit_price < 0 then
    raise exception 'El monto por prenda no puede ser negativo.';
  end if;

  select name, sku, description, stock, min_stock into v_name, v_sku, v_desc, v_stock, v_min
    from public.products where id = p_product_id and company_id = p_company for update;
  if not found then raise exception 'La prenda ya no existe en el piso de venta.'; end if;
  if v_stock < p_qty then
    raise exception 'Solo hay % prendas en el piso de venta (intentaste devolver %).', v_stock, p_qty;
  end if;

  v_new := v_stock - p_qty;
  update public.products
     set stock = v_new, status = public._stock_status(v_new, v_min), updated_at = now()
   where id = p_product_id;

  insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
    values (p_company, p_product_id, v_date, 'Devolución a proveedor', p_qty, p_user_name, p_supplier_name);

  insert into public.supplier_sales (
    company_id, supplier, supplier_id, product, description, sku, qty, pack_name, pack_qty,
    unit_price, total, status, note, product_id, date
  ) values (
    p_company, p_supplier_name, p_supplier_id, v_name, coalesce(v_desc,''), coalesce(v_sku,''), p_qty, 'Prenda', 1,
    p_unit_price, round(p_qty * p_unit_price, 2), v_status, coalesce(p_note,''), p_product_id, v_date
  ) returning id into v_sale_id;

  v_idem_result := to_jsonb(v_sale_id);
  if p_request_id is not null then
    delete from public.idempotency_keys where company_id = p_company and created_at < now() - interval '7 days';
    insert into public.idempotency_keys (company_id, request_id, fn, fingerprint, result)
      values (p_company, p_request_id, 'return_floor_to_supplier', v_fp, v_idem_result);
  end if;
  return v_sale_id;
end;
$function$;

drop function if exists public.record_sale(uuid,jsonb,text,text,text,date);
CREATE OR REPLACE FUNCTION public.record_sale(p_company uuid, p_cart jsonb, p_user_name text, p_client_name text DEFAULT 'Cliente'::text, p_payment_method text DEFAULT 'Efectivo'::text, p_client_date date DEFAULT NULL::date, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_idem_prev public.idempotency_keys%rowtype;
  v_idem_result jsonb;
  v_fp text := md5(concat_ws('|', p_cart::text, p_client_name::text, p_payment_method::text));
  v_item jsonb;
  v_presentation jsonb;
  v_presentations jsonb;
  v_product_id uuid;
  v_presentation_id text;
  v_item_name text;
  v_item_qty numeric;      -- lo que manda el carrito: cantidad de la PRESENTACIÓN elegida (ej. "2" Packs)
  v_multiplier numeric;    -- unidades base que representa 1 de esa presentación
  v_units numeric;         -- unidades REALES a descontar de stock = v_item_qty * v_multiplier
  v_pack_qty numeric;
  v_pack_price numeric;
  v_pack_name text;
  v_price numeric; v_description text; v_stock numeric; v_min_stock numeric; v_new_stock numeric;
  v_unit_price numeric; v_line_total numeric;
  v_tx_ids uuid[] := '{}';
  v_tx_id uuid;
  v_date date := coalesce(p_client_date, current_date);
begin
  if not public.has_perm(p_company,'registrar_ventas') then
    raise exception 'No autorizado.';
  end if;

  -- Idempotencia (A-13): si esta misma operación (mismo request_id) ya se registró,
  -- se devuelve el resultado guardado en vez de volver a ejecutarla (reintento tras un
  -- corte de red, doble clic, etc.). El candado evita que dos envíos simultáneos con la
  -- misma clave se ejecuten a la vez. Si la clave existe con OTROS datos, se rechaza.
  if p_request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_company::text || ':' || p_request_id::text, 0));
    select * into v_idem_prev from public.idempotency_keys where company_id = p_company and request_id = p_request_id;
    if found then
      if v_idem_prev.fn <> 'record_sale' or v_idem_prev.fingerprint <> v_fp then
        raise exception 'Esta operación ya se registró con otros datos. Actualiza la pantalla e inténtalo de nuevo.';
      end if;
      return v_idem_prev.result;
    end if;
  end if;
  if jsonb_typeof(p_cart) <> 'array' or jsonb_array_length(p_cart) = 0 then
    raise exception 'El carrito está vacío.';
  end if;

  perform 1 from public.products
    where company_id = p_company
      and id in (select (elem->>'id')::uuid from jsonb_array_elements(p_cart) elem)
    order by id
    for update;

  -- ── Paso 1: validar stock de TODO el carrito antes de tocar nada — ya en
  --    unidades reales (cantidad de la presentación × su multiplicador). ──
  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id      := (v_item->>'id')::uuid;
    v_item_qty        := (v_item->>'qty')::numeric;
    v_presentation_id := nullif(v_item->>'presentationId', '');

    select stock, presentations, pack_qty into v_stock, v_presentations, v_pack_qty
      from public.products where id = v_product_id and company_id = p_company;
    if not found then
      raise exception 'El producto "%" ya no existe.', coalesce(v_item->>'name','');
    end if;

    v_multiplier := 1;
    if v_presentation_id = 'legacy_pack' then
      v_multiplier := greatest(coalesce(v_pack_qty, 1), 1);
    elsif v_presentation_id is not null then
      select elem into v_presentation
        from jsonb_array_elements(coalesce(v_presentations, '[]'::jsonb)) elem
        where elem->>'id' = v_presentation_id
        limit 1;
      if v_presentation is not null then
        v_multiplier := coalesce((v_presentation->>'multiplier')::numeric, 1);
        if v_multiplier <= 0 then v_multiplier := 1; end if;
      end if;
    end if;

    v_units := v_item_qty * v_multiplier;
    if v_stock < v_units then
      raise exception 'Stock insuficiente para "%": quedan % unidades, se intentó vender %.', v_item->>'name', v_stock, v_units;
    end if;
  end loop;

  -- ── Paso 2: aplicar la venta — unidades a descontar y precio SIEMPRE
  --    recalculados acá adentro contra products.presentations / pack_qty /
  --    price, nunca contra lo que mande el carrito. ─────────────────────
  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id      := (v_item->>'id')::uuid;
    v_item_name       := v_item->>'name';
    v_item_qty        := (v_item->>'qty')::numeric;
    v_presentation_id := nullif(v_item->>'presentationId', '');

    select price, description, stock, min_stock, presentations, pack_qty
      into v_price, v_description, v_stock, v_min_stock, v_presentations, v_pack_qty
      from public.products where id = v_product_id and company_id = p_company;

    v_multiplier := 1;
    v_pack_price := null;
    v_pack_name  := '';
    if v_presentation_id = 'legacy_pack' then
      v_multiplier := greatest(coalesce(v_pack_qty, 1), 1);
      v_pack_price := v_price * v_multiplier;   -- sin descuento por volumen propio: precio unitario × pack_qty real
      v_pack_name  := 'Empaque';
    elsif v_presentation_id is not null then
      select elem into v_presentation
        from jsonb_array_elements(coalesce(v_presentations, '[]'::jsonb)) elem
        where elem->>'id' = v_presentation_id
        limit 1;
      if v_presentation is not null then
        v_multiplier := coalesce((v_presentation->>'multiplier')::numeric, 1);
        if v_multiplier <= 0 then v_multiplier := 1; end if;
        v_pack_price := (v_presentation->>'price')::numeric;
        v_pack_name  := coalesce(v_presentation->>'name', '');
      end if;
      -- si no matchea nada (id viejo/inválido), cae al comportamiento base
      -- de abajo: multiplicador 1, precio = products.price.
    end if;

    v_units      := v_item_qty * v_multiplier;
    -- Total SIEMPRE calculado directo desde el precio de la presentación
    -- (nunca desde un unit_price ya redondeado) para no arrastrar error de
    -- redondeo; unit_price es solo informativo/columna histórica.
    v_line_total := coalesce(v_pack_price, v_price) * v_item_qty;
    v_unit_price := case when v_units > 0 then round(v_line_total / v_units, 2) else coalesce(v_pack_price, v_price) end;

    v_new_stock := v_stock - v_units;

    insert into public.transactions (
      company_id, type, date, product, sku, description, qty, unit_price, total, client, note, created_by,
      pack_mode, pack_qty, pack_name, base_unit_name, payment_method, product_id
    ) values (
      p_company, 'venta', v_date, v_item_name, v_item->>'sku', coalesce(v_description,''), v_units,
      v_unit_price, v_line_total, coalesce(p_client_name,'Cliente'), '', p_user_name,
      (v_multiplier <> 1), case when v_multiplier <> 1 then v_multiplier else 0 end,
      case when v_multiplier <> 1 then v_pack_name else '' end, coalesce(v_item->>'baseUnitName',''),
      coalesce(p_payment_method,'Efectivo'), v_product_id
    ) returning id into v_tx_id;

    v_tx_ids := v_tx_ids || v_tx_id;

    update public.products
      set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
      where id = v_product_id;

    insert into public.product_history (company_id, product_id, date, action, qty, user_name)
      values (p_company, v_product_id, v_date, 'Venta', v_units, p_user_name);
  end loop;

  v_idem_result := to_jsonb(to_jsonb(v_tx_ids));
  if p_request_id is not null then
    delete from public.idempotency_keys where company_id = p_company and created_at < now() - interval '7 days';
    insert into public.idempotency_keys (company_id, request_id, fn, fingerprint, result)
      values (p_company, p_request_id, 'record_sale', v_fp, v_idem_result);
  end if;
  return to_jsonb(v_tx_ids);
end;
$function$;

-- ── Permisos de las firmas nuevas (iguales a las anteriores) ──
revoke all on function public.record_garment_purchase(uuid,uuid,text,text,uuid,uuid,numeric,numeric,text,text,text,date,text,uuid) from public, anon;
grant execute on function public.record_garment_purchase(uuid,uuid,text,text,uuid,uuid,numeric,numeric,text,text,text,date,text,uuid) to authenticated;
revoke all on function public.record_assorted_purchase(uuid,uuid,text,text,numeric,numeric,text,text,text,date,text,uuid) from public, anon;
grant execute on function public.record_assorted_purchase(uuid,uuid,text,text,numeric,numeric,text,text,text,date,text,uuid) to authenticated;
revoke all on function public.record_customer_return(uuid,uuid,numeric,boolean,text,text,text,date,text,uuid) from public, anon;
grant execute on function public.record_customer_return(uuid,uuid,numeric,boolean,text,text,text,date,text,uuid) to authenticated;
revoke all on function public.return_floor_to_supplier(uuid,uuid,numeric,numeric,uuid,text,text,text,text,date,uuid) from public, anon;
grant execute on function public.return_floor_to_supplier(uuid,uuid,numeric,numeric,uuid,text,text,text,text,date,uuid) to authenticated;
revoke all on function public.record_sale(uuid,jsonb,text,text,text,date,uuid) from public, anon;
grant execute on function public.record_sale(uuid,jsonb,text,text,text,date,uuid) to authenticated;
