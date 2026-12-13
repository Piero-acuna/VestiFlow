-- ═══════════════════════════════════════════════════════════════════════════
-- PENDIENTES 0040 → 0043 — pega TODO esto en Supabase → SQL Editor → Run.
--   0040  celular del usuario (Panel → Mis Datos)
--   0041  viáticos / envío en las compras
--   0042  base de la facturación electrónica (tablas)
--   0043  emisión DIRECTA a SUNAT (emisor, certificado, clave SOL, ambientes, archivos del comprobante)
-- Es seguro ejecutarlo más de una vez (usa IF NOT EXISTS / CREATE OR REPLACE) y en este orden.
-- Requiere que ya estén aplicadas las migraciones anteriores (0001 … 0039).
-- ═══════════════════════════════════════════════════════════════════════════


-- ───────────────────────── 0040_user_phone.sql ─────────────────────────
-- ─────────────────────────────────────────────────────────────────────────────
-- 0040_user_phone.sql
-- Celular del usuario (Panel → Mis Datos → "Celular · Agregar").
--
-- Cada usuario (Dueño o empleado) puede editar SOLO su propio celular. No se abre
-- ningún UPDATE directo: la política users_update es solo del Dueño y el trigger
-- enforce_users_update limita qué columnas puede tocar, así que el cambio pasa
-- por esta función (SECURITY DEFINER, fija el usuario con auth.uid()).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.users
  add column if not exists phone text;

alter table public.users drop constraint if exists users_phone_format;
alter table public.users
  add constraint users_phone_format
  check (phone is null or phone ~ '^\+?[0-9 ()-]{6,20}$');

create or replace function public.set_my_phone(p_phone text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if auth.uid() is null then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9 ()-]{6,20}$' then
    raise exception 'El celular no es válido. Usa solo números (puedes iniciar con +).' using errcode = '22023';
  end if;

  update public.users
     set phone = v_phone, updated_at = now()
   where id = auth.uid();
  if not found then
    raise exception 'No se encontró tu perfil.' using errcode = 'P0002';
  end if;
  return v_phone;
end;
$$;

revoke all on function public.set_my_phone(text) from public, anon;
grant execute on function public.set_my_phone(text) to authenticated;

-- ───────────────────────── 0041_purchase_extra_costs.sql ─────────────────────────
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

-- ───────────────────────── 0042_einvoice_sunat.sql ─────────────────────────
-- ═══════════════════════════════════════════════════════════════════════════
-- 0042_einvoice_sunat.sql — FACTURACIÓN ELECTRÓNICA SUNAT (boleta / factura)
--
-- La emisión pasa por un PSE/OSE autorizado por SUNAT (hoy: Nubefact). Cada
-- empresa usa SU propia cuenta (RUTA + TOKEN). Diseño:
--   · company_einvoice_settings → credenciales. El TOKEN se guarda CIFRADO
--     (AES-256-GCM, lo cifra el servidor) y esta tabla NO es legible ni
--     escribible desde el navegador (solo service_role). El navegador lee lo
--     no secreto con get_einvoice_public().
--   · einvoice_counters → correlativo por empresa+serie, atómico (sin saltos
--     ni repetidos aunque dos cajeros emitan a la vez).
--   · electronic_documents → un comprobante por venta (source_key único: la
--     misma venta no se puede facturar dos veces). Solo el servidor escribe.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Credenciales y series ───────────────────────────────────────────────────
create table if not exists public.company_einvoice_settings (
  company_id       uuid primary key references public.companies(id) on delete cascade,
  provider         text not null default 'nubefact' check (provider in ('nubefact')),
  enabled          boolean not null default false,
  api_url          text,
  token_enc        text,                      -- AES-256-GCM (v1:iv:tag:cifrado). Jamás en claro.
  token_last4      text,
  serie_boleta     text not null default 'B001' check (serie_boleta  ~ '^B[A-Z0-9]{3}$'),
  serie_factura    text not null default 'F001' check (serie_factura ~ '^F[A-Z0-9]{3}$'),
  send_to_customer boolean not null default true,
  updated_by       text,
  updated_at       timestamptz not null default now()
);
alter table public.company_einvoice_settings enable row level security;
revoke all on public.company_einvoice_settings from anon, authenticated;   -- sin políticas: solo service_role

