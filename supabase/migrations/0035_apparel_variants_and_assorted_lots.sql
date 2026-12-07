-- ═══════════════════════════════════════════════════════════════════════════
-- 0035_apparel_variants_and_assorted_lots.sql
--
-- Adaptación del sistema a una TIENDA DE ROPA.
--
-- MODELO ELEGIDO: "una variante = una fila de products".
--   Una prenda (ej. "Polo Oversize Algodón") con tallas S/M/L y colores
--   Negro/Blanco son 6 filas en `products`, todas con el mismo `style_id`.
--   Cada fila tiene su propio stock, SKU, código de barras y precio, así que
--   ventas, historial, dashboard y alertas de stock mínimo siguen funcionando
--   sin tocar record_sale / adjust_product_stock.
--   Lo mismo en `warehouse_products` (+ warehouse_stock por ubicación).
--
--   products.name guarda el nombre COMPLETO de la variante
--   ("Polo Oversize Algodón · M · Negro"), que es lo que ya muestran los
--   comprobantes y el historial; base_name guarda "Polo Oversize Algodón".
--
-- ADEMÁS:
--   · assorted_lots / assorted_lot_items → "Lote surtido": compra a granel
--     cuando todavía no se sabe talla/color; el dinero se registra YA como
--     egreso y el stock entra después, clasificado de a poco.
--   · record_garment_purchase()      → compra de una variante conocida hacia
--     Piso de venta o Almacén, con método de pago y costo PROMEDIO ponderado
--     (reemplaza, para ropa, el mecanismo "duplicar producto por costo" que
--     solo tenía sentido para abarrotes).
--   · record_assorted_purchase()     → registra el lote surtido.
--   · classify_assorted_lot()        → pasa unidades del lote a variantes.
--
-- Idempotente donde es posible. No toca 0001–0034.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Columnas de variante ────────────────────────────────────────────────
alter table public.products
  add column if not exists style_id  uuid,
  add column if not exists base_name text,
  add column if not exists size      text,
  add column if not exists color     text;

alter table public.warehouse_products
  add column if not exists style_id  uuid,
  add column if not exists base_name text,
  add column if not exists size      text,
  add column if not exists color     text;

-- Fotos de la prenda: URLs públicas en Supabase Storage (bucket product-photos,
-- ver sección 1b). La primera es la portada del catálogo. Se guarda el mismo
-- arreglo en cada variante de la prenda.
alter table public.products
  add column if not exists photos text[] not null default '{}';
alter table public.warehouse_products
  add column if not exists photos text[] not null default '{}';

create index if not exists products_style_idx
  on public.products(company_id, style_id) where style_id is not null;
create index if not exists warehouse_products_style_idx
  on public.warehouse_products(company_id, style_id) where style_id is not null;

-- Una misma prenda no puede tener dos veces la misma talla+color.
create unique index if not exists products_variant_uniq
  on public.products(company_id, style_id, lower(coalesce(size,'')), lower(coalesce(color,'')))
  where style_id is not null;
create unique index if not exists warehouse_products_variant_uniq
  on public.warehouse_products(company_id, style_id, lower(coalesce(size,'')), lower(coalesce(color,'')))
  where style_id is not null;

-- ── 1b. Storage: bucket de fotos de prendas ─────────────────────────────────
-- Bucket PÚBLICO de solo lectura (las fotos son del catálogo, no datos
-- sensibles). Subir/borrar: solo usuarios de la empresa con permiso de
-- productos, y solo dentro de su carpeta `<company_id>/...`.
-- Se salta solo si el esquema `storage` no existe (Postgres local de pruebas).
do $$
begin
  if to_regnamespace('storage') is null then
    raise notice 'storage no existe: se omite el bucket product-photos';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('product-photos', 'product-photos', true, 2097152, array['image/jpeg','image/png','image/webp'])
  on conflict (id) do update
    set public = true, file_size_limit = 2097152,
        allowed_mime_types = array['image/jpeg','image/png','image/webp'];

  drop policy if exists product_photos_insert on storage.objects;
  create policy product_photos_insert on storage.objects
    for insert to authenticated
    with check (
      bucket_id = 'product-photos'
      and (storage.foldername(name))[1] = public.my_company_id()::text
      and (public.has_perm(public.my_company_id(),'crear_productos')
           or public.has_perm(public.my_company_id(),'editar_productos'))
    );

  -- Borrar objetos en Supabase Storage exige TAMBIÉN poder leerlos (select).
  -- La lectura pública por URL no pasa por esta política; esto solo habilita
  -- listar/borrar dentro de la carpeta de la propia empresa.
  drop policy if exists product_photos_select on storage.objects;
  create policy product_photos_select on storage.objects
    for select to authenticated
    using (
      bucket_id = 'product-photos'
      and (storage.foldername(name))[1] = public.my_company_id()::text
    );

  drop policy if exists product_photos_delete on storage.objects;
  create policy product_photos_delete on storage.objects
    for delete to authenticated
    using (
      bucket_id = 'product-photos'
      and (storage.foldername(name))[1] = public.my_company_id()::text
      and public.has_perm(public.my_company_id(),'editar_productos')
    );
