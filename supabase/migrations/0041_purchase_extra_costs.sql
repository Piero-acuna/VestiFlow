-- ─────────────────────────────────────────────────────────────────────────────
-- 0041_purchase_extra_costs.sql
-- Viáticos / Envío en las compras a proveedores (Proveedores → Compra).
--
--   · "Viáticos"        → cuando vas a comprar presencialmente (pasajes, comida…).
--   · "Envío / Delivery" → cuando pides por internet y pagas el flete.
--
-- Es OPCIONAL. Se guarda en la propia compra (transactions.extra_cost /
-- extra_cost_type) y SE SUMA a transactions.total, así que aparece en
-- "Últimas compras", en Movimientos (egresos), en el gasto acumulado del
-- proveedor y en el comprobante. NO modifica el costo unitario ni el costo
-- promedio de la prenda (solo es un gasto de la compra).
-- Las dos funciones ganan p_extra_cost / p_extra_type (con default → las
-- llamadas viejas siguen funcionando).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.transactions
  add column if not exists extra_cost      numeric(14,2) not null default 0,
  add column if not exists extra_cost_type text;

alter table public.transactions drop constraint if exists transactions_extra_cost_chk;
alter table public.transactions add  constraint transactions_extra_cost_chk
  check (extra_cost >= 0
         and (extra_cost_type is null or extra_cost_type in ('viaticos','envio'))
         and (extra_cost = 0 or extra_cost_type is not null));