-- ── Correlativos ────────────────────────────────────────────────────────────
create table if not exists public.einvoice_counters (
  company_id  uuid not null references public.companies(id) on delete cascade,
  serie       text not null,
  last_number integer not null default 0 check (last_number >= 0),
  primary key (company_id, serie)
);
alter table public.einvoice_counters enable row level security;
revoke all on public.einvoice_counters from anon, authenticated;

create or replace function public.allocate_einvoice_number(p_company uuid, p_serie text)
returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_n integer;
begin
  insert into public.einvoice_counters (company_id, serie, last_number)
  values (p_company, p_serie, 1)
  on conflict (company_id, serie) do update set last_number = public.einvoice_counters.last_number + 1
  returning last_number into v_n;
  return v_n;
end;
$$;
revoke all on function public.allocate_einvoice_number(uuid, text) from public, anon, authenticated;
grant execute on function public.allocate_einvoice_number(uuid, text) to service_role;

-- ── Comprobantes emitidos ───────────────────────────────────────────────────
create table if not exists public.electronic_documents (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references public.companies(id) on delete cascade,
  doc_type            text not null check (doc_type in ('boleta','factura')),
  serie               text not null,
  numero              integer not null check (numero > 0),
  status              text not null default 'pending' check (status in ('pending','issued','error')),
  source_ids          uuid[] not null,
  source_key          text not null,           -- md5 de los ids ordenados: 1 comprobante por venta
  customer_doc_type   text not null,           -- 6 RUC · 1 DNI · 4 CE · 7 pasaporte · - varios
  customer_doc_number text not null,
  customer_name       text not null,
  customer_address    text,
  customer_email      text,
  currency            text not null default 'PEN',
  total_gravada       numeric(14,2) not null,
  total_igv           numeric(14,2) not null,
  total               numeric(14,2) not null,
  public_url          text,
  pdf_url             text,
  xml_url             text,
  cdr_url             text,
  sunat_accepted      boolean,
  sunat_code          text,
  sunat_description   text,
  doc_hash            text,
  qr_text             text,
  error_message       text,
  request_payload     jsonb,
  created_by          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (company_id, serie, numero),
  unique (company_id, source_key),
  check (doc_type <> 'factura' or customer_doc_type = '6')
);
create index if not exists electronic_documents_company_idx
  on public.electronic_documents(company_id, created_at desc);

alter table public.electronic_documents enable row level security;
drop policy if exists electronic_documents_select on public.electronic_documents;
create policy electronic_documents_select on public.electronic_documents
  for select using (
    public.has_perm(company_id, 'registrar_ventas')
    or public.has_perm(company_id, 'ver_metricas_financieras')
  );
revoke insert, update, delete on public.electronic_documents from anon, authenticated;

do $$ begin
  alter publication supabase_realtime add table public.electronic_documents;
exception when duplicate_object then null; when undefined_object then null;
end $$;

-- ── Lectura NO secreta de la configuración (para el Panel y el POS) ─────────
create or replace function public.get_einvoice_public(p_company uuid)
returns jsonb
language plpgsql security definer stable
set search_path = public, pg_temp
as $$
declare s public.company_einvoice_settings%rowtype;
begin
  if auth.uid() is null
     or not (public.has_perm(p_company, 'registrar_ventas') or public.has_perm(p_company, 'ver_metricas_financieras')) then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;
  select * into s from public.company_einvoice_settings where company_id = p_company;
  if not found then
    return jsonb_build_object('configured', false, 'enabled', false, 'serie_boleta', 'B001', 'serie_factura', 'F001',
                              'send_to_customer', true, 'has_token', false, 'api_url', null, 'token_last4', null);
  end if;
  return jsonb_build_object(
    'configured', s.api_url is not null and s.token_enc is not null,
    'enabled', s.enabled and s.api_url is not null and s.token_enc is not null,
    'provider', s.provider, 'api_url', s.api_url, 'has_token', s.token_enc is not null, 'token_last4', s.token_last4,
    'serie_boleta', s.serie_boleta, 'serie_factura', s.serie_factura, 'send_to_customer', s.send_to_customer);
end;
$$;
revoke all on function public.get_einvoice_public(uuid) from public, anon;
grant execute on function public.get_einvoice_public(uuid) to authenticated;

