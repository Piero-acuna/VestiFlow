-- 0082. Conservar los vínculos históricos y el origen de devoluciones pendientes.
create index if not exists vf_supplier_pending_floor on public.supplier_sales(company_id,product_id) where status='Pendiente';
create index if not exists vf_supplier_pending_wh on public.supplier_sales(company_id,warehouse_product_id) where status='Pendiente';
create index if not exists vf_supplier_pending_loc on public.supplier_sales(company_id,location_id) where status='Pendiente';
create index if not exists vf_lots_supplier on public.assorted_lots(company_id,supplier_id);

create or replace function public.vf_guard_supplier_links() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
  -- La baja completa de una empresa sigue su propio flujo.
  if not exists(select 1 from public.companies where id=old.company_id) then return old; end if;
  if tg_table_name='suppliers' then
    if exists(select 1 from public.transactions where company_id=old.company_id and supplier_id=old.id)
       or exists(select 1 from public.supplier_sales where company_id=old.company_id and supplier_id=old.id)
       or exists(select 1 from public.assorted_lots where company_id=old.company_id and supplier_id=old.id) then
      raise exception 'El proveedor tiene historial. Desactívalo para conservar sus operaciones.';
    end if;
  elsif exists(select 1 from public.supplier_sales where company_id=old.company_id and status='Pendiente'
    and ((tg_table_name='products' and product_id=old.id)
      or (tg_table_name='warehouse_products' and warehouse_product_id=old.id)
      or (tg_table_name='warehouse_locations' and location_id=old.id))) then
    raise exception 'Hay una devolución pendiente a proveedor. Confirma la entrega o cancélala antes de eliminar.';
  end if;
  return old;
end $$;
revoke all on function public.vf_guard_supplier_links() from public,anon,authenticated;
do $$
declare t text;
begin
  foreach t in array array['suppliers','products','warehouse_products','warehouse_locations'] loop
    execute format('drop trigger if exists vf_guard_supplier_links on public.%I',t);
    execute format('create trigger vf_guard_supplier_links before delete on public.%I for each row execute function public.vf_guard_supplier_links()',t);
  end loop;
end $$;

-- Comprueba la identidad del proveedor al registrar nuevas operaciones.
create or replace function public.vf_supplier_snapshot() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare label text;
begin
  if new.supplier_id is not null then
    select name into label from public.suppliers where company_id=new.company_id and id=new.supplier_id
      and status is distinct from 'Inactivo' for no key update;
    if not found then raise exception 'Elige un proveedor activo de esta empresa.'; end if;
    if tg_table_name='assorted_lots' then new.supplier_name:=label; else new.supplier:=label; end if;
  end if;
  return new;
end $$;
revoke all on function public.vf_supplier_snapshot() from public,anon,authenticated;
do $$
declare t text;
begin
  foreach t in array array['transactions','supplier_sales','assorted_lots'] loop
    execute format('drop trigger if exists vf_supplier_snapshot on public.%I',t);
    execute format('create trigger vf_supplier_snapshot before insert on public.%I for each row when (new.supplier_id is not null) execute function public.vf_supplier_snapshot()',t);
  end loop;
end $$;

-- Si falta el origen histórico, no confirmar una reposición inexistente.
create or replace function public.vf_supplier_origin() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
  if tg_op='UPDATE' and (new.status is not distinct from old.status or new.status='Entregado') then return new; end if;
  if new.product_id is not null and new.warehouse_product_id is null then
    perform 1 from public.products where company_id=new.company_id and id=new.product_id for key share;
    if not found then raise exception 'No se encontró la prenda de origen en Inventario.'; end if;
  elsif new.warehouse_product_id is not null and new.product_id is null then
    perform 1 from public.warehouse_products where company_id=new.company_id and id=new.warehouse_product_id for key share;
    if not found then raise exception 'No se encontró la prenda de origen en Almacén.'; end if;
    perform 1 from public.warehouse_locations where company_id=new.company_id and id=new.location_id for key share;
    if not found then raise exception 'No se encontró la ubicación de origen en Almacén.'; end if;
  else
    raise exception 'Falta identificar el origen de esta devolución. Revisa el movimiento.';
  end if;
  return new;
end $$;
revoke all on function public.vf_supplier_origin() from public,anon,authenticated;
drop trigger if exists vf_supplier_origin on public.supplier_sales;
create trigger vf_supplier_origin before insert or update of status on public.supplier_sales for each row execute function public.vf_supplier_origin();

-- Un reintento conserva su clave. Dos sesiones con la misma lectura del lote no pueden clasificarlo a la vez.
create or replace function public.vf_classify_lot(p_company uuid,p_lot_id uuid,p_items jsonb,p_user_name text,
 p_client_date date,p_client_time text,p_request_id uuid,p_expected integer)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
  prev public.idempotency_keys%rowtype;
  fingerprint_in text:=md5(jsonb_build_array(p_lot_id,p_items,p_expected)::text);
  result_out jsonb;
  current_qty integer;
begin
  if (public.has_perm(p_company,'registrar_compras') or public.has_perm(p_company,'gestionar_proveedores')) is not true
    or public.vf_tier(p_company)='start' then raise exception 'No autorizado.'; end if;
  if p_request_id is null or p_expected is null or p_items is null then raise exception 'Actualiza el lote antes de clasificar.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_company::text||':'||p_request_id::text,0));
  select * into prev from public.idempotency_keys where company_id=p_company and request_id=p_request_id;
  if found then
    if prev.fn<>'vf_classify_lot' or prev.fingerprint<>fingerprint_in then raise exception 'Esta operación ya se registró con otros datos. Revisa el lote.'; end if;
    return prev.result;
  end if;
  select qty_classified into current_qty from public.assorted_lots where company_id=p_company and id=p_lot_id for update;
  if not found or current_qty is distinct from p_expected then raise exception 'El lote cambió. Revisa las cantidades antes de continuar.'; end if;
  result_out:=public.classify_assorted_lot(p_company,p_lot_id,p_items,p_user_name,p_client_date,p_client_time);
  insert into public.idempotency_keys(company_id,request_id,fn,fingerprint,result)
  values(p_company,p_request_id,'vf_classify_lot',fingerprint_in,result_out);
  return result_out;
end $$;
revoke all on function public.vf_classify_lot(uuid,uuid,jsonb,text,date,text,uuid,integer) from public,anon;
grant execute on function public.vf_classify_lot(uuid,uuid,jsonb,text,date,text,uuid,integer) to authenticated;
notify pgrst,'reload schema';