end $$;

-- ── 2. Lote surtido ─────────────────────────────────────────────────────────
create table if not exists public.assorted_lots (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id) on delete cascade,
  description     text not null,                       -- "Fardo de polos surtido, 3 tallas"
  supplier_id     uuid references public.suppliers(id) on delete set null,
  supplier_name   text,
  qty_total       integer not null check (qty_total > 0),
  qty_classified  integer not null default 0 check (qty_classified >= 0),
  unit_cost       numeric(14,2) not null check (unit_cost >= 0),
  total           numeric(14,2) not null check (total >= 0),
  payment_method  text not null default 'Efectivo'
                    check (payment_method in ('Efectivo','Transferencia','Yape')),
  note            text,
  status          text not null default 'pendiente' check (status in ('pendiente','clasificado','anulado')),
  cancelled_at    timestamptz,
  cancelled_by    text,
  cancel_reason   text,
  created_by      text,
  date            date not null default current_date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz,
  constraint assorted_lots_classified_le_total check (qty_classified <= qty_total)
);
create index if not exists assorted_lots_company_idx
  on public.assorted_lots(company_id, created_at desc);
create index if not exists assorted_lots_pending_idx
  on public.assorted_lots(company_id) where status = 'pendiente';

-- El egreso de un lote se enlaza con su fila para poder anularlo (ver cancel_assorted_lot).
alter table public.transactions
  add column if not exists lot_id uuid references public.assorted_lots(id) on delete set null;
create index if not exists transactions_lot_id_idx on public.transactions(lot_id) where lot_id is not null;

-- Bitácora inmutable de qué salió de cada lote y adónde fue.
create table if not exists public.assorted_lot_items (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  lot_id       uuid not null references public.assorted_lots(id) on delete cascade,
  destination  text not null check (destination in ('piso','almacen')),
  product_id   uuid not null,          -- products.id o warehouse_products.id según destination
  product_name text,
  location_id  uuid,
  qty          integer not null check (qty > 0),
  unit_cost    numeric(14,2) not null,
  created_by   text,
  created_at   timestamptz not null default now()
);
create index if not exists assorted_lot_items_lot_idx on public.assorted_lot_items(lot_id);

alter table public.assorted_lots      enable row level security;
alter table public.assorted_lot_items enable row level security;

-- Solo lectura desde el cliente: TODA escritura pasa por las RPC de abajo
-- (SECURITY DEFINER), igual que invoice_counters (ver 0028).
drop policy if exists assorted_lots_select on public.assorted_lots;
create policy assorted_lots_select on public.assorted_lots
  for select using (
    public.has_perm(company_id,'registrar_compras')
    or public.has_perm(company_id,'gestionar_proveedores')
    or public.has_perm(company_id,'ver_proveedores')
  );

drop policy if exists assorted_lot_items_select on public.assorted_lot_items;
create policy assorted_lot_items_select on public.assorted_lot_items
  for select using (
    public.has_perm(company_id,'registrar_compras')
    or public.has_perm(company_id,'gestionar_proveedores')
    or public.has_perm(company_id,'ver_proveedores')
  );

revoke insert, update, delete on public.assorted_lots      from anon, authenticated;
revoke insert, update, delete on public.assorted_lot_items from anon, authenticated;