-- ───────────────────────── 0043_einvoice_direct_sunat.sql ─────────────────────────
-- ═══════════════════════════════════════════════════════════════════════════
-- 0043_einvoice_direct_sunat.sql — EMISIÓN DIRECTA A SUNAT (sin proveedor intermedio)
--
-- Reemplaza el modelo "Nubefact" de 0042: el servidor arma el XML UBL 2.1, lo firma con el
-- certificado digital de la empresa y lo envía al servicio SOAP de SUNAT.
--   · company_einvoice_settings → datos del emisor + credenciales SOL + certificado (.pfx).
--     Clave SOL, .pfx y su clave se guardan CIFRADOS (AES-256-GCM) por el servidor; esta tabla
--     sigue sin ser legible ni escribible desde el navegador.
--   · ambiente 'beta' (pruebas de SUNAT, sin validez tributaria) o 'produccion'. Los correlativos
--     y "una venta = un comprobante" van POR AMBIENTE: probar en beta no gasta números reales.
--   · electronic_document_files → XML firmado, CDR y datos para reimprimir el PDF (el XML debe
--     conservarse; va aparte para no cargar la lista de comprobantes en tiempo real).
-- Es seguro ejecutarla más de una vez.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Configuración: fuera lo del proveedor, dentro lo de SUNAT ───────────────
alter table public.company_einvoice_settings
  drop column if exists provider,
  drop column if exists api_url,
  drop column if exists token_enc,
  drop column if exists token_last4,
  drop column if exists send_to_customer;

alter table public.company_einvoice_settings
  add column if not exists environment     text not null default 'beta',
  add column if not exists ruc             text,
  add column if not exists razon_social    text,
  add column if not exists nombre_comercial text,
  add column if not exists direccion       text,
  add column if not exists ubigeo          text,
  add column if not exists departamento    text,
  add column if not exists provincia       text,
  add column if not exists distrito        text,
  add column if not exists cod_local       text not null default '0000',
  add column if not exists sol_user        text,
  add column if not exists sol_pass_enc    text,      -- AES-256-GCM
  add column if not exists cert_pfx_enc    text,      -- AES-256-GCM (el .pfx en base64)
  add column if not exists cert_pass_enc   text,      -- AES-256-GCM
  add column if not exists cert_subject    text,
  add column if not exists cert_not_after  timestamptz;

alter table public.company_einvoice_settings drop constraint if exists company_einvoice_settings_env_chk;
alter table public.company_einvoice_settings add constraint company_einvoice_settings_env_chk check (environment in ('beta','produccion'));
alter table public.company_einvoice_settings drop constraint if exists company_einvoice_settings_ruc_chk;
alter table public.company_einvoice_settings add constraint company_einvoice_settings_ruc_chk check (ruc is null or ruc ~ '^[0-9]{11}$');
alter table public.company_einvoice_settings drop constraint if exists company_einvoice_settings_ubigeo_chk;
alter table public.company_einvoice_settings add constraint company_einvoice_settings_ubigeo_chk check (ubigeo is null or ubigeo ~ '^[0-9]{6}$');
alter table public.company_einvoice_settings drop constraint if exists company_einvoice_settings_codlocal_chk;
alter table public.company_einvoice_settings add constraint company_einvoice_settings_codlocal_chk check (cod_local ~ '^[0-9]{4}$');

-- ── Correlativos por ambiente ───────────────────────────────────────────────
alter table public.einvoice_counters add column if not exists environment text not null default 'beta';
alter table public.einvoice_counters drop constraint if exists einvoice_counters_pkey;
alter table public.einvoice_counters add primary key (company_id, environment, serie);

drop function if exists public.allocate_einvoice_number(uuid, text);
create or replace function public.allocate_einvoice_number(p_company uuid, p_serie text, p_env text)
returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_n integer;
begin
  if p_env not in ('beta','produccion') then raise exception 'Ambiente inválido.'; end if;
  insert into public.einvoice_counters (company_id, environment, serie, last_number)
  values (p_company, p_env, p_serie, 1)
  on conflict (company_id, environment, serie) do update set last_number = public.einvoice_counters.last_number + 1
  returning last_number into v_n;
  return v_n;
end;
$$;
revoke all on function public.allocate_einvoice_number(uuid, text, text) from public, anon, authenticated;
grant execute on function public.allocate_einvoice_number(uuid, text, text) to service_role;

