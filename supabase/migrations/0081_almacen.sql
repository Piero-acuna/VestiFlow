-- 0081 Almacén. Mantiene las firmas de las aplicaciones anteriores.
create or replace function public.vf_proteger_existencias() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
  if not exists(select 1 from public.companies where id=old.company_id) then return old; end if;
  if tg_table_name='warehouse_products' then
    if exists(select 1 from public.warehouse_stock where company_id=old.company_id and product_id=old.id and qty is distinct from 0) then
      raise exception 'La prenda tiene existencias. Envía a tienda o registra una baja antes de eliminar.';
    end if;
    delete from public.warehouse_stock where company_id=old.company_id and product_id=old.id and qty=0;
  elsif tg_table_name='warehouse_locations' then
    if exists(select 1 from public.warehouse_stock where company_id=old.company_id and location_id=old.id and qty is distinct from 0) then
      raise exception 'Traslada las existencias o registra una baja antes de eliminar la ubicación.';
    end if;
  elsif old.qty is distinct from 0 then
    raise exception 'Hay existencias. Traslada las unidades o registra una salida antes de eliminar.';
  end if;
  return old;
end $$;
revoke all on function public.vf_proteger_existencias() from public,anon,authenticated;
drop trigger if exists vf_stock_guard on public.warehouse_stock;
create trigger vf_stock_guard before delete on public.warehouse_stock for each row execute function public.vf_proteger_existencias();
drop trigger if exists vf_location_guard on public.warehouse_locations;
create trigger vf_location_guard before delete on public.warehouse_locations for each row execute function public.vf_proteger_existencias();
drop trigger if exists vf_product_guard on public.warehouse_products;
create trigger vf_product_guard before delete on public.warehouse_products for each row execute function public.vf_proteger_existencias();

