-- VestiFlow 1.0.9. Los ajustes anteriores conservan saldos desconocidos.
alter table public.product_history add column if not exists stock_before numeric(14,3),
 add column if not exists stock_after numeric(14,3);
grant select(stock_before,stock_after) on public.product_history to authenticated;
create or replace view public.vf_read_product_history with (security_invoker=true,security_barrier=true) as
 select b.id,b.company_id,b.product_id,b.date,b.action,b.qty,b.user_name,b.created_at,f.note,b.stock_before,b.stock_after
 from public.product_history b left join lateral (
 select c.note from vf_costos_internos.product_history c where c.company_id=b.company_id and c.id=b.id offset 0
 ) f on true where b.company_id=(select public.my_company_id()) and (select public.is_subscription_active(public.my_company_id()))
 order by b.created_at desc,b.id;

do $check$
begin
 if not exists(select from pg_constraint where conrelid='public.products'::regclass and conname='vf_stock_unidades') then
  alter table public.products add constraint vf_stock_unidades check
   (stock>=0 and stock<'Infinity'::numeric and (unit_type='peso' or stock=trunc(stock))) not valid;
 end if;
end $check$;
alter table public.products validate constraint vf_stock_unidades;
CREATE OR REPLACE FUNCTION public.adjust_product_stock(p_company uuid, p_product_id uuid, p_type text, p_qty numeric, p_user_name text, p_client_date date DEFAULT NULL::date)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  v_stock numeric; v_min_stock numeric; v_new_stock numeric; v_unit text;
begin
  if not public.has_perm(p_company,'editar_productos') then
    raise exception 'No autorizado.';
  end if;

  select stock, min_stock, unit_type into v_stock, v_min_stock, v_unit
    from public.products where id = p_product_id and company_id = p_company
    for update;
  if not found then raise exception 'Producto no encontrado.'; end if;

  if p_type is null or p_type not in ('add','remove') then raise exception 'Elige entrada o salida.'; end if;
  if p_qty is null or p_qty<=0 or p_qty>99999999999.999 or p_qty<>trunc(p_qty,3) then
    raise exception 'La cantidad debe ser positiva y válida.';
  end if;
  if v_unit<>'peso' and p_qty<>trunc(p_qty) then raise exception 'Ingresa una cantidad entera de prendas.'; end if;
  if p_type='remove' and p_qty>v_stock then
    raise exception 'Stock insuficiente. Solo quedan % disponibles.', v_stock;
  end if;
  v_new_stock := case when p_type = 'add' then v_stock + p_qty else v_stock - p_qty end;

  update public.products
    set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
    where id = p_product_id;

  insert into public.product_history (company_id, product_id, date, action, qty, user_name, stock_before, stock_after)
  values (p_company, p_product_id, coalesce(p_client_date, current_date), case when p_type='add' then 'Ajuste +' else 'Ajuste -' end, p_qty, p_user_name, v_stock, v_new_stock);

  return v_new_stock;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.adjust_warehouse_stock(p_company uuid, p_product_id uuid, p_product_name text, p_sku text, p_location_id uuid, p_location_name text, p_delta numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  v_id text := p_product_id::text || '__' || p_location_id::text;
  v_current numeric; v_next numeric; v_unit text;
begin
  if true and public.vf_tier(p_company)='start' then raise exception 'Almacén y proveedores requieren Pro o Max.'; end if;
  if not (public.has_perm(p_company,'gestionar_almacen') or public.has_perm(p_company,'registrar_compras') or public.has_perm(p_company,'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;

  if not exists (select 1 from public.warehouse_locations where id = p_location_id and company_id = p_company) then
    raise exception 'La ubicación no existe o no pertenece a esta empresa.' using errcode = '42501';
  end if;
  if exists (select 1 from public.warehouse_stock where id = v_id and company_id <> p_company) then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;

  -- La fila del producto también serializa la primera entrada en una ubicación vacía.
  select unit_type into v_unit from public.warehouse_products where company_id=p_company and id=p_product_id for update;
  if not found then raise exception 'Producto de almacén no encontrado.'; end if;
  if p_delta is null or p_delta=0 or abs(p_delta)>99999999999.999 or p_delta<>trunc(p_delta,3) then
    raise exception 'Indica una cantidad válida para el movimiento.';
  end if;
  if v_unit<>'peso' and p_delta<>trunc(p_delta) then raise exception 'Ingresa una cantidad entera de prendas.'; end if;
  select qty into v_current from public.warehouse_stock where id = v_id and company_id = p_company for update;
  v_next := coalesce(v_current,0) + p_delta;
  if v_next<0 then raise exception 'Stock insuficiente en la ubicación. Solo quedan % disponibles.',coalesce(v_current,0); end if;

  insert into public.warehouse_stock (id, company_id, product_id, product_name, sku, location_id, location_name, qty, updated_at)
  values (v_id, p_company, p_product_id, p_product_name, p_sku, p_location_id, p_location_name, v_next, now())
  on conflict (id) do update
    set qty = v_next, product_name = p_product_name, sku = p_sku, location_name = p_location_name, updated_at = now()
    where public.warehouse_stock.company_id = p_company;

  return v_next;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.record_stocktake(p_company uuid, p_items jsonb, p_user_name text, p_note text DEFAULT NULL::text, p_client_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  v_date date := coalesce(p_client_date, current_date);
  v_note text := 'Conteo físico' || coalesce(' — ' || nullif(trim(p_note), ''), '');
  v_ids uuid[];
  v_item jsonb;
  v_row record;
  v_counted numeric; v_expected numeric; v_diff numeric;
  v_adjusted int := 0; v_plus numeric := 0; v_minus numeric := 0; v_same int := 0;
  v_conflicts jsonb := '[]'::jsonb;
  v_found int;
begin
  if not public.has_perm(p_company, 'editar_productos') then
    raise exception 'No autorizado.';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No hay prendas contadas.';
  end if;
  if jsonb_array_length(p_items) > 1000 then
    raise exception 'Máximo 1000 prendas por conteo; divide el conteo por secciones.';
  end if;

  -- Validar el payload completo antes de tocar nada.
  select array_agg((e->>'productId')::uuid) into v_ids from jsonb_array_elements(p_items) e;
  if (select count(distinct x) from unnest(v_ids) x) <> array_length(v_ids, 1) then
    raise exception 'Hay prendas repetidas en el conteo.';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_counted := (v_item->>'counted')::numeric;
    if v_counted is null or v_counted < 0 or v_counted > 1000000 then
      raise exception 'Cada cantidad contada debe estar entre 0 y 1000000.';
    end if;
  end loop;

  -- Bloqueo en orden de id (evita deadlocks entre dos conteos simultáneos).
  select count(*) into v_found from (
    select 1 from public.products where company_id = p_company and id = any(v_ids) order by id for update
  ) l;
  if v_found <> array_length(v_ids, 1) then
    raise exception 'Alguna prenda del conteo ya no existe o no es de tu empresa.';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_counted  := (v_item->>'counted')::numeric;
    v_expected := (v_item->>'expected')::numeric;
    select id, name, stock, min_stock, unit_type into v_row from public.products
      where id = (v_item->>'productId')::uuid and company_id = p_company;

    if v_counted<>trunc(v_counted,3) or (v_row.unit_type<>'peso' and v_counted<>trunc(v_counted)) then
      raise exception 'Conteo inválido. Las prendas se cuentan en unidades enteras.';
    end if;
    if v_expected is not null and v_row.stock is distinct from v_expected then
      v_conflicts := v_conflicts || jsonb_build_object('productId', v_row.id, 'name', v_row.name,
                                                       'expected', v_expected, 'current', v_row.stock);
      continue;
    end if;

    v_diff := v_counted - v_row.stock;
    if v_diff = 0 then v_same := v_same + 1; continue; end if;

    update public.products
       set stock = v_counted, status = public._stock_status(v_counted, v_row.min_stock), updated_at = now()
     where id = v_row.id;
    insert into public.product_history (company_id, product_id, date, action, qty, user_name, note, stock_before, stock_after)
      values (p_company, v_row.id, v_date, case when v_diff > 0 then 'Ajuste +' else 'Ajuste -' end, abs(v_diff), p_user_name, v_note, v_row.stock, v_counted);

    v_adjusted := v_adjusted + 1;
    if v_diff > 0 then v_plus := v_plus + v_diff; else v_minus := v_minus + abs(v_diff); end if;
  end loop;

  return jsonb_build_object('adjusted', v_adjusted, 'unchanged', v_same,
                            'units_plus', v_plus, 'units_minus', v_minus, 'conflicts', v_conflicts);
end;
$function$
;


-- Compatibilidad con instalaciones antiguas. No usar CASCADE ni tocar caja_turnos.
do $legacy$
declare legacy oid:=to_regprocedure('public.caja_asignar_venta()');
begin
 if exists(select from pg_attribute where attrelid='public.transactions'::regclass and attname='turno_id' and not attisdropped) then
  lock table public.transactions in access exclusive mode;
  if exists(select from public.transactions where turno_id is not null)
     or exists(select from pg_trigger where tgfoid=legacy)
     or exists(select from pg_proc where pronamespace='public'::regnamespace and prosrc ilike '%turno_id%' and oid is distinct from legacy)
     or exists(select from pg_proc where oid=legacy and md5(replace(prosrc,chr(13),''))<>'5b07f10ab306e74528da061471df09df')
  then raise notice 'Se conserva la relación de turnos por datos o dependencias.'; return; end if;
  if legacy is not null then drop function public.caja_asignar_venta() restrict; end if;
  alter table public.transactions drop column turno_id restrict;
 end if;
end $legacy$;
notify pgrst,'reload schema';