do $$
begin
  begin
    alter publication supabase_realtime add table public.assorted_lots;
  exception when duplicate_object then null;
  end;
end $$;

-- ── 2b. Validación: el proveedor debe ser de la misma empresa ────────────────
-- Sin esto, una compra podía enlazar el supplier_id de OTRA empresa (no filtra
-- datos, pero deja referencias cruzadas entre empresas y estadísticas ajenas).
create or replace function public._assert_supplier_in_company(p_company uuid, p_supplier uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if p_supplier is not null
     and not exists (select 1 from public.suppliers where id = p_supplier and company_id = p_company) then
    raise exception 'El proveedor no pertenece a tu empresa.';
  end if;
end;
$$;
revoke all on function public._assert_supplier_in_company(uuid, uuid) from public, anon, authenticated;

-- ── 3. Compra de una variante conocida (Piso de venta o Almacén) ────────────
-- Costo: PROMEDIO PONDERADO entre el stock actual y lo que entra. En ropa el
-- mismo modelo se compra a costos distintos según la tanda; duplicar la
-- prenda por costo (lo que hacía el flujo de abarrotes) ensuciaría el
-- catálogo con una fila por precio.
create or replace function public.record_garment_purchase(
  p_company         uuid,
  p_supplier_id     uuid,
  p_supplier_name   text,
  p_destination     text,        -- 'piso' | 'almacen'
  p_product_id      uuid,        -- products.id (piso) o warehouse_products.id (almacen)
  p_location_id     uuid,        -- obligatorio si p_destination = 'almacen'
  p_qty             numeric,
  p_unit_cost       numeric,
  p_payment_method  text,
  p_note            text,
  p_user_name       text,
  p_client_date     date default null,
  p_client_time     text default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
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

  return jsonb_build_object('transaction_id', v_tx_id, 'total', v_total, 'new_cost', v_new_cost, 'name', v_name);
end;
$$;

-- ── 4. Registrar un lote surtido (solo dinero; el stock entra al clasificar) ─
create or replace function public.record_assorted_purchase(
  p_company         uuid,
  p_supplier_id     uuid,
  p_supplier_name   text,
  p_description     text,
  p_qty             numeric,
  p_unit_cost       numeric,
  p_payment_method  text,
  p_note            text,
  p_user_name       text,
  p_client_date     date default null,
  p_client_time     text default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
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

  return jsonb_build_object('lot_id', v_lot_id, 'transaction_id', v_tx_id, 'total', v_total);
end;
$$;

-- ── 5. Clasificar unidades de un lote en variantes existentes ───────────────
-- p_items: [{ "destination":"piso"|"almacen", "productId":"<uuid>",
--             "locationId":"<uuid>"|null, "qty": 5 }, ...]
-- Las variantes se crean ANTES desde el cliente (stock 0); acá solo entra el
-- stock. No genera transacciones nuevas: el egreso ya se registró al comprar
-- el lote, así que no se cuenta dos veces.
create or replace function public.classify_assorted_lot(
  p_company     uuid,
  p_lot_id      uuid,
  p_items       jsonb,
  p_user_name   text,
  p_client_date date default null,
  p_client_time text default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
  v_lot public.assorted_lots%rowtype;
  v_item jsonb;
  v_qty integer; v_sum integer := 0;
  v_dest text; v_pid uuid; v_loc uuid; v_loc_name text;
  v_name text; v_sku text; v_stock numeric; v_min numeric; v_cost numeric; v_new_stock numeric;
  v_wh_stock numeric;
  v_new_classified integer;
begin
  if not (public.has_perm(p_company,'registrar_compras') or public.has_perm(p_company,'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No hay prendas para clasificar.';
  end if;

  select * into v_lot from public.assorted_lots
    where id = p_lot_id and company_id = p_company for update;
  if not found then raise exception 'El lote no existe.'; end if;
  if v_lot.status = 'anulado' then raise exception 'Este lote fue anulado.'; end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'qty')::integer;
    if v_qty is null or v_qty <= 0 then raise exception 'Cada cantidad debe ser mayor que cero.'; end if;
    v_sum := v_sum + v_qty;
  end loop;

  if v_lot.qty_classified + v_sum > v_lot.qty_total then
    raise exception 'Solo quedan % unidades por clasificar en este lote (intentaste %).',
      v_lot.qty_total - v_lot.qty_classified, v_sum;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_dest := v_item->>'destination';
    v_pid  := (v_item->>'productId')::uuid;
    v_qty  := (v_item->>'qty')::integer;

    if v_dest = 'piso' then
      select name, sku, stock, min_stock, cost into v_name, v_sku, v_stock, v_min, v_cost
        from public.products where id = v_pid and company_id = p_company for update;
      if not found then raise exception 'Una de las prendas ya no existe.'; end if;
      v_new_stock := v_stock + v_qty;
      update public.products
         set stock = v_new_stock,
             cost = case when v_stock > 0 and coalesce(v_cost,0) > 0
                         then round((v_stock * v_cost + v_qty * v_lot.unit_cost) / v_new_stock, 2)
                         else v_lot.unit_cost end,
             status = public._stock_status(v_new_stock, v_min), updated_at = now()
       where id = v_pid;
      insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
        values (p_company, v_pid, v_date, 'Lote surtido', v_qty, p_user_name, v_lot.description);
      v_loc := null;

    elsif v_dest = 'almacen' then
      v_loc := (v_item->>'locationId')::uuid;
      if v_loc is null then raise exception 'Elige la ubicación de almacén.'; end if;
      select name into v_loc_name from public.warehouse_locations
        where id = v_loc and company_id = p_company;
      if not found then raise exception 'La ubicación de almacén no existe.'; end if;
      select name, sku, cost into v_name, v_sku, v_cost
        from public.warehouse_products where id = v_pid and company_id = p_company for update;
      if not found then raise exception 'Una de las prendas ya no existe en el almacén.'; end if;
      select coalesce(sum(qty),0) into v_wh_stock
        from public.warehouse_stock where company_id = p_company and product_id = v_pid;
      update public.warehouse_products
         set cost = case when v_wh_stock > 0 and coalesce(v_cost,0) > 0
                         then round((v_wh_stock * v_cost + v_qty * v_lot.unit_cost) / (v_wh_stock + v_qty), 2)
                         else v_lot.unit_cost end,
             updated_at = now()
       where id = v_pid;
      perform public.add_warehouse_movement(
        p_company => p_company, p_type => 'entrada',
        p_product_id => v_pid, p_product_name => v_name, p_sku => v_sku,
        p_qty => v_qty, p_to_location_id => v_loc, p_to_location_name => v_loc_name,
        p_reason => 'Lote surtido: ' || v_lot.description,
        p_user_name => p_user_name, p_pack_name => 'Prenda', p_pack_qty => 1,
        p_client_date => v_date, p_client_time => v_time
      );
    else
      raise exception 'Destino inválido.';
    end if;

    insert into public.assorted_lot_items (
      company_id, lot_id, destination, product_id, product_name, location_id, qty, unit_cost, created_by
    ) values (p_company, p_lot_id, v_dest, v_pid, v_name, v_loc, v_qty, v_lot.unit_cost, p_user_name);
  end loop;

  v_new_classified := v_lot.qty_classified + v_sum;
  update public.assorted_lots
     set qty_classified = v_new_classified,
         status = case when v_new_classified >= qty_total then 'clasificado' else 'pendiente' end,
         updated_at = now()
   where id = p_lot_id;

  return jsonb_build_object('classified', v_new_classified, 'remaining', v_lot.qty_total - v_new_classified);
end;
$$;

-- ── 5b. Anular un lote mal registrado ──────────────────────────────────────
-- Solo si NO se clasificó ninguna unidad (si ya entró stock, hay que ajustar
-- esas prendas a mano). Borra el egreso del lote de `transactions` para que
-- no cuente en el historial ni en las finanzas, y descuenta la compra de las
-- estadísticas del proveedor. La constancia queda en assorted_lots
-- (status='anulado' + quién, cuándo y por qué).
create or replace function public.cancel_assorted_lot(
  p_company   uuid,
  p_lot_id    uuid,
  p_reason    text,
  p_user_name text
)
returns void
language plpgsql security definer
set search_path = public
as $$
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
$$;

-- ── 5c. Devolución a proveedor desde el PISO DE VENTA ───────────────────────
-- Desde Almacén ya existía sell_warehouse_to_supplier (se reutiliza). Para el
-- piso de venta se guarda el products.id en supplier_sales.product_id; así
-- cancel_supplier_sale puede reponer el stock en el lugar correcto.
alter table public.supplier_sales add column if not exists product_id uuid;

-- El guard de UPDATE (0029) debe incluir product_id: si no, un usuario con
-- gestionar_proveedores podría cambiarlo por SQL directo y luego "cancelar"
-- para inflar el stock de OTRA prenda.
create or replace function public.supplier_sales_guard_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;   -- RPC SECURITY DEFINER / service_role / SQL editor
  end if;

  if (new.id, new.company_id, new.supplier, new.supplier_id, new.product, new.description,
      new.sku, new.qty, new.pack_name, new.pack_qty, new.unit_price, new.total,
      new.warehouse_product_id, new.location_id, new.location_name, new.date, new.product_id)
     is distinct from
     (old.id, old.company_id, old.supplier, old.supplier_id, old.product, old.description,
      old.sku, old.qty, old.pack_name, old.pack_qty, old.unit_price, old.total,
      old.warehouse_product_id, old.location_id, old.location_name, old.date, old.product_id) then
    raise exception 'Una venta a proveedor registrada no se edita: cancélala y registra una nueva.'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status
     and (new.status = 'Cancelado' or old.status = 'Cancelado') then
    raise exception 'Para cancelar una venta a proveedor usa "Cancelar": devuelve el stock a su lugar.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;
revoke all on function public.supplier_sales_guard_update() from public, anon;

create or replace function public.return_floor_to_supplier(
  p_company       uuid,
  p_product_id    uuid,
  p_qty           numeric,
  p_unit_price    numeric,
  p_supplier_id   uuid,
  p_supplier_name text,
  p_note          text,
  p_user_name     text,
  p_status        text default 'Entregado',
  p_client_date   date default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_date date := coalesce(p_client_date, current_date);
  v_status text := coalesce(nullif(p_status,''), 'Entregado');
  v_name text; v_sku text; v_desc text; v_stock numeric; v_min numeric; v_new numeric;
  v_sale_id uuid;
begin
  if not public.has_perm(p_company,'gestionar_proveedores') then
    raise exception 'No autorizado.';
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

  return v_sale_id;
end;
$$;

-- cancel_supplier_sale: igual que antes + repone el stock del piso si la
-- devolución salió de allí (product_id).
create or replace function public.cancel_supplier_sale(
  p_company     uuid,
  p_sale_id     uuid,
  p_user_name   text,
  p_client_date date default null,
  p_client_time text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_sale public.supplier_sales;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
  v_stock numeric; v_min numeric; v_new numeric;
begin
  if not public.has_perm(p_company,'gestionar_proveedores') then
    raise exception 'No autorizado.';
  end if;

  select * into v_sale from public.supplier_sales where id = p_sale_id and company_id = p_company for update;
  if not found then raise exception 'Venta no encontrada.'; end if;
  if v_sale.status = 'Cancelado' then return; end if;

  if v_sale.warehouse_product_id is not null and v_sale.location_id is not null then
    perform public.add_warehouse_movement(
      p_company            => p_company,
      p_type                => 'entrada',
      p_product_id          => v_sale.warehouse_product_id,
      p_product_name        => v_sale.product,
      p_sku                 => v_sale.sku,
      p_qty                 => v_sale.qty,
      p_to_location_id      => v_sale.location_id,
      p_to_location_name    => coalesce(v_sale.location_name,''),
      p_reason              => 'Devolución por venta cancelada (' || v_sale.supplier || ')',
      p_user_name           => p_user_name,
      p_pack_name           => v_sale.pack_name,
      p_pack_qty            => v_sale.pack_qty,
      p_client_date         => v_date,
      p_client_time         => v_time
    );
  end if;

  if v_sale.product_id is not null then
    select stock, min_stock into v_stock, v_min
      from public.products where id = v_sale.product_id and company_id = p_company for update;
    if found then
      v_new := v_stock + v_sale.qty;
      update public.products
         set stock = v_new, status = public._stock_status(v_new, v_min), updated_at = now()
       where id = v_sale.product_id;
      insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
        values (p_company, v_sale.product_id, v_date, 'Devolución anulada', v_sale.qty, p_user_name, v_sale.supplier);
    end if;
  end if;

  update public.supplier_sales set status = 'Cancelado', updated_at = now() where id = p_sale_id;
end;
$$;

-- ── 5d. Se quitan las RPC de limpieza de "duplicados por costo" (abarrotes) ──
-- El flujo que las usaba ya no existe (ahora el costo es promedio ponderado).
-- Eran SECURITY DEFINER y permitían borrar productos con stock 0 a quien solo
-- tuviera registrar_compras, saltándose eliminar_registros: se retiran.
drop function if exists public.cleanup_zero_stock_products(uuid, text);
drop function if exists public.cleanup_zero_stock_warehouse_products(uuid, text);

-- ── 5e. Seguridad: stock y estadísticas solo cambian por funciones auditadas ──
-- Hallazgo de auditoría: un empleado con SOLO el permiso crear_productos podía
-- insertar una prenda con stock=5000 directo por API (sin historial ni compra)
-- y venderla ("stock fantasma"); el UPDATE directo del stock ya estaba
-- bloqueado (0028), pero el INSERT no. Todo el frontend inserta con stock 0 y
-- carga el stock por funciones (adjust_product_stock / record_*), así que se
-- fuerza stock=0 en INSERT para quien llega por API (authenticated/anon). Las
-- funciones SECURITY DEFINER no se ven afectadas (current_user = dueño).
create or replace function public.products_zero_stock_on_insert()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.stock := 0;
  end if;
  -- El estado SIEMPRE se deriva del stock (no se confía en lo que mande quien inserta).
  new.status := public._stock_status(coalesce(new.stock, 0), coalesce(new.min_stock, 0));
  return new;
end;
$$;
revoke all on function public.products_zero_stock_on_insert() from public, anon;
drop trigger if exists trg_products_zero_stock_on_insert on public.products;
create trigger trg_products_zero_stock_on_insert
  before insert on public.products
  for each row execute function public.products_zero_stock_on_insert();

-- Mismo criterio para las estadísticas del proveedor (órdenes, gastado, última
-- orden): las actualizan las funciones de compra; por API no se editan.
create or replace function public.suppliers_guard_stats()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.total_orders := 0;
    new.total_spent  := 0;
    return new;
  end if;
  if (new.total_orders, new.total_spent, new.last_order)
     is distinct from (old.total_orders, old.total_spent, old.last_order) then
    raise exception 'Las estadísticas del proveedor (órdenes, total gastado) las actualizan las compras; no se editan.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.suppliers_guard_stats() from public, anon;
drop trigger if exists trg_suppliers_guard_stats on public.suppliers;
create trigger trg_suppliers_guard_stats
  before insert or update on public.suppliers
  for each row execute function public.suppliers_guard_stats();

-- ── 6. Privilegios: solo usuarios autenticados ejecutan las RPC ─────────────
revoke all on function public.record_garment_purchase(uuid,uuid,text,text,uuid,uuid,numeric,numeric,text,text,text,date,text) from public, anon;
revoke all on function public.record_assorted_purchase(uuid,uuid,text,text,numeric,numeric,text,text,text,date,text) from public, anon;
revoke all on function public.classify_assorted_lot(uuid,uuid,jsonb,text,date,text) from public, anon;
revoke all on function public.return_floor_to_supplier(uuid,uuid,numeric,numeric,uuid,text,text,text,text,date) from public, anon;
grant execute on function public.return_floor_to_supplier(uuid,uuid,numeric,numeric,uuid,text,text,text,text,date) to authenticated;
revoke all on function public.cancel_assorted_lot(uuid,uuid,text,text) from public, anon;
grant execute on function public.cancel_assorted_lot(uuid,uuid,text,text) to authenticated;
grant execute on function public.record_garment_purchase(uuid,uuid,text,text,uuid,uuid,numeric,numeric,text,text,text,date,text) to authenticated;
grant execute on function public.record_assorted_purchase(uuid,uuid,text,text,numeric,numeric,text,text,text,date,text) to authenticated;
grant execute on function public.classify_assorted_lot(uuid,uuid,jsonb,text,date,text) to authenticated;