drop function if exists public.record_garment_purchase(uuid,uuid,text,text,uuid,uuid,numeric,numeric,text,text,text,date,text,uuid);
CREATE OR REPLACE FUNCTION public.record_garment_purchase(p_company uuid, p_supplier_id uuid, p_supplier_name text, p_destination text, p_product_id uuid, p_location_id uuid, p_qty numeric, p_unit_cost numeric, p_payment_method text, p_note text, p_user_name text, p_client_date date DEFAULT NULL::date, p_client_time text DEFAULT NULL::text, p_request_id uuid DEFAULT NULL::uuid, p_extra_cost numeric DEFAULT 0, p_extra_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_idem_prev public.idempotency_keys%rowtype;
  v_idem_result jsonb;
  v_fp text := md5(concat_ws('|', p_supplier_id::text, p_supplier_name::text, p_destination::text, p_product_id::text, p_location_id::text, p_qty::text, p_unit_cost::text, p_payment_method::text, p_note::text, p_extra_cost::text, p_extra_type::text));
  v_date  date := coalesce(p_client_date, current_date);
  v_time  text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
  v_total numeric(14,2);
  v_extra numeric(14,2) := round(coalesce(p_extra_cost, 0), 2);
  v_extra_type text := nullif(btrim(coalesce(p_extra_type, '')), '');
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
  -- Costo extra opcional: viáticos (compra presencial) o envío/delivery (compra por internet).
  if v_extra < 0 then
    raise exception 'El monto de viáticos o envío no puede ser negativo.';
  end if;
  if v_extra > 0 and v_extra_type is distinct from 'viaticos' and v_extra_type is distinct from 'envio' then
    raise exception 'Elige si el costo extra es viáticos o envío.';
  end if;
  if v_extra = 0 then v_extra_type := null; end if;

  v_total := round(p_qty * p_unit_cost, 2) + v_extra;   -- incluye viáticos/envío (el costo unitario NO cambia)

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
      supplier, supplier_id, note, created_by, payment_method, extra_cost, extra_cost_type
    ) values (
      p_company, 'compra', v_date, v_time, v_name, v_sku, coalesce(v_desc,''), p_qty, p_unit_cost, v_total,
      p_supplier_name, p_supplier_id, coalesce(p_note,''), p_user_name, v_pay, v_extra, v_extra_type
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
      unit_cost, total, supplier, supplier_id, location_id, location_name, note, created_by, payment_method, extra_cost, extra_cost_type
    ) values (
      p_company, 'compra', 'almacen', v_date, v_time, v_name, v_sku, coalesce(v_desc,''), p_qty,
      p_unit_cost, v_total, p_supplier_name, p_supplier_id, p_location_id, v_loc_name, coalesce(p_note,''), p_user_name, v_pay, v_extra, v_extra_type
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

  v_idem_result := to_jsonb(jsonb_build_object('transaction_id', v_tx_id, 'total', v_total, 'new_cost', v_new_cost, 'name', v_name, 'extra_cost', v_extra));
  if p_request_id is not null then
    delete from public.idempotency_keys where company_id = p_company and created_at < now() - interval '7 days';
    insert into public.idempotency_keys (company_id, request_id, fn, fingerprint, result)
      values (p_company, p_request_id, 'record_garment_purchase', v_fp, v_idem_result);
  end if;
  return jsonb_build_object('transaction_id', v_tx_id, 'total', v_total, 'new_cost', v_new_cost, 'name', v_name, 'extra_cost', v_extra);
end;
$function$;

drop function if exists public.record_assorted_purchase(uuid,uuid,text,text,numeric,numeric,text,text,text,date,text,uuid);
CREATE OR REPLACE FUNCTION public.record_assorted_purchase(p_company uuid, p_supplier_id uuid, p_supplier_name text, p_description text, p_qty numeric, p_unit_cost numeric, p_payment_method text, p_note text, p_user_name text, p_client_date date DEFAULT NULL::date, p_client_time text DEFAULT NULL::text, p_request_id uuid DEFAULT NULL::uuid, p_extra_cost numeric DEFAULT 0, p_extra_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_idem_prev public.idempotency_keys%rowtype;
  v_idem_result jsonb;
  v_fp text := md5(concat_ws('|', p_supplier_id::text, p_supplier_name::text, p_description::text, p_qty::text, p_unit_cost::text, p_payment_method::text, p_note::text, p_extra_cost::text, p_extra_type::text));
  v_date  date := coalesce(p_client_date, current_date);
  v_time  text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
  v_pay   text := coalesce(nullif(p_payment_method,''), 'Efectivo');
  v_total numeric(14,2);
  v_extra numeric(14,2) := round(coalesce(p_extra_cost, 0), 2);
  v_extra_type text := nullif(btrim(coalesce(p_extra_type, '')), '');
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
  -- Costo extra opcional: viáticos (compra presencial) o envío/delivery (compra por internet).
  if v_extra < 0 then
    raise exception 'El monto de viáticos o envío no puede ser negativo.';
  end if;
  if v_extra > 0 and v_extra_type is distinct from 'viaticos' and v_extra_type is distinct from 'envio' then
    raise exception 'Elige si el costo extra es viáticos o envío.';
  end if;
  if v_extra = 0 then v_extra_type := null; end if;

  v_total := round(p_qty * p_unit_cost, 2) + v_extra;   -- incluye viáticos/envío (assorted_lots.total y el gasto del proveedor lo cuentan)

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
    supplier, supplier_id, note, created_by, payment_method, lot_id, extra_cost, extra_cost_type
  ) values (
    p_company, 'compra', 'lote', v_date, v_time, 'Lote surtido: ' || trim(p_description), '', p_qty,
    p_unit_cost, v_total, p_supplier_name, p_supplier_id, coalesce(p_note,''), p_user_name, v_pay, v_lot_id, v_extra, v_extra_type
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

  v_idem_result := to_jsonb(jsonb_build_object('lot_id', v_lot_id, 'transaction_id', v_tx_id, 'total', v_total, 'extra_cost', v_extra));
  if p_request_id is not null then
    delete from public.idempotency_keys where company_id = p_company and created_at < now() - interval '7 days';
    insert into public.idempotency_keys (company_id, request_id, fn, fingerprint, result)
      values (p_company, p_request_id, 'record_assorted_purchase', v_fp, v_idem_result);
  end if;
  return jsonb_build_object('lot_id', v_lot_id, 'transaction_id', v_tx_id, 'total', v_total, 'extra_cost', v_extra);
end;
$function$;

revoke all on function public.record_garment_purchase(uuid,uuid,text,text,uuid,uuid,numeric,numeric,text,text,text,date,text,uuid,numeric,text) from public, anon;
grant execute on function public.record_garment_purchase(uuid,uuid,text,text,uuid,uuid,numeric,numeric,text,text,text,date,text,uuid,numeric,text) to authenticated;
revoke all on function public.record_assorted_purchase(uuid,uuid,text,text,numeric,numeric,text,text,text,date,text,uuid,numeric,text) from public, anon;
grant execute on function public.record_assorted_purchase(uuid,uuid,text,text,numeric,numeric,text,text,text,date,text,uuid,numeric,text) to authenticated;
