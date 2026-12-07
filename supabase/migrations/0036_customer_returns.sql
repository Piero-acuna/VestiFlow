-- ═══════════════════════════════════════════════════════════════════════════
-- 0036_customer_returns.sql — DEVOLUCIÓN DE CLIENTE (tienda de ropa)
--
-- Hasta ahora el sistema no tenía forma de devolver una prenda a un cliente
-- (cancel_sale existía en la base pero ninguna pantalla lo llamaba, y trabaja
-- sobre `sales`, no sobre las ventas reales que viven en `transactions`).
--
-- DISEÑO CONTABLE (decisión): la devolución es un movimiento NUEVO
-- (type='devolucion_cliente', fecha de HOY, vinculado a la venta original),
-- NO una edición de la venta. Así el cierre de cada día cuadra con el dinero
-- que realmente salió ese día, y el historial no se reescribe. Los totales
-- (panel, historial y gráficos) restan estos movimientos de los ingresos.
--
--   · transactions.product_id        → qué prenda se vendió (record_sale lo guarda).
--   · transactions.returned_qty      → unidades ya devueltas de esa venta (≤ qty).
--   · transactions.ref_transaction_id→ en la devolución, la venta original.
--   · record_customer_return()       → permiso `eliminar_registros` (el mismo que
--     exigía cancel_sale): un cajero no puede devolver dinero por sí solo.
--   · reembolso proporcional y exacto: la suma de devoluciones parciales de una
--     venta nunca supera su total.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.transactions
  add column if not exists product_id uuid,
  add column if not exists returned_qty numeric(14,3) not null default 0,
  add column if not exists ref_transaction_id uuid references public.transactions(id) on delete set null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'transactions_returned_qty_chk') then
    alter table public.transactions
      add constraint transactions_returned_qty_chk check (returned_qty >= 0 and returned_qty <= qty);
  end if;
end $$;

create index if not exists transactions_ref_tx_idx
  on public.transactions(ref_transaction_id) where ref_transaction_id is not null;
create index if not exists transactions_product_id_idx
  on public.transactions(company_id, product_id) where product_id is not null;

-- ── record_sale: igual que antes + guarda product_id en cada línea ─────────
CREATE OR REPLACE FUNCTION public.record_sale(p_company uuid, p_cart jsonb, p_user_name text, p_client_name text DEFAULT 'Cliente'::text, p_payment_method text DEFAULT 'Efectivo'::text, p_client_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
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

  return to_jsonb(v_tx_ids);
end;
$function$;

-- ── Resumen del panel: ventas del día NETAS de devoluciones ───────────────
CREATE OR REPLACE FUNCTION public.dashboard_transactions_summary(p_company uuid, p_client_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_date date := coalesce(p_client_date, current_date);
  v_result jsonb;
begin
  select jsonb_build_object(
    'salesToday', (
      select jsonb_build_object('count', count(*) filter (where type = 'venta'),
                                'total', coalesce(sum(case when type = 'venta' then total else -total end), 0))
      from public.transactions
      where company_id = p_company and type in ('venta', 'devolucion_cliente') and date = v_date
    ),
    'purchasesToday', (
      select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0))
      from public.transactions
      where company_id = p_company and type = 'compra' and date = v_date
    ),
    'recent', (
      select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) from (
        select id, type, date, product, sku, qty, total, client, supplier, created_at
        from public.transactions
        where company_id = p_company and type in ('venta', 'compra', 'devolucion_cliente')
        order by created_at desc
        limit 5
      ) r
    ),
    -- Un renglón por SKU (o nombre, si no tiene SKU) con el total vendido —
    -- el ranking top/menos-vendidos en sí lo sigue armando el JS en
    -- DashboardModule.jsx (misma lógica de siempre), pero ahora ordenando
    -- ~cientos de productos en vez de potencialmente miles de transacciones.
    'topProductsAgg', (
      select coalesce(jsonb_agg(row_to_json(a)), '[]'::jsonb) from (
        select coalesce(sku, product) as key, max(product) as name,
               sum(case when type = 'venta' then qty else -qty end) as qty
        from public.transactions
        where company_id = p_company and type in ('venta', 'devolucion_cliente')
        group by coalesce(sku, product)
      ) a
    )
  ) into v_result;

  return v_result;
end;
$function$;

-- ── Devolver (total o parcialmente) una venta ─────────────────────────────
create or replace function public.record_customer_return(
  p_company        uuid,
  p_transaction_id uuid,
  p_qty            numeric,
  p_restock        boolean,
  p_refund_method  text,
  p_reason         text,
  p_user_name      text,
  p_client_date    date default null,
  p_client_time    text default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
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

  return jsonb_build_object('transaction_id', v_ret_id, 'refund', v_refund, 'restocked', v_restocked);
end;
$$;

revoke all on function public.record_customer_return(uuid,uuid,numeric,boolean,text,text,text,date,text) from public, anon;
grant execute on function public.record_customer_return(uuid,uuid,numeric,boolean,text,text,text,date,text) to authenticated;

-- ── Visibilidad: la devolución es un evento del lado de ventas ─────────────
-- Antes, un usuario con `registrar_ventas` veía solo type='venta'. Para que la
-- devolución aparezca en su historial junto a la venta que corrige, se agrega
-- type='devolucion_cliente' con el mismo permiso (el resto de la política queda igual).
drop policy if exists transactions_select on public.transactions;
create policy transactions_select on public.transactions
  for select using (
    public.has_perm(company_id, 'ver_metricas_financieras')
    or (type = 'venta' and public.has_perm(company_id, 'registrar_ventas'))
    or (type = 'devolucion_cliente' and public.has_perm(company_id, 'registrar_ventas'))
    or (type = 'compra' and public.has_perm(company_id, 'registrar_compras'))
  );