-- ── Comprobantes: ambiente, fecha de emisión y sin enlaces de terceros ──────
alter table public.electronic_documents
  drop column if exists public_url,
  drop column if exists pdf_url,
  drop column if exists xml_url,
  drop column if exists cdr_url,
  drop column if exists request_payload;
alter table public.electronic_documents
  add column if not exists environment text not null default 'beta',
  add column if not exists issue_date  date,
  add column if not exists issue_time  text;

alter table public.electronic_documents drop constraint if exists electronic_documents_env_chk;
alter table public.electronic_documents add constraint electronic_documents_env_chk check (environment in ('beta','produccion'));
-- número y venta únicos POR AMBIENTE
alter table public.electronic_documents drop constraint if exists electronic_documents_company_id_serie_numero_key;
alter table public.electronic_documents drop constraint if exists electronic_documents_company_id_source_key_key;
alter table public.electronic_documents drop constraint if exists electronic_documents_env_serie_numero_key;
alter table public.electronic_documents drop constraint if exists electronic_documents_env_source_key;
alter table public.electronic_documents add constraint electronic_documents_env_serie_numero_key unique (company_id, environment, serie, numero);
alter table public.electronic_documents add constraint electronic_documents_env_source_key unique (company_id, environment, source_key);

-- ── Archivos del comprobante (XML firmado, CDR, datos del PDF) ──────────────
create table if not exists public.electronic_document_files (
  document_id   uuid primary key references public.electronic_documents(id) on delete cascade,
  company_id    uuid not null references public.companies(id) on delete cascade,
  xml_signed    text,
  cdr_xml       text,
  document_data jsonb,
  created_at    timestamptz not null default now()
);
alter table public.electronic_document_files enable row level security;
drop policy if exists electronic_document_files_select on public.electronic_document_files;
create policy electronic_document_files_select on public.electronic_document_files
  for select using (
    public.has_perm(company_id, 'registrar_ventas')
    or public.has_perm(company_id, 'ver_metricas_financieras')
  );
revoke insert, update, delete on public.electronic_document_files from anon, authenticated;

-- ── Lectura NO secreta de la configuración (Panel y POS) ────────────────────
create or replace function public.get_einvoice_public(p_company uuid)
returns jsonb
language plpgsql security definer stable
set search_path = public, pg_temp
as $$
declare
  s public.company_einvoice_settings%rowtype;
  v_ready boolean;
begin
  if auth.uid() is null
     or not (public.has_perm(p_company, 'registrar_ventas') or public.has_perm(p_company, 'ver_metricas_financieras')) then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;
  select * into s from public.company_einvoice_settings where company_id = p_company;
  if not found then
    return jsonb_build_object('configured', false, 'enabled', false, 'environment', 'beta', 'serie_boleta', 'B001', 'serie_factura', 'F001',
                              'cod_local', '0000', 'has_cert', false, 'has_sol', false);
  end if;
  v_ready := s.ruc is not null and s.razon_social is not null and s.direccion is not null and s.ubigeo is not null
             and s.cert_pfx_enc is not null and s.cert_pass_enc is not null
             and (s.environment = 'beta' or (s.sol_user is not null and s.sol_pass_enc is not null));
  return jsonb_build_object(
    'configured', v_ready, 'enabled', s.enabled and v_ready, 'environment', s.environment,
    'ruc', s.ruc, 'razon_social', s.razon_social, 'nombre_comercial', s.nombre_comercial, 'direccion', s.direccion,
    'ubigeo', s.ubigeo, 'departamento', s.departamento, 'provincia', s.provincia, 'distrito', s.distrito, 'cod_local', s.cod_local,
    'sol_user', s.sol_user, 'has_sol', s.sol_pass_enc is not null,
    'has_cert', s.cert_pfx_enc is not null, 'cert_subject', s.cert_subject, 'cert_not_after', s.cert_not_after,
    'serie_boleta', s.serie_boleta, 'serie_factura', s.serie_factura);
end;
$$;
revoke all on function public.get_einvoice_public(uuid) from public, anon;
grant execute on function public.get_einvoice_public(uuid) to authenticated;

-- Para que la API vea las funciones nuevas de inmediato:
notify pgrst, 'reload schema';