CREATE OR REPLACE FUNCTION public.add_warehouse_movement(p_company uuid, p_type text, p_product_id uuid, p_product_name text, p_sku text, p_qty numeric, p_from_location_id uuid DEFAULT NULL::uuid, p_from_location_name text DEFAULT NULL::text, p_to_location_id uuid DEFAULT NULL::uuid, p_to_location_name text DEFAULT NULL::text, p_reason text DEFAULT ''::text, p_user_name text DEFAULT NULL::text, p_pack_name text DEFAULT NULL::text, p_pack_qty numeric DEFAULT NULL::numeric, p_pack_price numeric DEFAULT NULL::numeric, p_client_date date DEFAULT NULL::date, p_client_time text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
declare v_id uuid;
begin
  if true and public.vf_tier(p_company)='start' then raise exception 'Almacén y proveedores requieren Pro o Max.'; end if;
  if not (public.has_perm(p_company,'gestionar_almacen') or public.has_perm(p_company,'registrar_compras') or public.has_perm(p_company,'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;

  if p_qty is null or p_qty<=0 or p_type is null or p_type not in ('entrada','salida','traslado') then
    raise exception 'Tipo o cantidad de movimiento inválidos.';
  end if;
  if p_type='traslado' and (p_from_location_id is not distinct from p_to_location_id or not public.has_perm(p_company,'gestionar_almacen')) then
    raise exception 'Revisa los permisos y selecciona ubicaciones distintas.';
  end if;
  if p_type='salida' and nullif(btrim(p_reason),'') is null then raise exception 'Indica el motivo de la salida.'; end if;
  if p_type in ('entrada','traslado') then
    perform public.adjust_warehouse_stock(p_company, p_product_id, p_product_name, p_sku, p_to_location_id, p_to_location_name, p_qty);
  end if;
  if p_type in ('salida','traslado') then
    perform public.adjust_warehouse_stock(p_company, p_product_id, p_product_name, p_sku, p_from_location_id, p_from_location_name, -p_qty);
  end if;

  insert into public.warehouse_movements (
    company_id, type, product_id, product_name, sku, qty,
    from_location_id, from_location_name, to_location_id, to_location_name,
    reason, user_name, date, time, pack_name, pack_qty, pack_price
  ) values (
    p_company, p_type, p_product_id, p_product_name, p_sku, p_qty,
    p_from_location_id, p_from_location_name, p_to_location_id, p_to_location_name,
    coalesce(p_reason,''), p_user_name, coalesce(p_client_date, current_date),
    coalesce(p_client_time, to_char(now(),'HH24:MI')), p_pack_name, p_pack_qty, p_pack_price
  ) returning id into v_id;

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_warehouse_product(p_company uuid, p_product_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
begin
  if true and public.vf_tier(p_company)='start' then raise exception 'Almacén y proveedores requieren Pro o Max.'; end if;
  if not (public.has_perm(p_company,'gestionar_almacen') or public.has_perm(p_company,'eliminar_registros')) then
    raise exception 'No autorizado.';
  end if;

  perform 1 from public.warehouse_products where id=p_product_id and company_id=p_company for update;
  if not found then raise exception 'Producto de almacén no encontrado.'; end if;
  delete from public.warehouse_products where id = p_product_id and company_id = p_company;
end;
$function$;

CREATE OR REPLACE FUNCTION public.send_warehouse_to_inventory(p_company uuid, p_warehouse_product_id uuid, p_warehouse_product_name text, p_sku text, p_location_id uuid, p_location_name text, p_pack_count numeric, p_pack_name text, p_unit_qty numeric, p_store_product_id uuid, p_store_product_name text, p_reason text, p_user_name text, p_client_date date DEFAULT NULL::date, p_client_time text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
declare
  w public.warehouse_products%rowtype;
  p public.products%rowtype;
  v_stock numeric; v_min_stock numeric; v_new_stock numeric; v_movement_id uuid;
  v_pack_qty numeric;
  v_unit_qty numeric;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
begin
  if true and public.vf_tier(p_company)='start' then raise exception 'Almacén y proveedores requieren Pro o Max.'; end if;
  if not public.has_perm(p_company,'gestionar_almacen') then
    raise exception 'No autorizado.';
  end if;

  if p_pack_count is null or p_pack_count<=0 then raise exception 'Cantidad de envío inválida.'; end if;
  select * into strict w from public.warehouse_products where id=p_warehouse_product_id and company_id=p_company for update;
  select * into strict p from public.products where id=p_store_product_id and company_id=p_company for update;
  if lower(trim(w.name)) is distinct from lower(trim(p.name))
    or lower(coalesce(nullif(trim(w.size),''),'única')) <> lower(coalesce(nullif(trim(p.size),''),'única'))
    or lower(coalesce(nullif(trim(w.color),''),'único')) <> lower(coalesce(nullif(trim(p.color),''),'único'))
    or coalesce(w.unit_type,'unidad')<>coalesce(p.unit_type,'unidad')
    or (nullif(trim(w.barcode),'') is not null and nullif(trim(p.barcode),'') is not null and trim(w.barcode)<>trim(p.barcode))
    or (nullif(trim(w.sku),'') is not null and lower(trim(w.sku)) is distinct from lower(trim(p.sku))
        and (w.style_id is null or w.style_id is distinct from p.style_id)
        and (nullif(trim(w.barcode),'') is null or trim(w.barcode) is distinct from trim(p.barcode))) then
    raise exception 'La variante de tienda no coincide con la de almacén. Revisa los códigos, la talla y el color.';
  end if;
  p_warehouse_product_name:=w.name; p_sku:=w.sku; p_store_product_name:=p.name;
  v_pack_qty:=coalesce(w.pack_qty,1);
  v_unit_qty:=p_pack_count*v_pack_qty;
  if v_pack_qty<=0 or (coalesce(p.unit_type,'unidad')<>'peso' and v_unit_qty<>trunc(v_unit_qty)) then raise exception 'Conversión de unidades inválida.'; end if;
  perform public.adjust_warehouse_stock(p_company,w.id,w.name,w.sku,p_location_id,p_location_name,-p_pack_count);
  v_stock:=p.stock; v_min_stock:=p.min_stock;
  v_new_stock := coalesce(v_stock,0) + v_unit_qty;
  update public.products
    set stock = v_new_stock, status = public._stock_status(v_new_stock, coalesce(v_min_stock,0)), updated_at = now()
    where id = p_store_product_id;

  insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
    values (p_company, p_store_product_id, v_date, 'Recibido de Almacén', v_unit_qty, p_user_name,
            'Desde: ' || p_pack_count || ' ' || coalesce(p_pack_name,'empaque(s)') || ' de ' || p_warehouse_product_name);

  insert into public.warehouse_movements (
    company_id, type, product_id, product_name, sku, qty, unit_qty, pack_name,
    from_location_id, from_location_name, store_product_id, store_product_name,
    reason, user_name, date, time
  ) values (
    p_company, 'envio_inventario', p_warehouse_product_id, p_warehouse_product_name, p_sku, p_pack_count, v_unit_qty, p_pack_name,
    p_location_id, p_location_name, p_store_product_id, p_store_product_name,
    coalesce(p_reason,''), p_user_name, v_date, v_time
  ) returning id into v_movement_id;

  return v_movement_id;
end;
$function$;

create unique index if not exists vf_warehouse_sku on public.warehouse_products(company_id,lower(trim(sku))) where nullif(trim(sku),'') is not null;
alter table public.warehouse_movements add column if not exists request_id uuid;
create unique index if not exists vf_warehouse_request on public.warehouse_movements(company_id,request_id) where request_id is not null;

create or replace function public.vf_movimiento_almacen(p_company uuid,p_request uuid,p_type text,p_product uuid,p_origin uuid,p_destination uuid,p_qty numeric,p_reason text,p_user text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
  m public.warehouse_movements%rowtype; w public.warehouse_products%rowtype;
  loc text; dest text; result_id uuid; ts timestamp:=now() at time zone 'America/Lima';
begin
  if public.has_perm(p_company,'gestionar_almacen') is not true or public.vf_tier(p_company)='start' then raise exception 'No autorizado.'; end if;
  if p_request is null or p_type is null or p_type not in ('traslado','envio_inventario','salida','entrada') then raise exception 'Movimiento inválido.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_company::text||p_request::text,0));
  select * into m from public.warehouse_movements where company_id=p_company and request_id=p_request;
  if found then
    if (m.type,m.product_id,m.from_location_id,coalesce(m.to_location_id,m.store_product_id),m.qty,m.reason)
       is distinct from (p_type,p_product,p_origin,p_destination,p_qty,coalesce(p_reason,'')) then raise exception 'La solicitud ya corresponde a otro movimiento.'; end if;
    return m.id;
  end if;
  select * into strict w from public.warehouse_products where id=p_product and company_id=p_company for update;
  if p_type='entrada' then
    if p_origin is not null then raise exception 'La entrada no lleva origen.'; end if;
  else
    select name into strict loc from public.warehouse_locations where id=p_origin and company_id=p_company;
  end if;
  if p_type='envio_inventario' then
    result_id:=public.send_warehouse_to_inventory(p_company,w.id,w.name,w.sku,p_origin,loc,p_qty,w.pack_name,p_qty*w.pack_qty,p_destination,null,p_reason,p_user,ts::date,to_char(ts,'HH24:MI'));
  else
    if p_type in ('traslado','entrada') then
      select name into strict dest from public.warehouse_locations where id=p_destination and company_id=p_company;
    elsif p_destination is not null then raise exception 'La baja no lleva destino.'; end if;
    result_id:=public.add_warehouse_movement(p_company,p_type,w.id,w.name,w.sku,p_qty,p_origin,loc,p_destination,dest,p_reason,p_user,w.pack_name,w.pack_qty,null,ts::date,to_char(ts,'HH24:MI'));
  end if;
  update public.warehouse_movements set request_id=p_request where company_id=p_company and id=result_id;
  return result_id;
end $$;
revoke all on function public.vf_movimiento_almacen(uuid,uuid,text,uuid,uuid,uuid,numeric,text,text) from public,anon;
grant execute on function public.vf_movimiento_almacen(uuid,uuid,text,uuid,uuid,uuid,numeric,text,text) to authenticated;
notify pgrst,'reload schema';

