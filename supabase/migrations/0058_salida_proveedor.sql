-- Una salida por solicitud, incluso con reintentos simultáneos.
begin;
drop function if exists public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text,date,text,uuid);
create or replace function public.sell_warehouse_to_supplier(
  p_company                uuid,
  p_warehouse_product_id   uuid,
  p_warehouse_product_name text,
  p_sku                    text,
  p_description            text,
  p_location_id            uuid,
  p_location_name          text,
  p_pack_count             numeric,
  p_pack_name              text,
  p_pack_qty               numeric,
  p_unit_price_per_pack    numeric,
  p_supplier_name          text,
  p_note                   text,
  p_user_name              text,
  p_status                 text default 'Entregado',
  p_client_date            date default null,
  p_client_time            text default null,
  p_supplier_id            uuid default null,
  p_request_id             uuid default gen_random_uuid()
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_total numeric := p_pack_count * p_unit_price_per_pack;
  v_sale_id uuid;
  payload_json jsonb; prev public.vf_log;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
begin
  if not public.has_perm(p_company,'gestionar_proveedores') then
    raise exception 'No autorizado.';
  end if;

  if p_request_id is null then raise exception 'Actualiza VestiFlow antes de registrar la salida.'; end if;
  -- La hora local puede cambiar al reintentar. Se conserva la del primer registro.
  payload_json:=jsonb_build_array(p_warehouse_product_id,p_location_id,p_pack_count,p_pack_name,p_pack_qty,
    p_unit_price_per_pack,p_supplier_id,p_supplier_name,p_note,p_status,p_sku,p_warehouse_product_name,p_description,p_location_name);
  perform pg_advisory_xact_lock(hashtextextended('vf:'||p_company,0));
  select * into prev from public.vf_log where tenant=p_company and request=p_request_id;
  if found then
    if prev.actor<>auth.uid() or prev.action<>'supplier_out' or prev.payload<>payload_json then
      raise exception 'Esta operación ya se registró con otros datos. Actualiza la pantalla.';
    end if;
    return (prev.result->>'id')::uuid;
  end if;
  perform public._assert_supplier_in_company(p_company,p_supplier_id);
  if coalesce(p_status, 'Entregado') <> 'Cancelado' then
    perform public.add_warehouse_movement(
      p_company            => p_company,
      p_type                => 'salida',
      p_product_id          => p_warehouse_product_id,
      p_product_name        => p_warehouse_product_name,
      p_sku                 => p_sku,
      p_qty                 => p_pack_count,
      p_from_location_id    => p_location_id,
      p_from_location_name  => p_location_name,
      p_reason              => 'Venta a proveedor: ' || p_supplier_name,
      p_user_name           => p_user_name,
      p_pack_name           => p_pack_name,
      p_pack_qty            => p_pack_qty,
      p_client_date         => v_date,
      p_client_time         => v_time
    );
  end if;

  insert into public.supplier_sales (
    company_id, supplier, supplier_id, product, description, sku, qty, pack_name, pack_qty,
    unit_price, total, status, note, warehouse_product_id, location_id, location_name, date
  ) values (
    p_company, p_supplier_name, p_supplier_id, p_warehouse_product_name, coalesce(p_description,''), coalesce(p_sku,''),
    p_pack_count, p_pack_name, p_pack_qty, p_unit_price_per_pack, v_total, coalesce(p_status,'Entregado'),
    coalesce(p_note,''), p_warehouse_product_id, p_location_id, p_location_name, v_date
  ) returning id into v_sale_id;

  insert into public.vf_log(tenant,request,actor,action,payload,result)
  values(p_company,p_request_id,auth.uid(),'supplier_out',payload_json,jsonb_build_object('id',v_sale_id));
  return v_sale_id;
end;
$$;
revoke all on function public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text,date,text,uuid,uuid) from public,anon;
grant execute on function public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text,date,text,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
