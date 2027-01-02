-- VestiFlow 2.26.0. SOLO en un proyecto Supabase nuevo. No aplicar a la base migrada.
begin;
do $guard$
begin
 if exists(select from pg_tables where schemaname='public') then raise exception 'Se requiere un proyecto nuevo sin tablas en public'; end if;
end $guard$;

-- 0001_schema.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0001_schema.sql — Invenxio: Firestore → Postgres (Supabase)
--
-- Mapeo de colecciones Firestore → tablas Postgres:
--   users/{uid}                                  → public.users
--   companies/{companyId}                        → public.companies
--   companies/{id}/meta/subscription             → public.subscriptions
--   companies/{id}/meta/invoiceCounter            → public.invoice_counters
--   companies/{id}/products/{id}                 → public.products
--   companies/{id}/products/{id}/history/{id}    → public.product_history
--   companies/{id}/suppliers/{id}                → public.suppliers
--   companies/{id}/transactions/{id}              → public.transactions
--   companies/{id}/supplierSales/{id}             → public.supplier_sales
--   companies/{id}/warehouseLocations/{id}        → public.warehouse_locations
--   companies/{id}/warehouseStock/{id}            → public.warehouse_stock
--   companies/{id}/warehouseMovements/{id}        → public.warehouse_movements
--   companies/{id}/warehouseProducts/{id}         → public.warehouse_products
--
-- Convención: TODAS las columnas van en snake_case (idiomático en Postgres).
-- La capa de servicios en el frontend (src/services/firestore/*.js) convierte
-- automáticamente snake_case ⇄ camelCase, así que ningún componente de React
-- tiene que cambiar sus nombres de campo.
--
-- IMPORTANTE sobre "companyId": igual que en Firestore, el id de la empresa
-- ES el uid del Dueño fundador (no un uuid random) — así el Dueño siempre
-- sabe su propio companyId sin tener que leer nada primero. Por eso
-- companies.id NO tiene default: siempre se inserta explícitamente = auth.uid().
-- ═══════════════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto;   -- gen_random_uuid()

-- ── COMPANIES ────────────────────────────────────────────────────────────
create table public.companies (
  id                uuid primary key,                 -- == owner_id == uid del fundador
  owner_id          uuid not null references auth.users(id) on delete cascade,
  name              text not null,
  plan              text not null default 'free',
  country           text not null default 'PE',
  payment_gateway   text not null default 'culqi',
  currency_code     text not null default 'PEN',
  currency_symbol   text not null default 'S/',
  billing           jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz
);
comment on table public.companies is 'Empresa (tenant). id == owner_id por diseño.';

-- ── USERS (perfil de app; auth.users ya tiene la cuenta de login) ─────────
create table public.users (
  id            uuid primary key references auth.users(id) on delete cascade,
  company_id    uuid not null references public.companies(id) on delete cascade,
  name          text not null,
  email         text not null,
  role          text not null check (role in ('owner','empleado')),
  permissions   jsonb not null default '{}'::jsonb,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz
);
create index users_company_id_idx on public.users(company_id);
comment on table public.users is 'Perfil de app de cada usuario. role=owner tiene todos los permisos implícitos.';

-- Ahora que existe public.users, agregamos el FK que faltaba en companies
-- (owner_id ya referencia auth.users, así que no hay dependencia circular
-- real entre companies/users — se podía crear en cualquier orden).

-- ── SUBSCRIPTIONS (companies/{id}/meta/subscription) ──────────────────────
create table public.subscriptions (
  company_id            uuid primary key references public.companies(id) on delete cascade,
  status                text not null,               -- 'trial' | 'active' | 'expired' | ...
  plan                  text not null,                -- 'trial' | 'monthly' | 'cortesia'
  trial_ends_at         timestamptz,
  paid_until            timestamptz,
  payment_gateway       text,
  currency_code         text,
  last_payment_at       timestamptz,
  last_charge_id        text,
  granted_manually_at   timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz
);
comment on table public.subscriptions is 'Solo lectura desde el cliente. Solo lo escribe el backend con service_role (pagos, courtesy grant) — ver RLS.';

-- ── INVOICE COUNTERS (companies/{id}/meta/invoiceCounter) ─────────────────
create table public.invoice_counters (
  company_id  uuid primary key references public.companies(id) on delete cascade,
  value       integer not null default 0,
  updated_at  timestamptz
);

-- ── PRODUCTS (catálogo de tienda) ──────────────────────────────────────────
create table public.products (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  name         text not null,
  sku          text,
  description  text,
  category     text,
  price        numeric(14,2) not null default 0,
  cost         numeric(14,2) not null default 0,
  stock        numeric(14,3) not null default 0,
  min_stock    numeric(14,3) not null default 0,
  status       text not null default 'En Stock',      -- 'En Stock' | 'Stock Bajo' | 'Agotado'
  created_at   timestamptz not null default now(),
  updated_at   timestamptz
);
create index products_company_id_idx on public.products(company_id);

-- ── PRODUCT HISTORY (log inmutable, subcolección) ──────────────────────────
create table public.product_history (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  product_id   uuid not null references public.products(id) on delete cascade,
  date         date not null,
  action       text not null,
  qty          numeric(14,3) not null,
  user_name    text,
  note         text,
  created_at   timestamptz not null default now()
);
create index product_history_product_id_idx on public.product_history(product_id, created_at desc);

-- ── SUPPLIERS ───────────────────────────────────────────────────────────────
create table public.suppliers (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  name          text not null,
  contact_name  text,
  phone         text,
  email         text,
  address       text,
  notes         text,
  total_orders  integer not null default 0,
  total_spent   numeric(14,2) not null default 0,
  last_order    text default '—',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz
);
create index suppliers_company_id_idx on public.suppliers(company_id);

-- ── TRANSACTIONS (ventas y compras — log inmutable) ────────────────────────
create table public.transactions (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id) on delete cascade,
  type           text not null,                 -- 'venta' | 'compra'
  target         text,                           -- 'almacen' cuando aplica
  date           date not null,
  time           text,
  product        text not null,
  sku            text,
  description    text,
  qty            numeric(14,3) not null,
  unit_cost      numeric(14,2),
  unit_price     numeric(14,2),
  total          numeric(14,2) not null default 0,
  supplier       text,
  client         text,
  note           text,
  created_by     text,
  pack_mode      boolean not null default false,
  pack_qty       numeric(14,3),
  pack_name      text,
  base_unit_name text,
  location_id    uuid,
  location_name  text,
  created_at     timestamptz not null default now()
);
create index transactions_company_id_idx on public.transactions(company_id, created_at desc);

-- ── SUPPLIER SALES (almacén → proveedor) ───────────────────────────────────
create table public.supplier_sales (
  id                    uuid primary key default gen_random_uuid(),
  company_id            uuid not null references public.companies(id) on delete cascade,
  supplier              text not null,
  product               text not null,
  description           text,
  sku                   text,
  qty                   numeric(14,3) not null,
  pack_name             text,
  pack_qty              numeric(14,3),
  unit_price            numeric(14,2) not null default 0,
  total                 numeric(14,2) not null default 0,
  status                text not null default 'Entregado',   -- 'Entregado' | 'Cancelado' | ...
  note                  text,
  warehouse_product_id  uuid,
  location_id           uuid,
  location_name         text,
  date                  date not null default current_date,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz
);
create index supplier_sales_company_id_idx on public.supplier_sales(company_id, created_at desc);

-- ── WAREHOUSE LOCATIONS ─────────────────────────────────────────────────────
create table public.warehouse_locations (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  name         text not null,
  description  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz
);
create index warehouse_locations_company_id_idx on public.warehouse_locations(company_id);

-- ── WAREHOUSE STOCK (qty por producto+ubicación) ───────────────────────────
create table public.warehouse_stock (
  id             text primary key,           -- `${product_id}__${location_id}`, igual que en Firestore
  company_id     uuid not null references public.companies(id) on delete cascade,
  product_id     uuid not null,
  product_name   text,
  sku            text,
  location_id    uuid not null references public.warehouse_locations(id) on delete cascade,
  location_name  text,
  qty            numeric(14,3) not null default 0,
  updated_at     timestamptz
);
create index warehouse_stock_company_id_idx on public.warehouse_stock(company_id);
create index warehouse_stock_product_idx on public.warehouse_stock(company_id, product_id);

-- ── WAREHOUSE MOVEMENTS (log inmutable) ────────────────────────────────────
create table public.warehouse_movements (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references public.companies(id) on delete cascade,
  type                 text not null,      -- 'entrada' | 'salida' | 'traslado' | 'envio_inventario'
  product_id           uuid not null,
  product_name         text,
  sku                  text,
  qty                  numeric(14,3) not null,
  unit_qty             numeric(14,3),
  from_location_id     uuid,
  from_location_name   text,
  to_location_id       uuid,
  to_location_name     text,
  store_product_id     uuid,
  store_product_name   text,
  reason               text,
  user_name            text,
  date                 date not null,
  time                 text,
  pack_name            text,
  pack_qty             numeric(14,3),
  pack_price           numeric(14,2),
  created_at           timestamptz not null default now()
);
create index warehouse_movements_company_id_idx on public.warehouse_movements(company_id, created_at desc);

-- ── WAREHOUSE PRODUCTS (catálogo propio del almacén) ───────────────────────
create table public.warehouse_products (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  name         text not null,
  sku          text,
  description  text,
  pack_name    text,
  pack_qty     numeric(14,3),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz
);
create index warehouse_products_company_id_idx on public.warehouse_products(company_id);

-- ── Realtime: habilitar replicación lógica para las tablas que la app
--    escucha en vivo (equivalente a onSnapshot). El resto (product_history,
--    invoice_counters, subscriptions) también se puede agregar si se quiere
--    tiempo real ahí, pero no es necesario para el comportamiento actual.
alter publication supabase_realtime add table
  public.products,
  public.suppliers,
  public.transactions,
  public.supplier_sales,
  public.warehouse_locations,
  public.warehouse_stock,
  public.warehouse_movements,
  public.warehouse_products,
  public.users,
  public.companies,
  public.subscriptions,
  public.product_history;

-- 0002_rls.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0002_rls.sql — Row Level Security, traducción 1:1 de firestore.rules
--
-- Los "helpers" de abajo son el equivalente exacto de las funciones de
-- firestore.rules: isActive(), myCompanyId(), isOwner(companyId),
-- hasPerm(companyId, key). Se marcan SECURITY DEFINER + STABLE para:
--   1. Poder leer public.users desde dentro de una policy de public.users
--      sin caer en recursión infinita (el patrón estándar de Supabase).
--   2. Cachear el resultado dentro de la misma consulta (STABLE).
-- Todas usan `set search_path = public` por seguridad (evita search_path
-- hijacking en funciones SECURITY DEFINER).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── DEFAULT PERMISSIONS (debe reflejar defaultPermissions() en permissions.js) ──
create or replace function public.default_permissions()
returns jsonb language sql immutable as $$
  select '{
    "ver_inventario": true, "crear_productos": false, "editar_productos": false,
    "registrar_ventas": true, "registrar_compras": false,
    "ver_almacen": false, "gestionar_almacen": false,
    "ver_proveedores": false, "gestionar_proveedores": false,
    "ver_metricas_financieras": false, "eliminar_registros": false
  }'::jsonb;
$$;

-- ── VALID PERMISSION KEYS (debe reflejar ALL_PERMISSION_KEYS en permissions.js) ──
create or replace function public.valid_permission_keys()
returns text[] language sql immutable as $$
  select array[
    'ver_inventario', 'crear_productos', 'editar_productos',
    'registrar_ventas', 'registrar_compras',
    'ver_almacen', 'gestionar_almacen',
    'ver_proveedores', 'gestionar_proveedores',
    'ver_metricas_financieras', 'eliminar_registros'
  ];
$$;

create or replace function public.my_profile()
returns public.users
language sql security definer stable
set search_path = public
as $$
  select * from public.users where id = auth.uid();
$$;

create or replace function public.is_active()
returns boolean
language sql security definer stable
set search_path = public
as $$
  select coalesce((select active from public.users where id = auth.uid()), false);
$$;

create or replace function public.my_company_id()
returns uuid
language sql security definer stable
set search_path = public
as $$
  select company_id from public.users where id = auth.uid();
$$;

create or replace function public.is_same_company(target_company uuid)
returns boolean
language sql security definer stable
set search_path = public
as $$
  select public.is_active() and public.my_company_id() = target_company;
$$;

create or replace function public.is_owner(target_company uuid)
returns boolean
language sql security definer stable
set search_path = public
as $$
  select public.is_same_company(target_company)
     and (select role from public.users where id = auth.uid()) = 'owner';
$$;

create or replace function public.has_perm(target_company uuid, perm_key text)
returns boolean
language sql security definer stable
set search_path = public
as $$
  select public.is_owner(target_company)
      or (
        public.is_same_company(target_company)
        and coalesce(
          (select (permissions -> perm_key)::boolean from public.users where id = auth.uid()),
          false
        )
      );
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- Activar RLS en TODAS las tablas de negocio
-- ═══════════════════════════════════════════════════════════════════════════
alter table public.companies            enable row level security;
alter table public.users                enable row level security;
alter table public.subscriptions        enable row level security;
alter table public.invoice_counters     enable row level security;
alter table public.products             enable row level security;
alter table public.product_history      enable row level security;
alter table public.suppliers            enable row level security;
alter table public.transactions         enable row level security;
alter table public.supplier_sales       enable row level security;
alter table public.warehouse_locations  enable row level security;
alter table public.warehouse_stock      enable row level security;
alter table public.warehouse_movements  enable row level security;
alter table public.warehouse_products   enable row level security;

-- Fuerza RLS incluso para el dueño de la tabla en consultas normales (no
-- afecta a las funciones SECURITY DEFINER de arriba ni al service_role, que
-- siempre bypasean RLS — así se comportan los backends de pago).
-- (no usamos FORCE porque los helpers ya son SECURITY DEFINER y no queremos
--  romper triggers; se deja comentado como referencia)
-- alter table public.users force row level security;

-- ═══════════════════════════════════════════════════════════════════════════
-- USERS/{uid}
-- ═══════════════════════════════════════════════════════════════════════════
create policy users_select on public.users
  for select using (
    auth.uid() = id or public.is_owner(company_id)
  );

-- Alta de cuenta nueva (ver create_company() y create_employee_profile() en
-- 0003_functions.sql, que además insertan por este mismo camino gracias a
-- SECURITY DEFINER). Esta policy sigue existiendo para el caso de que algún
-- cliente inserte directo — misma validación que la regla "create" original:
-- el Dueño siempre con company_id = su propio id; el empleado siempre con
-- los permisos por defecto (la elevación real ocurre después, vía update,
-- y solo el Dueño puede hacerla).
create policy users_insert on public.users
  for insert with check (
    auth.uid() = id
    and role in ('owner','empleado')
    and (
      (role = 'owner' and company_id = id)
      or
      (role = 'empleado' and company_id <> id and permissions = public.default_permissions())
    )
  );

-- Update: solo Dueño de la MISMA empresa, y solo puede tocar
-- permissions/active/updated_at (lo demás lo valida el trigger de abajo,
-- porque RLS no puede restringir columnas por sí sola).
create policy users_update on public.users
  for update using (
    public.is_owner(company_id)
  ) with check (
    public.is_owner(company_id)
  );

-- No hay delete de perfiles (solo desactivar) — sin policy de delete =
-- denegado por defecto con RLS activo.

-- Trigger: restringe qué columnas puede tocar el update y valida las keys
-- de permissions, igual que affectedKeys().hasOnly([...]) en Firestore.
create or replace function public.enforce_users_update()
returns trigger language plpgsql as $$
begin
  if new.company_id <> old.company_id then
    raise exception 'No se puede mover un usuario a otra empresa.';
  end if;
  if new.role <> old.role then
    raise exception 'No se puede cambiar el rol de un usuario.';
  end if;
  if new.name <> old.name or new.email <> old.email then
    raise exception 'Este canal solo puede actualizar permissions/active.';
  end if;
  if new.permissions <> old.permissions then
    if not (select bool_and(key = any(public.valid_permission_keys()))
            from jsonb_object_keys(new.permissions) as key) then
      raise exception 'permissions contiene una clave inválida.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger users_before_update
  before update on public.users
  for each row execute function public.enforce_users_update();

-- ═══════════════════════════════════════════════════════════════════════════
-- COMPANIES/{companyId}
-- ═══════════════════════════════════════════════════════════════════════════
create policy companies_select on public.companies
  for select using ( public.is_same_company(id) );

create policy companies_insert on public.companies
  for insert with check (
    auth.uid() = id and owner_id = id and plan = 'free'
  );

create policy companies_update on public.companies
  for update using ( public.is_owner(id) )
  with check ( public.is_owner(id) );

-- Trigger: solo permite tocar billing/name/country/payment_gateway/
-- currency_code/currency_symbol — nunca owner_id ni plan — y si cambia
-- country, exige que payment_gateway/currency vengan coherentes entre sí
-- Solo Perú, Culqi y soles.
create or replace function public.enforce_companies_update()
returns trigger language plpgsql as $$
begin
  if new.owner_id <> old.owner_id then
    raise exception 'No se puede cambiar el dueño de la empresa.';
  end if;
  if new.plan <> old.plan then
    raise exception 'El plan solo lo cambia el backend de pagos.';
  end if;
  if (new.country, new.payment_gateway, new.currency_code, new.currency_symbol)
     is distinct from (old.country, old.payment_gateway, old.currency_code, old.currency_symbol) then
    if new.country = 'PE' then
      if new.payment_gateway <> 'culqi' or new.currency_code <> 'PEN' or new.currency_symbol <> 'S/' then
        raise exception 'Perú debe usar culqi/PEN/S/.';
      end if;
    else
      raise exception 'VestiFlow solo admite empresas de Perú.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger companies_before_update
  before update on public.companies
  for each row execute function public.enforce_companies_update();

-- ═══════════════════════════════════════════════════════════════════════════
-- SUBSCRIPTIONS (companies/{id}/meta/subscription)
-- Solo lectura desde el cliente. La única escritura posterior a la creación
-- la hace el backend de pagos con la service_role key, que bypasea RLS por
-- completo — por eso "update" queda bloqueado incluso para el Dueño.
-- ═══════════════════════════════════════════════════════════════════════════
create policy subscriptions_select on public.subscriptions
  for select using ( public.is_same_company(company_id) );

create policy subscriptions_insert on public.subscriptions
  for insert with check (
    public.is_owner(company_id) and status = 'trial' and plan = 'trial'
  );
-- (el PK company_id ya impide un segundo insert = "creación única")
-- No hay policy de update/delete ⇒ denegado para cualquier rol autenticado
-- normal; el service_role de las funciones de pago sí puede porque
-- bypasea RLS.

-- ═══════════════════════════════════════════════════════════════════════════
-- INVOICE COUNTERS
-- ═══════════════════════════════════════════════════════════════════════════
create policy invoice_counters_select on public.invoice_counters
  for select using (
    public.has_perm(company_id, 'registrar_ventas') or public.has_perm(company_id, 'registrar_compras')
  );
create policy invoice_counters_insert on public.invoice_counters
  for insert with check (
    (public.has_perm(company_id, 'registrar_ventas') or public.has_perm(company_id, 'registrar_compras'))
    and value = 1
  );
create policy invoice_counters_update on public.invoice_counters
  for update using (
    public.has_perm(company_id, 'registrar_ventas') or public.has_perm(company_id, 'registrar_compras')
  ) with check (true); -- el incremento atómico real se valida en la función next_invoice_number()

-- ═══════════════════════════════════════════════════════════════════════════
-- PRODUCTS + PRODUCT_HISTORY
-- ═══════════════════════════════════════════════════════════════════════════
create policy products_select on public.products
  for select using (
    public.has_perm(company_id,'ver_inventario') or public.has_perm(company_id,'crear_productos') or public.has_perm(company_id,'editar_productos')
  );
create policy products_insert on public.products
  for insert with check ( public.has_perm(company_id,'crear_productos') );
create policy products_update on public.products
  for update using (
    public.has_perm(company_id,'editar_productos') or public.has_perm(company_id,'registrar_ventas') or public.has_perm(company_id,'registrar_compras')
  );
create policy products_delete on public.products
  for delete using ( public.has_perm(company_id,'eliminar_registros') );

create policy product_history_select on public.product_history
  for select using (
    public.has_perm(company_id,'ver_inventario') or public.has_perm(company_id,'crear_productos') or public.has_perm(company_id,'editar_productos')
  );
create policy product_history_insert on public.product_history
  for insert with check (
    public.has_perm(company_id,'editar_productos') or public.has_perm(company_id,'registrar_ventas') or public.has_perm(company_id,'registrar_compras')
  );
-- update/delete: sin policy = inmutable, igual que en Firestore.

-- ═══════════════════════════════════════════════════════════════════════════
-- SUPPLIERS
-- ═══════════════════════════════════════════════════════════════════════════
create policy suppliers_select on public.suppliers
  for select using ( public.has_perm(company_id,'ver_proveedores') or public.has_perm(company_id,'gestionar_proveedores') );
create policy suppliers_insert on public.suppliers
  for insert with check ( public.has_perm(company_id,'gestionar_proveedores') or public.has_perm(company_id,'registrar_compras') );
create policy suppliers_update on public.suppliers
  for update using ( public.has_perm(company_id,'gestionar_proveedores') or public.has_perm(company_id,'registrar_compras') );
create policy suppliers_delete on public.suppliers
  for delete using ( public.has_perm(company_id,'eliminar_registros') );

-- ═══════════════════════════════════════════════════════════════════════════
-- TRANSACTIONS (inmutable)
-- ═══════════════════════════════════════════════════════════════════════════
create policy transactions_select on public.transactions
  for select using (
    public.has_perm(company_id,'registrar_ventas') or public.has_perm(company_id,'registrar_compras') or public.has_perm(company_id,'ver_metricas_financieras')
  );
create policy transactions_insert on public.transactions
  for insert with check (
    public.has_perm(company_id,'registrar_ventas') or public.has_perm(company_id,'registrar_compras')
  );
-- update/delete: sin policy = inmutable.

-- ═══════════════════════════════════════════════════════════════════════════
-- SUPPLIER SALES
-- ═══════════════════════════════════════════════════════════════════════════
create policy supplier_sales_select on public.supplier_sales
  for select using ( public.has_perm(company_id,'ver_proveedores') or public.has_perm(company_id,'gestionar_proveedores') );
create policy supplier_sales_insert on public.supplier_sales
  for insert with check ( public.has_perm(company_id,'gestionar_proveedores') );
create policy supplier_sales_update on public.supplier_sales
  for update using ( public.has_perm(company_id,'gestionar_proveedores') );
-- delete: sin policy = denegado (igual que "allow delete: if false").

-- ═══════════════════════════════════════════════════════════════════════════
-- WAREHOUSE_*
-- ═══════════════════════════════════════════════════════════════════════════
create policy warehouse_locations_select on public.warehouse_locations
  for select using ( public.has_perm(company_id,'ver_almacen') or public.has_perm(company_id,'gestionar_almacen') );
create policy warehouse_locations_all on public.warehouse_locations
  for insert with check ( public.has_perm(company_id,'gestionar_almacen') );
create policy warehouse_locations_upd on public.warehouse_locations
  for update using ( public.has_perm(company_id,'gestionar_almacen') );
create policy warehouse_locations_del on public.warehouse_locations
  for delete using ( public.has_perm(company_id,'gestionar_almacen') );

create policy warehouse_stock_select on public.warehouse_stock
  for select using ( public.has_perm(company_id,'ver_almacen') or public.has_perm(company_id,'gestionar_almacen') );
create policy warehouse_stock_insert on public.warehouse_stock
  for insert with check (
    public.has_perm(company_id,'gestionar_almacen') or public.has_perm(company_id,'registrar_compras') or public.has_perm(company_id,'gestionar_proveedores')
  );
create policy warehouse_stock_update on public.warehouse_stock
  for update using (
    public.has_perm(company_id,'gestionar_almacen') or public.has_perm(company_id,'registrar_compras') or public.has_perm(company_id,'gestionar_proveedores')
  );
create policy warehouse_stock_delete on public.warehouse_stock
  for delete using ( public.has_perm(company_id,'eliminar_registros') );

create policy warehouse_movements_select on public.warehouse_movements
  for select using ( public.has_perm(company_id,'ver_almacen') or public.has_perm(company_id,'gestionar_almacen') );
create policy warehouse_movements_insert on public.warehouse_movements
  for insert with check (
    public.has_perm(company_id,'gestionar_almacen') or public.has_perm(company_id,'registrar_compras') or public.has_perm(company_id,'gestionar_proveedores')
  );
-- update/delete: sin policy = inmutable.

create policy warehouse_products_select on public.warehouse_products
  for select using ( public.has_perm(company_id,'ver_almacen') or public.has_perm(company_id,'gestionar_almacen') );
create policy warehouse_products_insert on public.warehouse_products
  for insert with check ( public.has_perm(company_id,'gestionar_almacen') );
create policy warehouse_products_update on public.warehouse_products
  for update using ( public.has_perm(company_id,'gestionar_almacen') );
create policy warehouse_products_delete on public.warehouse_products
  for delete using ( public.has_perm(company_id,'gestionar_almacen') or public.has_perm(company_id,'eliminar_registros') );

-- 0003_functions.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0003_functions.sql — Lógica de negocio transaccional (RPC)
--
-- Cada runTransaction(...) del código original de Firestore se traduce acá a
-- una función Postgres `SECURITY DEFINER` que:
--   1. Verifica el permiso correspondiente a mano (has_perm) — OBLIGATORIO,
--      porque SECURITY DEFINER bypasea RLS por completo. Si esta verificación
--      faltara, cualquier usuario autenticado podría llamar a la función con
--      el companyId de otra empresa y escribir ahí.
--   2. Bloquea las filas que va a tocar con `SELECT ... FOR UPDATE`, el
--      equivalente de que Firestore reintente la transacción si otro cliente
--      escribió el mismo documento entre medio — acá Postgres simplemente
--      hace esperar a la segunda transacción hasta que la primera termine.
--   3. Hace todas las escrituras dentro de la misma función ⇒ atomicidad
--      real (todo o nada), igual que runTransaction().
--
-- Todas usan `set search_path = public` (obligatorio en funciones
-- SECURITY DEFINER, si no un search_path malicioso podría secuestrar la
-- función) y se les revoca EXECUTE a PUBLIC/anon, dejándolo solo para
-- `authenticated`.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Helper de estado de stock (recorta 0 abajo, igual que el JS original) ──
create or replace function public._stock_status(p_stock numeric, p_min_stock numeric)
returns text language sql immutable as $$
  select case
    when p_stock <= 0 then 'Agotado'
    when p_stock <= p_min_stock then 'Stock Bajo'
    else 'En Stock'
  end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- create_company() — createCompany() de companies.js
-- Se llama UNA vez, justo después de auth.signUp(), con el propio usuario ya
-- autenticado. auth.uid() será tanto el id de la empresa como el id del
-- perfil del Dueño (mismo truco que en Firestore: companyId == uid).
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.create_company(
  p_company_name text,
  p_country       text default 'PE',
  p_owner_name    text default 'Propietario',
  p_owner_email   text default ''
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_gateway text;
  v_currency_code text;
  v_currency_symbol text;
begin
  if v_uid is null then
    raise exception 'No autenticado.';
  end if;

  if p_country = 'PE' then
    v_gateway := 'culqi'; v_currency_code := 'PEN'; v_currency_symbol := 'S/';
  else
    raise exception 'VestiFlow solo admite empresas de Perú.';
  end if;

  insert into public.companies (id, owner_id, name, plan, country, payment_gateway, currency_code, currency_symbol)
  values (v_uid, v_uid, p_company_name, 'free', coalesce(p_country,'OTHER'), v_gateway, v_currency_code, v_currency_symbol);

  insert into public.users (id, company_id, name, email, role, permissions, active)
  values (v_uid, v_uid, p_owner_name, p_owner_email, 'owner', '{}'::jsonb, true);

  insert into public.subscriptions (company_id, status, plan, trial_ends_at, payment_gateway, currency_code)
  values (v_uid, 'trial', 'trial', now() + interval '14 days', v_gateway, v_currency_code);

  return v_uid;
end;
$$;
revoke all on function public.create_company(text,text,text,text) from public;
grant execute on function public.create_company(text,text,text,text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- join_company() — joinCompany(): un usuario se une a una empresa YA
-- existente como empleado con permisos por defecto (ej. link de invitación).
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.join_company(
  p_company_id uuid,
  p_name       text,
  p_email      text
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'No autenticado.'; end if;
  if not exists (select 1 from public.companies where id = p_company_id) then
    raise exception 'La empresa no existe.';
  end if;
  insert into public.users (id, company_id, name, email, role, permissions, active)
  values (v_uid, p_company_id, p_name, p_email, 'empleado', public.default_permissions(), true);
end;
$$;
revoke all on function public.join_company(uuid,text,text) from public;
grant execute on function public.join_company(uuid,text,text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- next_invoice_number() — getNextInvoiceNumber()
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.next_invoice_number(p_company uuid)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare v_next integer;
begin
  if not (public.has_perm(p_company,'registrar_ventas') or public.has_perm(p_company,'registrar_compras')) then
    raise exception 'No autorizado.';
  end if;

  insert into public.invoice_counters (company_id, value, updated_at)
  values (p_company, 1, now())
  on conflict (company_id) do update
    set value = public.invoice_counters.value + 1, updated_at = now()
  returning value into v_next;

  return v_next;
end;
$$;
revoke all on function public.next_invoice_number(uuid) from public;
grant execute on function public.next_invoice_number(uuid) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- adjust_product_stock() — adjustProductStock() (ajuste manual)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.adjust_product_stock(
  p_company    uuid,
  p_product_id uuid,
  p_type       text,   -- 'add' | 'remove'
  p_qty        numeric,
  p_user_name  text
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_stock numeric; v_min_stock numeric; v_new_stock numeric;
begin
  if not public.has_perm(p_company,'editar_productos') then
    raise exception 'No autorizado.';
  end if;

  select stock, min_stock into v_stock, v_min_stock
    from public.products where id = p_product_id and company_id = p_company
    for update;
  if not found then raise exception 'Producto no encontrado.'; end if;

  v_new_stock := case when p_type = 'add' then v_stock + p_qty else greatest(0, v_stock - p_qty) end;

  update public.products
    set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
    where id = p_product_id;

  insert into public.product_history (company_id, product_id, date, action, qty, user_name)
  values (p_company, p_product_id, current_date, case when p_type='add' then 'Ajuste +' else 'Ajuste -' end, p_qty, p_user_name);

  return v_new_stock;
end;
$$;
revoke all on function public.adjust_product_stock(uuid,uuid,text,numeric,text) from public;
grant execute on function public.adjust_product_stock(uuid,uuid,text,numeric,text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- record_purchase() — recordPurchase()
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.record_purchase(
  p_company        uuid,
  p_supplier_id    uuid,
  p_supplier_name  text,
  p_product_id     uuid,
  p_product_name   text,
  p_sku            text,
  p_description    text,
  p_qty            numeric,
  p_unit_cost      numeric,
  p_total          numeric,
  p_note           text,
  p_user_name      text,
  p_pack_mode      boolean default false,
  p_pack_qty       numeric default 0,
  p_pack_name      text default '',
  p_base_unit_name text default ''
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_tx_id uuid;
  v_stock numeric; v_min_stock numeric; v_new_stock numeric;
  v_orders integer; v_spent numeric;
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;

  insert into public.transactions (
    company_id, type, date, product, sku, description, qty, unit_cost, total,
    supplier, note, created_by, pack_mode, pack_qty, pack_name, base_unit_name
  ) values (
    p_company, 'compra', current_date, p_product_name, p_sku, coalesce(p_description,''), p_qty, p_unit_cost, p_total,
    p_supplier_name, coalesce(p_note,''), p_user_name,
    p_pack_mode, case when p_pack_mode then p_pack_qty else 0 end,
    case when p_pack_mode then p_pack_name else '' end, case when p_pack_mode then p_base_unit_name else '' end
  ) returning id into v_tx_id;

  select stock, min_stock into v_stock, v_min_stock
    from public.products where id = p_product_id and company_id = p_company for update;
  if found then
    v_new_stock := v_stock + p_qty;
    update public.products
      set stock = v_new_stock, cost = p_unit_cost, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
      where id = p_product_id;
    insert into public.product_history (company_id, product_id, date, action, qty, user_name)
      values (p_company, p_product_id, current_date, 'Compra', p_qty, p_user_name);
  end if;

  if p_supplier_id is not null then
    select total_orders, total_spent into v_orders, v_spent
      from public.suppliers where id = p_supplier_id and company_id = p_company for update;
    if found then
      update public.suppliers
        set total_orders = coalesce(v_orders,0) + 1, total_spent = coalesce(v_spent,0) + p_total,
            last_order = current_date::text, updated_at = now()
        where id = p_supplier_id;
    end if;
  end if;

  return v_tx_id;
end;
$$;
revoke all on function public.record_purchase(uuid,uuid,text,uuid,text,text,text,numeric,numeric,numeric,text,text,boolean,numeric,text,text) from public;
grant execute on function public.record_purchase(uuid,uuid,text,uuid,text,text,text,numeric,numeric,numeric,text,text,boolean,numeric,text,text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- adjust_warehouse_stock() — adjustWarehouseStock() (helper interno, pero
-- también expuesto por si algún flujo necesita un ajuste manual directo)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.adjust_warehouse_stock(
  p_company        uuid,
  p_product_id     uuid,
  p_product_name   text,
  p_sku            text,
  p_location_id    uuid,
  p_location_name  text,
  p_delta          numeric
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_id text := p_product_id::text || '__' || p_location_id::text;
  v_current numeric; v_next numeric;
begin
  if not (public.has_perm(p_company,'gestionar_almacen') or public.has_perm(p_company,'registrar_compras') or public.has_perm(p_company,'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;

  select qty into v_current from public.warehouse_stock where id = v_id for update;
  v_next := greatest(0, coalesce(v_current,0) + p_delta);

  insert into public.warehouse_stock (id, company_id, product_id, product_name, sku, location_id, location_name, qty, updated_at)
  values (v_id, p_company, p_product_id, p_product_name, p_sku, p_location_id, p_location_name, v_next, now())
  on conflict (id) do update set qty = v_next, product_name = p_product_name, sku = p_sku, location_name = p_location_name, updated_at = now();

  return v_next;
end;
$$;
revoke all on function public.adjust_warehouse_stock(uuid,uuid,text,text,uuid,text,numeric) from public;
grant execute on function public.adjust_warehouse_stock(uuid,uuid,text,text,uuid,text,numeric) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- add_warehouse_movement() — addWarehouseMovement()
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.add_warehouse_movement(
  p_company           uuid,
  p_type              text,   -- 'entrada' | 'salida' | 'traslado' | 'envio_inventario'
  p_product_id        uuid,
  p_product_name      text,
  p_sku               text,
  p_qty               numeric,
  p_from_location_id  uuid default null,
  p_from_location_name text default null,
  p_to_location_id    uuid default null,
  p_to_location_name  text default null,
  p_reason            text default '',
  p_user_name         text default null,
  p_pack_name         text default null,
  p_pack_qty          numeric default null,
  p_pack_price        numeric default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare v_id uuid;
begin
  if not (public.has_perm(p_company,'gestionar_almacen') or public.has_perm(p_company,'registrar_compras') or public.has_perm(p_company,'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;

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
    coalesce(p_reason,''), p_user_name, current_date, to_char(now(),'HH24:MI'), p_pack_name, p_pack_qty, p_pack_price
  ) returning id into v_id;

  return v_id;
end;
$$;
revoke all on function public.add_warehouse_movement(uuid,text,uuid,text,text,numeric,uuid,text,uuid,text,text,text,text,numeric,numeric) from public;
grant execute on function public.add_warehouse_movement(uuid,text,uuid,text,text,numeric,uuid,text,uuid,text,text,text,text,numeric,numeric) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- record_warehouse_purchase() — recordWarehousePurchase()
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.record_warehouse_purchase(
  p_company               uuid,
  p_supplier_id           uuid,
  p_supplier_name         text,
  p_warehouse_product_id  uuid,
  p_warehouse_product_name text,
  p_sku                   text,
  p_description            text,
  p_location_id            uuid,
  p_location_name          text,
  p_pack_count             numeric,
  p_pack_name              text,
  p_pack_qty               numeric,
  p_unit_cost              numeric,
  p_note                   text,
  p_user_name              text
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_total numeric := p_pack_count * p_unit_cost;
  v_orders integer; v_spent numeric;
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;

  insert into public.transactions (
    company_id, type, target, date, time, product, sku, description, qty,
    pack_name, pack_qty, unit_cost, total, supplier, location_id, location_name, note, created_by
  ) values (
    p_company, 'compra', 'almacen', current_date, to_char(now(),'HH24:MI'), p_warehouse_product_name, p_sku, coalesce(p_description,''), p_pack_count,
    p_pack_name, p_pack_qty, p_unit_cost, v_total, p_supplier_name, p_location_id, p_location_name, coalesce(p_note,''), p_user_name
  );

  perform public.add_warehouse_movement(
    p_company, 'entrada', p_warehouse_product_id, p_warehouse_product_name, p_sku, p_pack_count,
    null, null, p_location_id, p_location_name,
    'Compra a proveedor: ' || p_supplier_name, p_user_name, p_pack_name, p_pack_qty, null
  );

  if p_supplier_id is not null then
    select total_orders, total_spent into v_orders, v_spent
      from public.suppliers where id = p_supplier_id and company_id = p_company for update;
    if found then
      update public.suppliers
        set total_orders = coalesce(v_orders,0)+1, total_spent = coalesce(v_spent,0) + v_total,
            last_order = current_date::text, updated_at = now()
        where id = p_supplier_id;
    end if;
  end if;

  return v_total;
end;
$$;
revoke all on function public.record_warehouse_purchase(uuid,uuid,text,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text) from public;
grant execute on function public.record_warehouse_purchase(uuid,uuid,text,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- record_sale() — recordSale() — recibe el carrito como jsonb (array de
-- {id, name, sku, qty, packMode, packQty, packName, baseUnitName}) para no
-- tener que declarar un tipo compuesto de Postgres para el carrito.
-- IMPORTANTE (igual que el comentario original): el precio SIEMPRE se lee
-- del producto real dentro de esta misma transacción — nunca se confía en
-- ningún precio que venga del cliente.
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.record_sale(
  p_company     uuid,
  p_cart        jsonb,
  p_user_name   text,
  p_client_name text default 'Cliente'
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_product_id uuid;
  v_item_name text;
  v_item_qty numeric;
  v_price numeric; v_description text; v_stock numeric; v_min_stock numeric; v_new_stock numeric;
  v_tx_ids uuid[] := '{}';
  v_tx_id uuid;
begin
  if not public.has_perm(p_company,'registrar_ventas') then
    raise exception 'No autorizado.';
  end if;
  if jsonb_typeof(p_cart) <> 'array' or jsonb_array_length(p_cart) = 0 then
    raise exception 'El carrito está vacío.';
  end if;

  -- Bloqueamos TODOS los productos involucrados, ordenados por id, para
  -- evitar deadlocks si dos ventas concurrentes comparten productos.
  perform 1 from public.products
    where company_id = p_company
      and id in (select (elem->>'id')::uuid from jsonb_array_elements(p_cart) elem)
    order by id
    for update;

  -- Validar stock de TODOS antes de escribir nada.
  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id := (v_item->>'id')::uuid;
    v_item_qty   := (v_item->>'qty')::numeric;
    select stock into v_stock from public.products where id = v_product_id and company_id = p_company;
    if not found then
      raise exception 'El producto "%" ya no existe.', coalesce(v_item->>'name','');
    end if;
    if v_stock < v_item_qty then
      raise exception 'Stock insuficiente para "%": quedan %, se intentó vender %.', v_item->>'name', v_stock, v_item_qty;
    end if;
  end loop;

  -- Ahora sí, escribir: transacción + descuento de stock, por cada ítem.
  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id := (v_item->>'id')::uuid;
    v_item_name  := v_item->>'name';
    v_item_qty   := (v_item->>'qty')::numeric;

    select price, description, stock, min_stock into v_price, v_description, v_stock, v_min_stock
      from public.products where id = v_product_id and company_id = p_company;

    v_new_stock := v_stock - v_item_qty;

    insert into public.transactions (
      company_id, type, date, product, sku, description, qty, unit_price, total, client, note, created_by,
      pack_mode, pack_qty, pack_name, base_unit_name
    ) values (
      p_company, 'venta', current_date, v_item_name, v_item->>'sku', coalesce(v_description,''), v_item_qty,
      v_price, v_price * v_item_qty, coalesce(p_client_name,'Cliente'), '', p_user_name,
      coalesce((v_item->>'packMode')::boolean,false), coalesce((v_item->>'packQty')::numeric,0),
      coalesce(v_item->>'packName',''), coalesce(v_item->>'baseUnitName','')
    ) returning id into v_tx_id;

    v_tx_ids := v_tx_ids || v_tx_id;

    update public.products
      set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
      where id = v_product_id;

    insert into public.product_history (company_id, product_id, date, action, qty, user_name)
      values (p_company, v_product_id, current_date, 'Venta', v_item_qty, p_user_name);
  end loop;

  return to_jsonb(v_tx_ids);
end;
$$;
revoke all on function public.record_sale(uuid,jsonb,text,text) from public;
grant execute on function public.record_sale(uuid,jsonb,text,text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- send_warehouse_to_inventory() — sendWarehouseToInventory()
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.send_warehouse_to_inventory(
  p_company               uuid,
  p_warehouse_product_id  uuid,
  p_warehouse_product_name text,
  p_sku                    text,
  p_location_id            uuid,
  p_location_name          text,
  p_pack_count             numeric,
  p_pack_name              text,
  p_unit_qty               numeric,
  p_store_product_id       uuid,
  p_store_product_name     text,
  p_reason                 text,
  p_user_name              text
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_stock numeric; v_min_stock numeric; v_new_stock numeric; v_movement_id uuid;
begin
  if not public.has_perm(p_company,'gestionar_almacen') then
    raise exception 'No autorizado.';
  end if;

  perform public.adjust_warehouse_stock(p_company, p_warehouse_product_id, p_warehouse_product_name, p_sku, p_location_id, p_location_name, -p_pack_count);

  select stock, min_stock into v_stock, v_min_stock
    from public.products where id = p_store_product_id and company_id = p_company for update;
  if not found then raise exception 'El producto de tienda seleccionado ya no existe.'; end if;

  v_new_stock := coalesce(v_stock,0) + p_unit_qty;
  update public.products
    set stock = v_new_stock, status = public._stock_status(v_new_stock, coalesce(v_min_stock,0)), updated_at = now()
    where id = p_store_product_id;

  insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
    values (p_company, p_store_product_id, current_date, 'Recibido de Almacén', p_unit_qty, p_user_name,
            'Desde: ' || p_pack_count || ' ' || coalesce(p_pack_name,'empaque(s)') || ' de ' || p_warehouse_product_name);

  insert into public.warehouse_movements (
    company_id, type, product_id, product_name, sku, qty, unit_qty, pack_name,
    from_location_id, from_location_name, store_product_id, store_product_name,
    reason, user_name, date, time
  ) values (
    p_company, 'envio_inventario', p_warehouse_product_id, p_warehouse_product_name, p_sku, p_pack_count, p_unit_qty, p_pack_name,
    p_location_id, p_location_name, p_store_product_id, p_store_product_name,
    coalesce(p_reason,''), p_user_name, current_date, to_char(now(),'HH24:MI')
  ) returning id into v_movement_id;

  return v_movement_id;
end;
$$;
revoke all on function public.send_warehouse_to_inventory(uuid,uuid,text,text,uuid,text,numeric,text,numeric,uuid,text,text,text) from public;
grant execute on function public.send_warehouse_to_inventory(uuid,uuid,text,text,uuid,text,numeric,text,numeric,uuid,text,text,text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- sell_warehouse_to_supplier() — sellWarehouseToSupplier()
-- ═══════════════════════════════════════════════════════════════════════════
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
  p_status                 text default 'Entregado'
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare v_total numeric := p_pack_count * p_unit_price_per_pack; v_sale_id uuid;
begin
  if not public.has_perm(p_company,'gestionar_proveedores') then
    raise exception 'No autorizado.';
  end if;

  perform public.add_warehouse_movement(
    p_company, 'salida', p_warehouse_product_id, p_warehouse_product_name, p_sku, p_pack_count,
    p_location_id, p_location_name, null, null,
    'Venta a proveedor: ' || p_supplier_name, p_user_name, p_pack_name, p_pack_qty, null
  );

  insert into public.supplier_sales (
    company_id, supplier, product, description, sku, qty, pack_name, pack_qty,
    unit_price, total, status, note, warehouse_product_id, location_id, location_name, date
  ) values (
    p_company, p_supplier_name, p_warehouse_product_name, coalesce(p_description,''), coalesce(p_sku,''),
    p_pack_count, p_pack_name, p_pack_qty, p_unit_price_per_pack, v_total, coalesce(p_status,'Entregado'),
    coalesce(p_note,''), p_warehouse_product_id, p_location_id, p_location_name, current_date
  ) returning id into v_sale_id;

  return v_sale_id;
end;
$$;
revoke all on function public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text) from public;
grant execute on function public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- cancel_supplier_sale() — cancelSupplierSale()
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.cancel_supplier_sale(
  p_company   uuid,
  p_sale_id   uuid,
  p_user_name text
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_sale public.supplier_sales;
begin
  if not public.has_perm(p_company,'gestionar_proveedores') then
    raise exception 'No autorizado.';
  end if;

  select * into v_sale from public.supplier_sales where id = p_sale_id and company_id = p_company for update;
  if not found then raise exception 'Venta no encontrada.'; end if;
  if v_sale.status = 'Cancelado' then return; end if;

  if v_sale.warehouse_product_id is not null and v_sale.location_id is not null then
    perform public.add_warehouse_movement(
      p_company, 'entrada', v_sale.warehouse_product_id, v_sale.product, v_sale.sku, v_sale.qty,
      null, null, v_sale.location_id, coalesce(v_sale.location_name,''),
      'Devolución por venta cancelada (' || v_sale.supplier || ')', p_user_name, v_sale.pack_name, v_sale.pack_qty, null
    );
  end if;

  update public.supplier_sales set status = 'Cancelado', updated_at = now() where id = p_sale_id;
end;
$$;
revoke all on function public.cancel_supplier_sale(uuid,uuid,text) from public;
grant execute on function public.cancel_supplier_sale(uuid,uuid,text) to authenticated;

-- 0004_fix_create_company_country_variable.sql
-- Aplicada en producción el 2026-08-12 (antes de esta sesión de revisión).
-- Se documenta acá para que el repo refleje exactamente el historial real
-- de la base de datos (ver `supabase migration list` / list_migrations).
create or replace function public.create_company(
  p_company_name text,
  p_country       text default 'PE',
  p_owner_name    text default 'Propietario',
  p_owner_email   text default ''
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_gateway text;
  v_currency_code text;
  v_currency_symbol text;
begin
  if v_uid is null then
    raise exception 'No autenticado.';
  end if;

  if p_country = 'PE' then
    v_gateway := 'culqi'; v_currency_code := 'PEN'; v_currency_symbol := 'S/';
  else
    raise exception 'VestiFlow solo admite empresas de Perú.';
  end if;

  insert into public.companies (id, owner_id, name, plan, country, payment_gateway, currency_code, currency_symbol)
  values (v_uid, v_uid, p_company_name, 'free', coalesce(p_country,'OTHER'), v_gateway, v_currency_code, v_currency_symbol);

  insert into public.users (id, company_id, name, email, role, permissions, active)
  values (v_uid, v_uid, p_owner_name, p_owner_email, 'owner', '{}'::jsonb, true);

  insert into public.subscriptions (company_id, status, plan, trial_ends_at, payment_gateway, currency_code)
  values (v_uid, 'trial', 'trial', now() + interval '14 days', v_gateway, v_currency_code);

  return v_uid;
end;
$$;
revoke all on function public.create_company(text,text,text,text) from public;
grant execute on function public.create_company(text,text,text,text) to authenticated;

-- 0005_add_missing_product_columns.sql
-- Aplicada en producción el 2026-08-12 (antes de esta sesión de revisión).
alter table public.products
  add column if not exists barcode text,
  add column if not exists pack_qty numeric(14,3);

comment on column public.products.barcode is 'Código de barras (EAN/UPC generado o ingresado a mano) — se muestra/imprime desde BarcodeDisplay.';
comment on column public.products.pack_qty is 'Unidades base por empaque, cuando el producto se vende en packs.';

-- 0006_add_missing_ui_columns.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- add_missing_ui_columns — columnas que la UI (src/) ya usa en sus
-- formularios pero que faltaban en el esquema real de Supabase.
--
-- products.barcode / products.pack_qty ya existían (agregadas en
-- 0005_add_missing_product_columns.sql) — no se tocan de nuevo acá.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── WAREHOUSE_LOCATIONS ── (MapaTab.jsx: name, type, code, description) ────
alter table public.warehouse_locations
  add column if not exists type text not null default 'Zona',
  add column if not exists code text;
comment on column public.warehouse_locations.type is 'Zona | Estante | Pasillo | Refrigerador | Bodega | Otro — ver LOCATION_TYPES en constants.jsx';
comment on column public.warehouse_locations.code is 'Código corto de la ubicación, ej. "A1" (MapaTab.jsx)';

-- ── SUPPLIERS ── (SuppliersModule.jsx: name, ruc, contact, phone, address, productIds, status) ──
alter table public.suppliers
  rename column contact_name to contact;

alter table public.suppliers
  add column if not exists ruc      text,
  add column if not exists status   text  not null default 'Activo',
  add column if not exists products jsonb not null default '[]'::jsonb;
comment on column public.suppliers.ruc is 'RUC/DNI del proveedor (form.ruc en SuppliersModule.jsx)';
comment on column public.suppliers.status is 'Activo | Inactivo';
comment on column public.suppliers.products is 'Array [{id,name}] de productos de almacén asociados a este proveedor';

-- ── WAREHOUSE_PRODUCTS ── (ProductosTab.jsx: unitPrice · SuppliersModule.jsx: cost) ──
alter table public.warehouse_products
  add column if not exists unit_price numeric(14,2),
  add column if not exists cost       numeric(14,2);
comment on column public.warehouse_products.unit_price is 'Precio de referencia por unidad (ProductosTab.jsx)';
comment on column public.warehouse_products.cost is 'Costo de referencia por empaque — detecta cambios de costo en handleSupplierPurchase (SuppliersModule.jsx)';

-- 0007_harden_function_privileges.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- harden_function_privileges (parte 1)
--
-- Hallazgo del advisor de seguridad de Supabase: TODAS las funciones de
-- public (RPCs de negocio + helpers de RLS) eran ejecutables por el rol
-- `anon` (cualquiera con la anon key, que es pública en el navegador, sin
-- haber iniciado sesión). El `revoke all on function ... from public;` de
-- 0003_functions.sql no alcanzaba a quitarle el permiso a `anon`: Supabase
-- otorga EXECUTE a `anon`/`authenticated` automáticamente vía
-- ALTER DEFAULT PRIVILEGES al crear cada función — un grant EXPLÍCITO a
-- esos roles, que "revoke ... from public" (el pseudo-rol implícito) no
-- revoca.
--
-- En la práctica, cada función ya valida `auth.uid()` (a través de
-- has_perm/is_owner/is_same_company) y con `anon` ese valor es NULL, así
-- que las llamadas ya fallaban con "No autorizado" — pero es una capa de
-- defensa menos: si alguna función nueva se agrega en el futuro sin ese
-- chequeo, quedaría abierta a cualquiera sin iniciar sesión. Se revoca el
-- permiso explícito a `anon` en todas las funciones de public.
-- ═══════════════════════════════════════════════════════════════════════════

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
  loop
    execute format('revoke execute on function %s from anon;', f.sig);
  end loop;
end $$;

alter default privileges in schema public revoke execute on functions from anon;

-- ── search_path mutable (WARN del advisor) ──────────────────────────────
alter function public.enforce_users_update()      set search_path = public, pg_temp;
alter function public.enforce_companies_update()   set search_path = public, pg_temp;
alter function public._stock_status(numeric, numeric) set search_path = public, pg_temp;
alter function public.default_permissions()        set search_path = public, pg_temp;
alter function public.valid_permission_keys()       set search_path = public, pg_temp;

-- 0008_harden_function_privileges_part2.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- harden_function_privileges (parte 2)
--
-- La parte 1 reveló que 11 funciones (helpers usados dentro de las
-- políticas RLS: is_active, is_owner, is_same_company, has_perm,
-- my_company_id, my_profile, default_permissions, valid_permission_keys,
-- _stock_status, y los triggers enforce_users_update/
-- enforce_companies_update) NUNCA tuvieron el "revoke all from public" que
-- sí se aplicó a las RPC de negocio (record_sale, adjust_product_stock,
-- etc.) en 0003_functions.sql — todavía cargaban el grant implícito a
-- PUBLIC, que `anon` hereda sin importar el `revoke ... from anon`
-- explícito de la parte 1.
--
-- OJO: acá NO se revoca de `authenticated`, a propósito. Las políticas RLS
-- (0002_rls.sql) llaman a estas funciones dentro de sus expresiones USING/
-- WITH CHECK, y esas expresiones corren con los privilegios del rol que
-- hace la consulta real (`authenticated`, el rol con el que PostgREST
-- conecta tras validar el JWT) — si a `authenticated` le faltara EXECUTE
-- acá, CUALQUIER consulta a una tabla con RLS fallaría.
-- ═══════════════════════════════════════════════════════════════════════════

revoke all on function public.is_active()                    from public;
revoke all on function public.is_owner(uuid)                  from public;
revoke all on function public.is_same_company(uuid)            from public;
revoke all on function public.has_perm(uuid, text)              from public;
revoke all on function public.my_company_id()                  from public;
revoke all on function public.my_profile()                     from public;
revoke all on function public.default_permissions()            from public;
revoke all on function public.valid_permission_keys()          from public;
revoke all on function public._stock_status(numeric, numeric)  from public;
revoke all on function public.enforce_users_update()            from public;
revoke all on function public.enforce_companies_update()        from public;

grant execute on function public.is_active()                    to authenticated;
grant execute on function public.is_owner(uuid)                  to authenticated;
grant execute on function public.is_same_company(uuid)            to authenticated;
grant execute on function public.has_perm(uuid, text)              to authenticated;
grant execute on function public.my_company_id()                  to authenticated;
grant execute on function public.my_profile()                     to authenticated;
grant execute on function public.default_permissions()            to authenticated;
grant execute on function public.valid_permission_keys()          to authenticated;
grant execute on function public._stock_status(numeric, numeric)  to authenticated;
-- enforce_users_update / enforce_companies_update son funciones de TRIGGER
-- (se disparan solas en cada UPDATE, nunca se llaman directo vía RPC) — no
-- necesitan grant a ningún rol para seguir funcionando como trigger.

-- 0009_add_missing_fk_indexes.sql
-- Índices para las 3 llaves foráneas que el advisor de performance marcó
-- sin cobertura. No cambian ningún comportamiento, solo evitan table scans
-- cuando el volumen de datos crezca (ej. borrar una ubicación de almacén,
-- o el join implícito owner_id → companies).
create index if not exists companies_owner_id_idx        on public.companies(owner_id);
create index if not exists product_history_company_id_idx on public.product_history(company_id);
create index if not exists warehouse_stock_location_id_idx on public.warehouse_stock(location_id);

-- 0010_optimize_rls_auth_uid_calls.sql
-- Optimización recomendada por el linter de Supabase: envolver auth.uid()
-- en (select auth.uid()) para que Postgres lo evalúe UNA vez por consulta
-- en vez de una vez POR FILA — mismo resultado exacto, solo cambia el plan
-- de ejecución. No cambia ningún comportamiento de seguridad.

drop policy if exists "users_select" on public.users;
create policy "users_select" on public.users
  for select
  using ((select auth.uid()) = id or public.is_owner(company_id));

drop policy if exists "users_insert" on public.users;
create policy "users_insert" on public.users
  for insert
  with check (
    (select auth.uid()) = id
    and role = any (array['owner','empleado'])
    and (
      (role = 'owner' and company_id = id)
      or (role = 'empleado' and company_id <> id and permissions = public.default_permissions())
    )
  );

drop policy if exists "companies_insert" on public.companies;
create policy "companies_insert" on public.companies
  for insert
  with check ((select auth.uid()) = id and owner_id = id and plan = 'free');

-- 0011_add_payment_method_to_sales.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- add_payment_method_to_sales
-- Agrega el método de pago (Efectivo / Yape / Transferencia / Tarjeta) a las
-- ventas de tienda, para que quede registrado con qué pagó el cliente y se
-- pueda mostrar en el Historial y en el comprobante impreso.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.transactions
  add column if not exists payment_method text;
comment on column public.transactions.payment_method is 'Efectivo | Yape | Transferencia | Tarjeta — solo aplica a type=venta (MovementsModule.jsx)';

create or replace function public.record_sale(
  p_company        uuid,
  p_cart           jsonb,
  p_user_name      text,
  p_client_name    text default 'Cliente',
  p_payment_method text default 'Efectivo'
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_product_id uuid;
  v_item_name text;
  v_item_qty numeric;
  v_price numeric; v_description text; v_stock numeric; v_min_stock numeric; v_new_stock numeric;
  v_tx_ids uuid[] := '{}';
  v_tx_id uuid;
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

  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id := (v_item->>'id')::uuid;
    v_item_qty   := (v_item->>'qty')::numeric;
    select stock into v_stock from public.products where id = v_product_id and company_id = p_company;
    if not found then
      raise exception 'El producto "%" ya no existe.', coalesce(v_item->>'name','');
    end if;
    if v_stock < v_item_qty then
      raise exception 'Stock insuficiente para "%": quedan %, se intentó vender %.', v_item->>'name', v_stock, v_item_qty;
    end if;
  end loop;

  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id := (v_item->>'id')::uuid;
    v_item_name  := v_item->>'name';
    v_item_qty   := (v_item->>'qty')::numeric;

    select price, description, stock, min_stock into v_price, v_description, v_stock, v_min_stock
      from public.products where id = v_product_id and company_id = p_company;

    v_new_stock := v_stock - v_item_qty;

    insert into public.transactions (
      company_id, type, date, product, sku, description, qty, unit_price, total, client, note, created_by,
      pack_mode, pack_qty, pack_name, base_unit_name, payment_method
    ) values (
      p_company, 'venta', current_date, v_item_name, v_item->>'sku', coalesce(v_description,''), v_item_qty,
      v_price, v_price * v_item_qty, coalesce(p_client_name,'Cliente'), '', p_user_name,
      coalesce((v_item->>'packMode')::boolean,false), coalesce((v_item->>'packQty')::numeric,0),
      coalesce(v_item->>'packName',''), coalesce(v_item->>'baseUnitName',''), coalesce(p_payment_method,'Efectivo')
    ) returning id into v_tx_id;

    v_tx_ids := v_tx_ids || v_tx_id;

    update public.products
      set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
      where id = v_product_id;

    insert into public.product_history (company_id, product_id, date, action, qty, user_name)
      values (p_company, v_product_id, current_date, 'Venta', v_item_qty, p_user_name);
  end loop;

  return to_jsonb(v_tx_ids);
end;
$$;
revoke all on function public.record_sale(uuid,jsonb,text,text,text) from public;
grant execute on function public.record_sale(uuid,jsonb,text,text,text) to authenticated;

drop function if exists public.record_sale(uuid, jsonb, text, text);

-- 0012_cleanup_zero_stock_duplicates.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0012_cleanup_zero_stock_duplicates.sql
--
-- Cuando una compra a proveedor llega con un costo distinto al ya registrado,
-- SuppliersModule.jsx crea un producto NUEVO (mismo nombre + el costo como
-- sufijo, ej. "Coca Cola 500ml (S/ 3.20)") en vez de sobrescribir el costo
-- del producto existente — así no se mezclan compras con costos distintos
-- bajo el mismo registro.
--
-- Estas dos funciones limpian ese "duplicado" cuando se queda en 0 stock:
-- borran (permanentemente) cualquier variante de un mismo producto base que
-- tenga 0 stock, SIEMPRE QUE al menos otra variante hermana todavía tenga
-- stock > 0 — así nunca se borra una línea de producto completa por esta vía
-- (eso sigue requiriendo un borrado manual con el permiso 'eliminar_registros').
--
-- Van como RPC con SECURITY DEFINER (mismo patrón que record_purchase() /
-- record_warehouse_purchase()) porque quien registra una compra normalmente
-- solo tiene 'registrar_compras' — no necesariamente 'eliminar_registros'
-- (products_delete) ni 'gestionar_almacen' (warehouse_products_delete), que
-- son los permisos que exige el borrado manual normal vía RLS. Esta limpieza
-- es una consecuencia automática y acotada de registrar una compra, no un
-- borrado libre, así que se autoriza acá con su propia validación de permiso
-- en vez de heredar la policy de delete.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── INVENTARIO (public.products) ────────────────────────────────────────────
create or replace function public.cleanup_zero_stock_products(
  p_company   uuid,
  p_base_name text
)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_has_stock boolean;
  v_deleted   integer;
begin
  if not public.has_perm(p_company, 'registrar_compras') then
    raise exception 'No autorizado.';
  end if;

  if p_base_name is null or length(trim(p_base_name)) = 0 then
    return 0;
  end if;

  -- Solo actúa si, entre las variantes de este producto base, al menos una
  -- SIGUE teniendo stock — si no, no hay "otro producto que se queda" y no
  -- se borra nada (evita vaciar por completo una línea de producto).
  select exists (
    select 1 from public.products
    where company_id = p_company
      and (name = p_base_name or name like p_base_name || ' (%')
      and coalesce(stock, 0) > 0
  ) into v_has_stock;

  if not v_has_stock then
    return 0;
  end if;

  delete from public.products
  where company_id = p_company
    and (name = p_base_name or name like p_base_name || ' (%')
    and coalesce(stock, 0) <= 0;

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.cleanup_zero_stock_products(uuid,text) from public;
grant execute on function public.cleanup_zero_stock_products(uuid,text) to authenticated;

-- ── ALMACÉN (public.warehouse_products + public.warehouse_stock) ───────────
create or replace function public.cleanup_zero_stock_warehouse_products(
  p_company   uuid,
  p_base_name text
)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_has_stock boolean;
  v_deleted   integer := 0;
  v_id        uuid;
begin
  if not (public.has_perm(p_company, 'registrar_compras') or public.has_perm(p_company, 'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;

  if p_base_name is null or length(trim(p_base_name)) = 0 then
    return 0;
  end if;

  select exists (
    select 1
    from public.warehouse_products wp
    where wp.company_id = p_company
      and (wp.name = p_base_name or wp.name like p_base_name || ' (%')
      and coalesce(
            (select sum(ws.qty) from public.warehouse_stock ws
              where ws.product_id = wp.id and ws.company_id = p_company),
            0
          ) > 0
  ) into v_has_stock;

  if not v_has_stock then
    return 0;
  end if;

  for v_id in
    select wp.id
    from public.warehouse_products wp
    where wp.company_id = p_company
      and (wp.name = p_base_name or wp.name like p_base_name || ' (%')
      and coalesce(
            (select sum(ws.qty) from public.warehouse_stock ws
              where ws.product_id = wp.id and ws.company_id = p_company),
            0
          ) <= 0
  loop
    -- warehouse_stock.product_id no tiene FK a warehouse_products (ver
    -- 0001_schema.sql), así que hay que limpiar las filas de stock (en 0,
    -- pero por prolijidad) a mano antes de borrar el producto.
    delete from public.warehouse_stock where product_id = v_id and company_id = p_company;
    delete from public.warehouse_products where id = v_id and company_id = p_company;
    v_deleted := v_deleted + 1;
  end loop;

  return v_deleted;
end;
$$;
revoke all on function public.cleanup_zero_stock_warehouse_products(uuid,text) from public;
grant execute on function public.cleanup_zero_stock_warehouse_products(uuid,text) to authenticated;

-- 0013_fix_dates_and_server_side_totals.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0013_fix_dates_and_server_side_totals.sql
--
-- Esta migración corrige 3 bugs encontrados en una revisión general:
--
-- BUG 1 — Fechas en el timezone equivocado (el más importante). Varias RPC
-- fechaban cada fila con `current_date` / `now()`, que Postgres evalúa en el
-- timezone DE LA BASE DE DATOS (UTC por defecto en Supabase) — no en el del
-- país de la empresa. Esta app tiene empresas en Perú y el resto de
-- Latinoamérica (todas detrás de UTC), así que cualquier venta/compra hecha
-- después de aprox. las 7pm hora local quedaba fechada al día SIGUIENTE,
-- porque para esa hora en el reloj de la base de datos ya era "mañana".
-- Rompía el historial, el gráfico diario/semanal y la fecha del comprobante.
--
-- Arreglo: se agrega un parámetro opcional `p_client_date` (y `p_client_time`
-- donde aplica) a cada función que fecha una fila — el navegador SÍ conoce
-- la hora local real de quien usa la app, así que el cliente se la manda
-- (ver src/utils/localDateTime.js). Si no viene (llamadas antiguas, u otro
-- origen), cae en el comportamiento anterior vía `coalesce(...,
-- current_date)` — no rompe nada que ya funcionaba.
--
-- BUG 2 — record_purchase() confiaba en `p_total` tal como lo mandaba el
-- cliente en vez de recalcularlo — inconsistente con record_warehouse_purchase
-- y sell_warehouse_to_supplier, que SÍ lo recalculan server-side. Se corrige
-- para que sea siempre qty × costo unitario, calculado acá adentro.
--
-- BUG 3 — send_warehouse_to_inventory() confiaba en `p_unit_qty` (empaques ×
-- unidades por empaque) calculado en el cliente, en vez de recalcularlo con
-- el pack_qty real guardado en warehouse_products — un cliente desactualizado
-- (u otra pestaña que cambió el pack_qty del producto mientras el formulario
-- estaba abierto) podía sumarle a la tienda una cantidad de unidades que no
-- correspondía a los empaques realmente descontados del almacén.
--
-- Cada función se agrega con un parámetro nuevo al final (incluidos los que
-- ya tenían default) y se DROPea la firma vieja — mismo patrón ya usado en
-- 0011_add_payment_method_to_sales.sql — para no dejar dos versiones
-- ambiguas de la misma función conviviendo.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── adjust_product_stock() — + p_client_date ────────────────────────────────
create or replace function public.adjust_product_stock(
  p_company     uuid,
  p_product_id  uuid,
  p_type        text,   -- 'add' | 'remove'
  p_qty         numeric,
  p_user_name   text,
  p_client_date date default null
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_stock numeric; v_min_stock numeric; v_new_stock numeric;
begin
  if not public.has_perm(p_company,'editar_productos') then
    raise exception 'No autorizado.';
  end if;

  select stock, min_stock into v_stock, v_min_stock
    from public.products where id = p_product_id and company_id = p_company
    for update;
  if not found then raise exception 'Producto no encontrado.'; end if;

  v_new_stock := case when p_type = 'add' then v_stock + p_qty else greatest(0, v_stock - p_qty) end;

  update public.products
    set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
    where id = p_product_id;

  insert into public.product_history (company_id, product_id, date, action, qty, user_name)
  values (p_company, p_product_id, coalesce(p_client_date, current_date), case when p_type='add' then 'Ajuste +' else 'Ajuste -' end, p_qty, p_user_name);

  return v_new_stock;
end;
$$;
drop function if exists public.adjust_product_stock(uuid,uuid,text,numeric,text);
revoke all on function public.adjust_product_stock(uuid,uuid,text,numeric,text,date) from public;
grant execute on function public.adjust_product_stock(uuid,uuid,text,numeric,text,date) to authenticated;

-- ── record_purchase() — total recalculado server-side + p_client_date ──────
create or replace function public.record_purchase(
  p_company        uuid,
  p_supplier_id    uuid,
  p_supplier_name  text,
  p_product_id     uuid,
  p_product_name   text,
  p_sku            text,
  p_description    text,
  p_qty            numeric,
  p_unit_cost      numeric,
  p_total          numeric,  -- ya NO se usa para calcular nada (ver v_total); se
                              -- deja el parámetro solo para no romper la firma.
  p_note           text,
  p_user_name      text,
  p_pack_mode      boolean default false,
  p_pack_qty       numeric default 0,
  p_pack_name      text default '',
  p_base_unit_name text default '',
  p_client_date    date default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_tx_id uuid;
  v_stock numeric; v_min_stock numeric; v_new_stock numeric;
  v_orders integer; v_spent numeric;
  v_total numeric := p_qty * p_unit_cost; -- BUG 2: antes se usaba p_total tal cual
  v_date date := coalesce(p_client_date, current_date);
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;

  insert into public.transactions (
    company_id, type, date, product, sku, description, qty, unit_cost, total,
    supplier, note, created_by, pack_mode, pack_qty, pack_name, base_unit_name
  ) values (
    p_company, 'compra', v_date, p_product_name, p_sku, coalesce(p_description,''), p_qty, p_unit_cost, v_total,
    p_supplier_name, coalesce(p_note,''), p_user_name,
    p_pack_mode, case when p_pack_mode then p_pack_qty else 0 end,
    case when p_pack_mode then p_pack_name else '' end, case when p_pack_mode then p_base_unit_name else '' end
  ) returning id into v_tx_id;

  select stock, min_stock into v_stock, v_min_stock
    from public.products where id = p_product_id and company_id = p_company for update;
  if found then
    v_new_stock := v_stock + p_qty;
    update public.products
      set stock = v_new_stock, cost = p_unit_cost, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
      where id = p_product_id;
    insert into public.product_history (company_id, product_id, date, action, qty, user_name)
      values (p_company, p_product_id, v_date, 'Compra', p_qty, p_user_name);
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

  return v_tx_id;
end;
$$;
drop function if exists public.record_purchase(uuid,uuid,text,uuid,text,text,text,numeric,numeric,numeric,text,text,boolean,numeric,text,text);
revoke all on function public.record_purchase(uuid,uuid,text,uuid,text,text,text,numeric,numeric,numeric,text,text,boolean,numeric,text,text,date) from public;
grant execute on function public.record_purchase(uuid,uuid,text,uuid,text,text,text,numeric,numeric,numeric,text,text,boolean,numeric,text,text,date) to authenticated;

-- ── add_warehouse_movement() — + p_client_date / p_client_time ─────────────
create or replace function public.add_warehouse_movement(
  p_company            uuid,
  p_type               text,   -- 'entrada' | 'salida' | 'traslado' | 'envio_inventario'
  p_product_id         uuid,
  p_product_name       text,
  p_sku                text,
  p_qty                numeric,
  p_from_location_id   uuid default null,
  p_from_location_name text default null,
  p_to_location_id     uuid default null,
  p_to_location_name   text default null,
  p_reason             text default '',
  p_user_name          text default null,
  p_pack_name          text default null,
  p_pack_qty           numeric default null,
  p_pack_price         numeric default null,
  p_client_date        date default null,
  p_client_time        text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare v_id uuid;
begin
  if not (public.has_perm(p_company,'gestionar_almacen') or public.has_perm(p_company,'registrar_compras') or public.has_perm(p_company,'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;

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
$$;
drop function if exists public.add_warehouse_movement(uuid,text,uuid,text,text,numeric,uuid,text,uuid,text,text,text,text,numeric,numeric);
revoke all on function public.add_warehouse_movement(uuid,text,uuid,text,text,numeric,uuid,text,uuid,text,text,text,text,numeric,numeric,date,text) from public;
grant execute on function public.add_warehouse_movement(uuid,text,uuid,text,text,numeric,uuid,text,uuid,text,text,text,text,numeric,numeric,date,text) to authenticated;

-- ── record_warehouse_purchase() — + p_client_date / p_client_time ──────────
create or replace function public.record_warehouse_purchase(
  p_company               uuid,
  p_supplier_id           uuid,
  p_supplier_name         text,
  p_warehouse_product_id  uuid,
  p_warehouse_product_name text,
  p_sku                   text,
  p_description            text,
  p_location_id            uuid,
  p_location_name          text,
  p_pack_count             numeric,
  p_pack_name              text,
  p_pack_qty               numeric,
  p_unit_cost              numeric,
  p_note                   text,
  p_user_name              text,
  p_client_date            date default null,
  p_client_time            text default null
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_total numeric := p_pack_count * p_unit_cost;
  v_orders integer; v_spent numeric;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;

  insert into public.transactions (
    company_id, type, target, date, time, product, sku, description, qty,
    pack_name, pack_qty, unit_cost, total, supplier, location_id, location_name, note, created_by
  ) values (
    p_company, 'compra', 'almacen', v_date, v_time, p_warehouse_product_name, p_sku, coalesce(p_description,''), p_pack_count,
    p_pack_name, p_pack_qty, p_unit_cost, v_total, p_supplier_name, p_location_id, p_location_name, coalesce(p_note,''), p_user_name
  );

  perform public.add_warehouse_movement(
    p_company            => p_company,
    p_type                => 'entrada',
    p_product_id          => p_warehouse_product_id,
    p_product_name        => p_warehouse_product_name,
    p_sku                 => p_sku,
    p_qty                 => p_pack_count,
    p_to_location_id      => p_location_id,
    p_to_location_name    => p_location_name,
    p_reason              => 'Compra a proveedor: ' || p_supplier_name,
    p_user_name           => p_user_name,
    p_pack_name           => p_pack_name,
    p_pack_qty            => p_pack_qty,
    p_client_date         => v_date,
    p_client_time         => v_time
  );

  if p_supplier_id is not null then
    select total_orders, total_spent into v_orders, v_spent
      from public.suppliers where id = p_supplier_id and company_id = p_company for update;
    if found then
      update public.suppliers
        set total_orders = coalesce(v_orders,0)+1, total_spent = coalesce(v_spent,0) + v_total,
            last_order = v_date::text, updated_at = now()
        where id = p_supplier_id;
    end if;
  end if;

  return v_total;
end;
$$;
drop function if exists public.record_warehouse_purchase(uuid,uuid,text,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text);
revoke all on function public.record_warehouse_purchase(uuid,uuid,text,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,date,text) from public;
grant execute on function public.record_warehouse_purchase(uuid,uuid,text,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,date,text) to authenticated;

-- ── record_sale() — + p_client_date ─────────────────────────────────────────
create or replace function public.record_sale(
  p_company        uuid,
  p_cart           jsonb,
  p_user_name      text,
  p_client_name    text default 'Cliente',
  p_payment_method text default 'Efectivo',
  p_client_date    date default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_product_id uuid;
  v_item_name text;
  v_item_qty numeric;
  v_price numeric; v_description text; v_stock numeric; v_min_stock numeric; v_new_stock numeric;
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

  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id := (v_item->>'id')::uuid;
    v_item_qty   := (v_item->>'qty')::numeric;
    select stock into v_stock from public.products where id = v_product_id and company_id = p_company;
    if not found then
      raise exception 'El producto "%" ya no existe.', coalesce(v_item->>'name','');
    end if;
    if v_stock < v_item_qty then
      raise exception 'Stock insuficiente para "%": quedan %, se intentó vender %.', v_item->>'name', v_stock, v_item_qty;
    end if;
  end loop;

  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id := (v_item->>'id')::uuid;
    v_item_name  := v_item->>'name';
    v_item_qty   := (v_item->>'qty')::numeric;

    select price, description, stock, min_stock into v_price, v_description, v_stock, v_min_stock
      from public.products where id = v_product_id and company_id = p_company;

    v_new_stock := v_stock - v_item_qty;

    insert into public.transactions (
      company_id, type, date, product, sku, description, qty, unit_price, total, client, note, created_by,
      pack_mode, pack_qty, pack_name, base_unit_name, payment_method
    ) values (
      p_company, 'venta', v_date, v_item_name, v_item->>'sku', coalesce(v_description,''), v_item_qty,
      v_price, v_price * v_item_qty, coalesce(p_client_name,'Cliente'), '', p_user_name,
      coalesce((v_item->>'packMode')::boolean,false), coalesce((v_item->>'packQty')::numeric,0),
      coalesce(v_item->>'packName',''), coalesce(v_item->>'baseUnitName',''), coalesce(p_payment_method,'Efectivo')
    ) returning id into v_tx_id;

    v_tx_ids := v_tx_ids || v_tx_id;

    update public.products
      set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
      where id = v_product_id;

    insert into public.product_history (company_id, product_id, date, action, qty, user_name)
      values (p_company, v_product_id, v_date, 'Venta', v_item_qty, p_user_name);
  end loop;

  return to_jsonb(v_tx_ids);
end;
$$;
drop function if exists public.record_sale(uuid,jsonb,text,text,text);
revoke all on function public.record_sale(uuid,jsonb,text,text,text,date) from public;
grant execute on function public.record_sale(uuid,jsonb,text,text,text,date) to authenticated;

-- ── send_warehouse_to_inventory() — unit_qty recalculado server-side desde
--    el pack_qty REAL del producto de almacén + p_client_date/p_client_time ─
create or replace function public.send_warehouse_to_inventory(
  p_company               uuid,
  p_warehouse_product_id  uuid,
  p_warehouse_product_name text,
  p_sku                    text,
  p_location_id            uuid,
  p_location_name          text,
  p_pack_count             numeric,
  p_pack_name              text,
  p_unit_qty               numeric,  -- ya NO se usa (ver BUG 3 / v_unit_qty); se
                                      -- deja el parámetro para no romper la firma.
  p_store_product_id       uuid,
  p_store_product_name     text,
  p_reason                 text,
  p_user_name              text,
  p_client_date            date default null,
  p_client_time            text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_stock numeric; v_min_stock numeric; v_new_stock numeric; v_movement_id uuid;
  v_pack_qty numeric;
  v_unit_qty numeric;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
begin
  if not public.has_perm(p_company,'gestionar_almacen') then
    raise exception 'No autorizado.';
  end if;

  -- BUG 3: antes se confiaba en p_unit_qty (calculado en el cliente) para
  -- decidir cuánto stock sumarle a la tienda — acá se recalcula con el
  -- pack_qty REAL guardado en warehouse_products, para que nunca pueda
  -- quedar desalineado de lo que efectivamente se descontó del almacén.
  select pack_qty into v_pack_qty
    from public.warehouse_products where id = p_warehouse_product_id and company_id = p_company;
  if not found then raise exception 'El producto de almacén ya no existe.'; end if;
  v_unit_qty := p_pack_count * coalesce(v_pack_qty, 1);

  perform public.adjust_warehouse_stock(p_company, p_warehouse_product_id, p_warehouse_product_name, p_sku, p_location_id, p_location_name, -p_pack_count);

  select stock, min_stock into v_stock, v_min_stock
    from public.products where id = p_store_product_id and company_id = p_company for update;
  if not found then raise exception 'El producto de tienda seleccionado ya no existe.'; end if;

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
$$;
drop function if exists public.send_warehouse_to_inventory(uuid,uuid,text,text,uuid,text,numeric,text,numeric,uuid,text,text,text);
revoke all on function public.send_warehouse_to_inventory(uuid,uuid,text,text,uuid,text,numeric,text,numeric,uuid,text,text,text,date,text) from public;
grant execute on function public.send_warehouse_to_inventory(uuid,uuid,text,text,uuid,text,numeric,text,numeric,uuid,text,text,text,date,text) to authenticated;

-- ── sell_warehouse_to_supplier() — + p_client_date / p_client_time ─────────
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
  p_client_time            text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_total numeric := p_pack_count * p_unit_price_per_pack;
  v_sale_id uuid;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
begin
  if not public.has_perm(p_company,'gestionar_proveedores') then
    raise exception 'No autorizado.';
  end if;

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

  insert into public.supplier_sales (
    company_id, supplier, product, description, sku, qty, pack_name, pack_qty,
    unit_price, total, status, note, warehouse_product_id, location_id, location_name, date
  ) values (
    p_company, p_supplier_name, p_warehouse_product_name, coalesce(p_description,''), coalesce(p_sku,''),
    p_pack_count, p_pack_name, p_pack_qty, p_unit_price_per_pack, v_total, coalesce(p_status,'Entregado'),
    coalesce(p_note,''), p_warehouse_product_id, p_location_id, p_location_name, v_date
  ) returning id into v_sale_id;

  return v_sale_id;
end;
$$;
drop function if exists public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text);
revoke all on function public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text,date,text) from public;
grant execute on function public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text,date,text) to authenticated;

-- ── cancel_supplier_sale() — + p_client_date / p_client_time (para la
--    "devolución" de stock que genera, ver rama con warehouse_product_id) ──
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

  update public.supplier_sales set status = 'Cancelado', updated_at = now() where id = p_sale_id;
end;
$$;
drop function if exists public.cancel_supplier_sale(uuid,uuid,text);
revoke all on function public.cancel_supplier_sale(uuid,uuid,text,date,text) from public;
grant execute on function public.cancel_supplier_sale(uuid,uuid,text,date,text) to authenticated;

-- 0014_dashboard_summary_and_indexes.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0014_dashboard_summary_and_indexes.sql
--
-- Encontrado en una auditoría de rendimiento: DashboardModule.jsx (la
-- pantalla de inicio, la que más tiempo pasa abierta) se suscribía a TODA
-- la tabla `transactions` de la empresa SIN límite — y por cómo funciona
-- `subscribeToCollection` (ver shared.js), cualquier venta o compra hecha
-- por CUALQUIER empleado, en CUALQUIER módulo, disparaba una re-descarga de
-- la tabla COMPLETA para cada usuario que tuviera el Dashboard abierto en
-- ese momento. Como `transactions` es un historial que solo crece, esto
-- empeora con el tiempo — es exactamente el patrón de "datos acumulados"
-- pegándole cada vez más fuerte al rendimiento.
--
-- Lo único que el Dashboard necesita de esa tabla es:
--   1. Ventas/compras de HOY (conteo + total).
--   2. Los últimos 5 movimientos.
--   3. Un ranking de más/menos vendidos (esto sí necesita el histórico
--      completo — pero agregado por producto, no fila por fila).
--
-- Esta función hace esas 3 cosas EN LA BASE DE DATOS con `GROUP BY`/`COUNT`/
-- `SUM`/`LIMIT` — devuelve un JSON chiquito sin importar cuántas filas tenga
-- `transactions`, en vez de bajar la tabla entera al navegador para que el
-- JS la agregue ahí. Es una función normal (sin SECURITY DEFINER): corre
-- con los mismos permisos de quien la llama, así que respeta la política
-- RLS `transactions_select` tal cual ya la respetaba el SELECT directo que
-- hacía el cliente — ningún cambio de a quién se le muestra qué.
-- ═══════════════════════════════════════════════════════════════════════════

-- Índice para las 2 condiciones nuevas que se filtran seguido y que el
-- índice existente (company_id, created_at desc) no cubre bien: "ventas/
-- compras de HOY" (company_id + type + date) y "todas las ventas, para el
-- ranking" (company_id + type).
create index if not exists transactions_company_type_date_idx
  on public.transactions(company_id, type, date);

create or replace function public.dashboard_transactions_summary(
  p_company     uuid,
  p_client_date date default null
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_date date := coalesce(p_client_date, current_date);
  v_result jsonb;
begin
  select jsonb_build_object(
    'salesToday', (
      select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0))
      from public.transactions
      where company_id = p_company and type = 'venta' and date = v_date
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
        where company_id = p_company and type in ('venta', 'compra')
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
        select coalesce(sku, product) as key, max(product) as name, sum(qty) as qty
        from public.transactions
        where company_id = p_company and type = 'venta'
        group by coalesce(sku, product)
      ) a
    )
  ) into v_result;

  return v_result;
end;
$$;
revoke all on function public.dashboard_transactions_summary(uuid, date) from public;
grant execute on function public.dashboard_transactions_summary(uuid, date) to authenticated;

-- 0015_product_history_company_index.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0015_product_history_company_index.sql
--
-- Hasta ahora `product_history` solo se consultaba por producto individual
-- (ficha de un producto en Inventario), y el único índice que tenía era
-- (product_id, created_at desc). Con el fix del Historial general que ahora
-- también trae los ajustes manuales de stock (mermas/correcciones) de TODA
-- la empresa — ver MovementsModule.jsx / TransactionHistory.jsx — la
-- consulta pasa a filtrar por company_id y ordenar por created_at, que sin
-- este índice haría un escaneo secuencial de toda la tabla.
-- ═══════════════════════════════════════════════════════════════════════════
create index if not exists product_history_company_id_created_at_idx
  on public.product_history(company_id, created_at desc);

-- 0016_fix_cancelled_supplier_sale_stock.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0016_fix_cancelled_supplier_sale_stock.sql
--
-- BUG ENCONTRADO EN REVISIÓN: en "Venta a Proveedor" (SupplierSaleTab.jsx),
-- el campo Estado permite elegir "Cancelado" DESDE LA CREACIÓN de la venta
-- (no solo cancelar una ya existente). Pero sell_warehouse_to_supplier()
-- SIEMPRE descontaba el stock del almacén (llamando a add_warehouse_movement
-- tipo 'salida') sin importar el estado elegido — así que una venta creada
-- directamente como "Cancelado" igual restaba el stock como si se hubiera
-- entregado de verdad, y como ya nace marcada "Cancelado" nadie vuelve a
-- tocar el botón "Cancelar" (que sí devuelve el stock) — la merma quedaba
-- permanente y el conteo de almacén se desalineaba con la mercadería física.
--
-- Arreglo: solo se descuenta stock si la venta NO nace cancelada.
-- ═══════════════════════════════════════════════════════════════════════════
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
  p_client_time            text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_total numeric := p_pack_count * p_unit_price_per_pack;
  v_sale_id uuid;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
begin
  if not public.has_perm(p_company,'gestionar_proveedores') then
    raise exception 'No autorizado.';
  end if;

  -- BUG: antes esto se ejecutaba SIEMPRE, incluso si p_status llegaba como
  -- 'Cancelado' desde el formulario de alta — descontando stock de una
  -- venta que nunca se consideró "realmente hecha".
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
    company_id, supplier, product, description, sku, qty, pack_name, pack_qty,
    unit_price, total, status, note, warehouse_product_id, location_id, location_name, date
  ) values (
    p_company, p_supplier_name, p_warehouse_product_name, coalesce(p_description,''), coalesce(p_sku,''),
    p_pack_count, p_pack_name, p_pack_qty, p_unit_price_per_pack, v_total, coalesce(p_status,'Entregado'),
    coalesce(p_note,''), p_warehouse_product_id, p_location_id, p_location_name, v_date
  ) returning id into v_sale_id;

  return v_sale_id;
end;
$$;
-- No hace falta drop/regrant: mismo nombre y misma firma que la versión de
-- 0013_fix_dates_and_server_side_totals.sql — CREATE OR REPLACE alcanza.

-- 0017_delete_warehouse_product_rpc.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0017_delete_warehouse_product_rpc.sql
--
-- Encontrado en revisión: el botón "Eliminar" de un producto de Almacén
-- (ProductosTab.jsx) hacía un DELETE directo del cliente contra
-- `warehouse_products` — pero la policy RLS de borrado de la tabla
-- HERMANA `warehouse_stock` (donde vive el stock real) exige el permiso
-- 'eliminar_registros', mientras que toda la pestaña "Mis Productos" (y su
-- botón "Eliminar") solo exige 'gestionar_almacen'. Como el DELETE de
-- warehouse_products en sí SÍ acepta 'gestionar_almacen' (ver
-- warehouse_products_delete en 0002_rls.sql), el producto del catálogo se
-- borraba pero las filas de `warehouse_stock` con su stock quedaban
-- huérfanas — el producto seguía apareciendo con su stock en el Mapa
-- (que lee el nombre/sku DENORMALIZADO directo de warehouse_stock, no de
-- warehouse_products), dando la sensación de que "no se puede eliminar".
--
-- Esta función hace las 2 cosas en un solo paso atómico, con el MISMO
-- permiso que ya usa el resto de la pestaña (gestionar_almacen).
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.delete_warehouse_product(
  p_company    uuid,
  p_product_id uuid
)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not (public.has_perm(p_company,'gestionar_almacen') or public.has_perm(p_company,'eliminar_registros')) then
    raise exception 'No autorizado.';
  end if;

  delete from public.warehouse_stock where product_id = p_product_id and company_id = p_company;
  delete from public.warehouse_products where id = p_product_id and company_id = p_company;
end;
$$;
revoke all on function public.delete_warehouse_product(uuid,uuid) from public;
grant execute on function public.delete_warehouse_product(uuid,uuid) to authenticated;

-- 0018_enforce_subscription_active_employee_writes.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0018_enforce_subscription_active_employee_writes.sql
--
-- Vulnerabilidad corregida: el alta de empleados no validaba en el servidor
-- que la suscripción de la empresa estuviera activa. La UI ocultaba la
-- pantalla principal con PaywallScreen, pero:
--   1. El Panel (RolePanel → "Registrar Empleado") seguía montado en el DOM.
--   2. Nada en el backend/DB impedía el INSERT si alguien lo disparaba de
--      todas formas (ej. re-montando el componente, o llamando la RPC/
--      endpoint directo desde la consola).
--
-- Este archivo agrega la validación de suscripción en el ÚNICO lugar donde
-- realmente puede aplicarse desde SQL: la función join_company() (la usa el
-- flujo de "unirse a una empresa existente") y, como defensa en profundidad,
-- la policy de INSERT de public.users (por si algún día se inserta directo
-- desde el cliente sin pasar por una RPC).
--
-- OJO — IMPORTANTE: api/create-employee.js (el flujo real y principal de alta
-- de empleados) usa la SERVICE ROLE KEY, que por diseño de Supabase BYPASEA
-- RLS por completo — ninguna policy de esta tabla se evalúa para ese cliente.
-- Por eso el chequeo equivalente para ese camino se agregó DENTRO del propio
-- endpoint (api/create-employee.js), no acá. Esta migración cubre lo que SÍ
-- puede cubrir SQL: RPCs SECURITY DEFINER (que también bypasean RLS, así que
-- necesitan su propio "if not ... raise exception") y la policy para
-- cualquier insert directo del cliente autenticado normal.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Helper: ¿la empresa tiene trial vigente o plan pagado vigente? ─────────
create or replace function public.is_subscription_active(p_company uuid)
returns boolean
language sql security definer stable
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.subscriptions
    where company_id = p_company
      and (
        (status = 'trial'  and trial_ends_at is not null and trial_ends_at > now())
        or
        (status = 'active' and paid_until   is not null and paid_until   > now())
      )
  );
$$;
revoke all on function public.is_subscription_active(uuid) from public;
grant execute on function public.is_subscription_active(uuid) to authenticated;

-- ── join_company(): agregar el chequeo ANTES de insertar el perfil ────────
create or replace function public.join_company(
  p_company_id uuid,
  p_name       text,
  p_email      text
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'No autenticado.'; end if;
  if not exists (select 1 from public.companies where id = p_company_id) then
    raise exception 'La empresa no existe.';
  end if;

  -- Bloqueo estricto: sin suscripción activa (ni trial ni plan pagado
  -- vigente), nadie puede sumarse como empleado de esa empresa. errcode
  -- 42501 (insufficient_privilege) hace que PostgREST devuelva HTTP 403,
  -- no un 400/500 genérico.
  if not public.is_subscription_active(p_company_id) then
    raise exception 'La suscripción de esta empresa no está activa.'
      using errcode = '42501';
  end if;

  insert into public.users (id, company_id, name, email, role, permissions, active)
  values (v_uid, p_company_id, p_name, p_email, 'empleado', public.default_permissions(), true);
end;
$$;
revoke all on function public.join_company(uuid,text,text) from public;
grant execute on function public.join_company(uuid,text,text) to authenticated;

-- ── Defensa en profundidad: policy de INSERT de public.users ──────────────
-- Cubre el caso de un insert directo del cliente (fuera de las RPC), que
-- hoy no existe en el código pero podría agregarse en el futuro sin este
-- candado. No protege api/create-employee.js (ver nota arriba).
drop policy if exists users_insert on public.users;
create policy users_insert on public.users
  for insert with check (
    auth.uid() = id
    and role in ('owner','empleado')
    and (
      (role = 'owner' and company_id = id)
      or
      (
        role = 'empleado'
        and company_id <> id
        and permissions = public.default_permissions()
        and public.is_subscription_active(company_id)
      )
    )
  );

-- 00191_product_presentations_and_case_breakdown.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 00191_product_presentations_and_case_breakdown.sql
--
-- Soporta la jerarquía de abastecimiento de 3 niveles Caja → Packs →
-- Unidades sueltas, centralizando el stock en una única base (unidades):
--
--   1. ALMACÉN: "cuántos Packs trae la Caja" × "cuántas Unidades trae cada
--      Pack" se guardan por separado (packs_per_case / units_per_pack) SOLO
--      como desglose informativo/editable — pack_qty sigue siendo la ÚNICA
--      cifra que el resto del sistema (RPCs de almacén, envío a tienda,
--      movimientos) usa como "unidades totales por caja", exactamente igual
--      que antes. El frontend calcula pack_qty = packs_per_case *
--      units_per_pack y lo manda como siempre — ver src/utils/packaging.js
--      (calcUnitsPerCase) y src/modules/InventoryModule.jsx.
--
--   2. INVENTARIO (Tienda): products.presentations guarda el array de
--      formas de venta de un producto — Unidad, Pack, Caja, etc. — cada una
--      con su propio multiplicador de stock (en unidades base), precio y
--      código de barras. products.price / products.pack_qty / products.barcode
--      NO se eliminan: siguen siendo la fuente de verdad para el resto de
--      la app (tabla, ficha, ajuste de stock, POS, RLS...) mientras esos
--      consumidores no se migran a leer `presentations` directamente. El
--      frontend los deriva de `presentations` antes de guardar (ver
--      deriveLegacyFieldsFromPresentations en packaging.js): price/barcode
--      vienen de la presentación con multiplicador 1 ("Unidad"), pack_qty
--      del multiplicador de la siguiente presentación de empaque ("Pack").
--
-- No se necesitan cambios de RLS: 0002_rls.sql asegura estas tablas a nivel
-- de FILA (company_id), no de columna — cualquier columna nueva queda
-- automáticamente cubierta por las policies ya existentes.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── PRODUCTS: presentaciones de venta ───────────────────────────────────────
alter table public.products
  add column if not exists presentations jsonb not null default '[]'::jsonb;

comment on column public.products.presentations is
  'Array [{id,name,multiplier,price,barcode}] de formas de venta del producto, '
  'en unidades base (multiplier=1 = "Unidad"). Es la fuente de verdad nueva; '
  'products.price/pack_qty/barcode se siguen escribiendo en paralelo, derivados '
  'de este array, por compatibilidad con el resto de la app (ver packaging.js).';

-- Sanity check liviano: solo valida que sea un array (la validación de
-- negocio real — multiplicador base único, precios > 0, sin duplicados —
-- vive en el frontend, ver validatePresentations() en packaging.js, igual
-- que el resto de las reglas de negocio de este proyecto).
alter table public.products
  add constraint products_presentations_is_array
  check (jsonb_typeof(presentations) = 'array');

-- ── WAREHOUSE_PRODUCTS: desglose Caja → Packs → Unidades ───────────────────
alter table public.warehouse_products
  add column if not exists packs_per_case numeric(14,3),
  add column if not exists units_per_pack numeric(14,3);

comment on column public.warehouse_products.packs_per_case is
  'Cuántos Packs trae 1 Caja — desglose informativo. pack_qty (unidades '
  'totales por caja) sigue siendo packs_per_case * units_per_pack.';
comment on column public.warehouse_products.units_per_pack is
  'Cuántas Unidades sueltas trae 1 Pack — desglose informativo de pack_qty.';

alter table public.warehouse_products
  add constraint warehouse_products_packs_per_case_nonneg check (packs_per_case is null or packs_per_case >= 0),
  add constraint warehouse_products_units_per_pack_nonneg check (units_per_pack is null or units_per_pack >= 0);

-- 0019_kits_bulk_presentations.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0019_kits_bulk_presentations.sql
--
-- Objetivo: soportar Kits/Packs/Cajas y Venta a Granel (peso) a partir de un
-- único stock base, con precios que se congelan por ticket.
--
-- DECISIÓN DE DISEÑO CLAVE: un único concepto — "factor" — modela tanto los
-- kits como el granel. `product_presentations.factor` responde siempre la
-- misma pregunta: "¿a cuántas unidades BASE equivale UNA de estas
-- presentaciones?". Para el Pack Oreo (6 galletas) factor=6. Para la Caja
-- (10 packs) factor=60. Para "Kilogramo" de arroz factor=1.000 (porque el
-- stock base YA está en kg). Para "Saco 35kg" factor=35.000. Es la MISMA
-- columna, el MISMO tipo de dato, la MISMA multiplicación en la única RPC
-- que descuenta stock — no hace falta bifurcar la lógica por unit_type en
-- ningún lado del cálculo, solo en la validación de "no vendas medio
-- alfajor" (ver record_sale_v2).
--
-- DECISIÓN: KG en decimal, no gramos enteros. `products.stock` ya era
-- numeric(14,3) desde 0001_schema.sql — 3 decimales = precisión de GRAMO
-- (0.001 kg = 1 g) sin necesitar una columna ni una unidad de medida
-- distinta para productos a granel. "35 kg" se guarda como 35.000 en la
-- MISMA columna que hoy guarda "60" unidades de Oreo. Elegí esto en vez de
-- guardar gramos enteros porque evitaba una conversión ×1000/÷1000 en cada
-- lectura/escritura de la UI (que ya muestra `stock` tal cual en kg en
-- todos los reportes) sin ganar nada a cambio — 3 decimales ya cubre el
-- caso de uso (fracciones de gramo no son razonables en un POS de tienda).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── PRODUCTS: el Producto Base gana un unit_type ────────────────────────────
alter table public.products
  add column unit_type       text not null default 'unidad' check (unit_type in ('unidad','peso')),
  add column base_unit_label text not null default 'un';   -- 'un' | 'kg' | 'g' | 'L' ... solo para mostrar, no afecta el cálculo

comment on column public.products.unit_type is
  'unidad = se vende por unidades enteras (contables). peso = se vende por fracciones decimales (kg). Determina si record_sale_v2 exige que qty_base sea entero.';
comment on column public.products.stock is
  'Stock BASE del producto — SIEMPRE en la unidad más pequeña indivisible: 1 galleta suelta, o 1.000 kg. Todas las presentaciones (packs, cajas, sacos, "Kilogramo") son múltiplos de esta misma unidad vía product_presentations.factor.';

-- ── PRODUCT_PRESENTATIONS: las formas en que se compra/vende un producto ───
create table public.product_presentations (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  product_id       uuid not null references public.products(id) on delete cascade,
  name             text not null,                          -- 'Unidad', 'Pack x6', 'Caja x10 packs', 'Kilogramo', 'Saco 35kg'
  barcode          text,                                    -- el pack/caja suele traer SU PROPIO código de barras, distinto al de la unidad suelta
  factor           numeric(14,3) not null check (factor > 0), -- cuántas unidades BASE hay en UNA de esta presentación
  price            numeric(14,2) not null default 0,        -- precio de venta de ESTA presentación completa (precio del pack, precio de 1 kg) — NO precio por unidad base
  is_default_sale  boolean not null default false,          -- cuál aparece preseleccionada en el POS
  is_purchase_only boolean not null default false,          -- ej. "Saco 35kg": se usa para INGRESAR stock, no se vende tal cual en caja
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz
);
create index product_presentations_product_id_idx on public.product_presentations(product_id);
-- Un código de barras no puede repetirse dentro de la misma empresa (sí
-- puede repetirse ENTRE empresas distintas — cada una escanea su propio
-- catálogo). Parcial: permite múltiples filas con barcode NULL/''.
create unique index product_presentations_barcode_idx
  on public.product_presentations(company_id, barcode)
  where barcode is not null and barcode <> '';

comment on column public.product_presentations.factor is
  'Unidades BASE que representa UNA de esta presentación. Pack x6 → 6. Caja de 10 packs → 60. "Kilogramo" de un producto a granel → 1.000 (el stock base ya está en kg). "Saco 35kg" → 35.000.';
comment on column public.product_presentations.price is
  'Precio de venta de UNA unidad de ESTA presentación (precio del pack completo, precio de 1 kg) — no un precio "por unidad base". Se congela en sale_items.unit_price al momento de vender; cambiarlo acá NUNCA reescribe ventas pasadas.';

-- ── Trigger: una presentación no puede "apuntar" a un producto de OTRA
--    empresa (aunque su propio company_id sea válido para RLS) — mismo tipo
--    de control que ya usa enforce_users_update()/enforce_companies_update()
--    en 0002_rls.sql. Esto corre SIEMPRE, incluso desde funciones
--    SECURITY DEFINER que bypasean RLS, porque los triggers de fila no se
--    saltan nunca — a diferencia de una policy RLS, que sí se puede
--    bypasear con la service_role key o dentro de otra función definer. ──
create or replace function public.enforce_product_presentations_write()
returns trigger language plpgsql as $$
declare v_product_company uuid;
begin
  if tg_op = 'UPDATE' then
    if new.product_id <> old.product_id then
      raise exception 'No se puede reasignar una presentación a otro producto.';
    end if;
    if new.company_id <> old.company_id then
      raise exception 'No se puede mover una presentación a otra empresa.';
    end if;
  end if;

  select company_id into v_product_company from public.products where id = new.product_id;
  if v_product_company is null then
    raise exception 'El producto base no existe.';
  end if;
  if v_product_company <> new.company_id then
    raise exception 'La presentación debe pertenecer a la misma empresa que su producto base.';
  end if;

  new.updated_at := now();
  return new;
end;
$$;
create trigger product_presentations_before_write
  before insert or update on public.product_presentations
  for each row execute function public.enforce_product_presentations_write();

-- ── RLS product_presentations — mismo patrón que products (0002_rls.sql) ──
alter table public.product_presentations enable row level security;

create policy product_presentations_select on public.product_presentations
  for select using (
    public.has_perm(company_id,'ver_inventario') or public.has_perm(company_id,'crear_productos') or public.has_perm(company_id,'editar_productos')
  );
create policy product_presentations_insert on public.product_presentations
  for insert with check ( public.has_perm(company_id,'crear_productos') );
create policy product_presentations_update on public.product_presentations
  for update using ( public.has_perm(company_id,'editar_productos') );
  -- Caso 3 ("el administrador actualiza el precio en product_presentations")
  -- pasa exactamente por acá: es un UPDATE directo del cliente, protegido
  -- por RLS + el trigger de arriba — no necesita una RPC dedicada porque
  -- cambiar un precio de catálogo no es una operación transaccional (no
  -- toca stock ni dinero ya cobrado).
create policy product_presentations_delete on public.product_presentations
  for delete using ( public.has_perm(company_id,'eliminar_registros') );

-- ═══════════════════════════════════════════════════════════════════════════
-- SALES / SALE_ITEMS — el ticket inmutable
-- ═══════════════════════════════════════════════════════════════════════════
create table public.sales (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id) on delete cascade,
  date            date not null,
  time            text not null default to_char(now(),'HH24:MI'),
  client          text not null default 'Cliente',
  payment_method  text not null default 'Efectivo',
  subtotal        numeric(14,2) not null default 0,
  total           numeric(14,2) not null default 0,
  status          text not null default 'completada' check (status in ('completada','cancelada')),
  created_by      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz
);
create index sales_company_id_idx on public.sales(company_id, created_at desc);

create table public.sale_items (
  id                          uuid primary key default gen_random_uuid(),
  sale_id                     uuid not null references public.sales(id) on delete cascade,
  company_id                  uuid not null references public.companies(id) on delete cascade,

  -- FKs "vivas" — sirven para reportes/joins de HOY. Son nullable y con
  -- ON DELETE SET NULL a propósito: si mañana borran el producto o la
  -- presentación del catálogo, el TICKET DE HOY no debe desaparecer ni
  -- quedar huérfano — por eso cada dato que importa para reconstruir el
  -- recibo también se guarda "congelado" abajo, en las columnas *_snapshot.
  product_id                  uuid references public.products(id) on delete set null,
  presentation_id             uuid references public.product_presentations(id) on delete set null,

  -- ── Snapshot: esto es lo que hace inmutable al ticket. Se escribe UNA
  --    vez, dentro de record_sale_v2(), leyendo el precio/factor/nombre
  --    REALES de la base en ese instante — y no hay ninguna policy RLS que
  --    permita a un cliente hacer UPDATE sobre esta tabla después (ver
  --    abajo). Cambiar product_presentations.price mañana no reescribe
  --    ni un solo char de estas columnas. ──
  product_name_snapshot       text not null,
  sku_snapshot                text,
  presentation_name_snapshot  text not null,
  unit_type_snapshot          text not null,
  factor_snapshot             numeric(14,3) not null,
  qty_presentation            numeric(14,3) not null,  -- cuánto de la PRESENTACIÓN se vendió: 1 pack, 2 cajas, 0.650 (si la presentación es "Kilogramo")
  qty_base                    numeric(14,3) not null,  -- factor_snapshot × qty_presentation — lo que REALMENTE se descontó de products.stock
  unit_price                  numeric(14,2) not null,  -- precio de product_presentations.price al momento de la venta, congelado
  line_total                  numeric(14,2) not null,  -- unit_price × qty_presentation, congelado

  created_at                  timestamptz not null default now()
);
create index sale_items_sale_id_idx on public.sale_items(sale_id);
create index sale_items_company_id_idx on public.sale_items(company_id, created_at desc);
create index sale_items_product_id_idx on public.sale_items(product_id);

comment on table public.sale_items is
  'Líneas de venta INMUTABLES. Sin policies de UPDATE/DELETE para el cliente (ver RLS abajo) — la única forma de que exista o cambie una fila acá es record_sale_v2()/cancel_sale(), y ninguna de las dos acepta un precio como parámetro: el precio SIEMPRE se lee de product_presentations dentro de la función.';

-- ── RLS sales/sale_items ────────────────────────────────────────────────────
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;

create policy sales_select on public.sales
  for select using (
    public.has_perm(company_id,'registrar_ventas') or public.has_perm(company_id,'ver_metricas_financieras')
  );
create policy sale_items_select on public.sale_items
  for select using (
    public.has_perm(company_id,'registrar_ventas') or public.has_perm(company_id,'ver_metricas_financieras')
  );

-- A PROPÓSITO no hay policies de insert/update/delete en ninguna de las 2
-- tablas. Con RLS activo y CERO policies para un comando, Postgres deniega
-- ESE comando por completo para cualquier cliente autenticado normal — no
-- hay forma de que alguien haga `.from('sale_items').update(...)` desde el
-- navegador ni desde curl/Postman con un token válido, sin importar su rol
-- o permisos. Las únicas 2 funciones que escriben acá son SECURITY DEFINER
-- (record_sale_v2, cancel_sale) — bypasean RLS por ser dueñas de la tabla,
-- pero como se ve más abajo, ninguna de las dos recibe un precio del
-- cliente: record_sale_v2 SIEMPRE lee product_presentations.price fresco
-- dentro de la transacción, y cancel_sale nunca toca unit_price/line_total,
-- solo el status. Esta es la garantía real de "el precio se congela" que
-- pide el requerimiento — no es una convención de la UI que alguien podría
-- saltarse, es algo que la base de datos hace estructuralmente imposible.

-- ═══════════════════════════════════════════════════════════════════════════
-- record_sale_v2() — reemplaza a record_sale() para carritos que usan
-- presentaciones. Cada item del carrito es:
--   { "presentation_id": uuid, "mode": "qty" | "amount", "value": numeric }
--   • mode "qty": value = cuántas presentaciones (1 pack, 2 cajas, o 0.650
--     si la presentación ES "Kilogramo" — venta por peso directo).
--   • mode "amount": value = monto en soles ingresado en el POS (el "S/
--     2.00" del Caso 3) — la función calcula la fracción de kg SERVIDOR-
--     SIDE con el precio real, nunca confía en un qty ya calculado por el
--     cliente (mismo espíritu que el BUG 2/BUG 3 que ya corrigieron en
--     0013_fix_dates_and_server_side_totals.sql).
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.record_sale_v2(
  p_company        uuid,
  p_cart           jsonb,
  p_user_name      text,
  p_client_name    text default 'Cliente',
  p_payment_method text default 'Efectivo',
  p_client_date    date default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_item              jsonb;
  v_presentation_id   uuid;
  v_mode              text;
  v_value             numeric;
  v_pres              record;
  v_qty_presentation  numeric;
  v_qty_base          numeric;
  v_line_total        numeric;
  v_new_stock         numeric;
  v_sale_id           uuid;
  v_subtotal          numeric := 0;
  v_date              date := coalesce(p_client_date, current_date);
  v_items_result      jsonb := '[]'::jsonb;
begin
  if not public.has_perm(p_company,'registrar_ventas') then
    raise exception 'No autorizado.';
  end if;
  if jsonb_typeof(p_cart) <> 'array' or jsonb_array_length(p_cart) = 0 then
    raise exception 'El carrito está vacío.';
  end if;

  -- Bloquea de una sola vez TODOS los productos involucrados, en orden fijo
  -- por id — evita deadlocks entre ventas concurrentes que tocan los mismos
  -- productos en distinto orden (mismo patrón que ya usa record_sale()).
  perform 1 from public.products
    where company_id = p_company
      and id in (
        select pp.product_id
        from jsonb_array_elements(p_cart) elem
        join public.product_presentations pp on pp.id = (elem->>'presentation_id')::uuid
        where pp.company_id = p_company
      )
    order by id
    for update;

  insert into public.sales (company_id, date, client, payment_method, subtotal, total, created_by)
  values (p_company, v_date, coalesce(p_client_name,'Cliente'), coalesce(p_payment_method,'Efectivo'), 0, 0, p_user_name)
  returning id into v_sale_id;

  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_presentation_id := (v_item->>'presentation_id')::uuid;
    v_mode  := coalesce(v_item->>'mode', 'qty');
    v_value := (v_item->>'value')::numeric;
    if v_value is null or v_value <= 0 then
      raise exception 'Cantidad inválida en el carrito.';
    end if;

    -- Todo lo que sigue se LEE del servidor — presentación, producto,
    -- factor, precio — nunca se confía en nada del carrito salvo el
    -- presentation_id y la cantidad/monto ingresados.
    select
      pp.id as presentation_id, pp.name as presentation_name, pp.factor, pp.price,
      pr.id as product_id, pr.name as product_name, pr.sku, pr.stock, pr.min_stock, pr.unit_type
    into v_pres
    from public.product_presentations pp
    join public.products pr on pr.id = pp.product_id
    where pp.id = v_presentation_id and pp.company_id = p_company and pp.active = true;
    if not found then
      raise exception 'La presentación seleccionada ya no existe o no pertenece a esta empresa.';
    end if;

    if v_mode = 'amount' then
      if v_pres.price <= 0 then
        raise exception 'No se puede vender "%" por monto: no tiene un precio configurado.', v_pres.presentation_name;
      end if;
      -- Caso 3: "Venta por S/2.00 calcula la fracción" — v_value es el
      -- monto en soles, se convierte a cantidad de la presentación con el
      -- precio REAL leído arriba, no con uno que haya mandado el cliente.
      v_qty_presentation := round(v_value / v_pres.price, 3);
    else
      v_qty_presentation := round(v_value, 3);
    end if;

    v_qty_base := round(v_qty_presentation * v_pres.factor, 3);

    -- unit_type = 'unidad' ⇒ no existen las "0.5 galletas". unit_type =
    -- 'peso' no tiene esta restricción (0.650 kg es perfectamente válido).
    if v_pres.unit_type = 'unidad' and v_qty_base <> trunc(v_qty_base) then
      raise exception '"%" se vende por unidad entera — la cantidad calculada (%) no es un número entero de unidades.', v_pres.product_name, v_qty_base;
    end if;

    if v_pres.stock < v_qty_base then
      raise exception 'Stock insuficiente para "%": quedan %, se intentó vender %.', v_pres.product_name, v_pres.stock, v_qty_base;
    end if;

    v_line_total := round(v_pres.price * v_qty_presentation, 2);
    v_subtotal := v_subtotal + v_line_total;

    v_new_stock := v_pres.stock - v_qty_base;
    update public.products
      set stock = v_new_stock, status = public._stock_status(v_new_stock, v_pres.min_stock), updated_at = now()
      where id = v_pres.product_id;

    insert into public.sale_items (
      sale_id, company_id, product_id, product_name_snapshot, sku_snapshot,
      presentation_id, presentation_name_snapshot, unit_type_snapshot, factor_snapshot,
      qty_presentation, qty_base, unit_price, line_total
    ) values (
      v_sale_id, p_company, v_pres.product_id, v_pres.product_name, v_pres.sku,
      v_pres.presentation_id, v_pres.presentation_name, v_pres.unit_type, v_pres.factor,
      v_qty_presentation, v_qty_base, v_pres.price, v_line_total
    );

    insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
      values (p_company, v_pres.product_id, v_date, 'Venta', v_qty_base, p_user_name,
              v_qty_presentation || ' × ' || v_pres.presentation_name);

    -- v_value/v_pres ya quedaron sueltos de la fila locked del pre-lock de
    -- arriba (mismo product_id no puede repetirse con stock desactualizado
    -- entre líneas: el update de esta iteración ya quedó visible para la
    -- siguiente iteración dentro de esta misma transacción).
    v_items_result := v_items_result || jsonb_build_object(
      'presentationName', v_pres.presentation_name, 'qtyPresentation', v_qty_presentation,
      'qtyBase', v_qty_base, 'unitPrice', v_pres.price, 'lineTotal', v_line_total
    );
  end loop;

  update public.sales set subtotal = v_subtotal, total = v_subtotal where id = v_sale_id;

  return jsonb_build_object('saleId', v_sale_id, 'total', v_subtotal, 'items', v_items_result);
end;
$$;
revoke all on function public.record_sale_v2(uuid,jsonb,text,text,text,date) from public;
grant execute on function public.record_sale_v2(uuid,jsonb,text,text,text,date) to authenticated;

-- ── cancel_sale() — mismo patrón que cancel_supplier_sale() (0013). Solo
--    cambia `status`; unit_price/line_total/total quedan INTACTOS incluso
--    en una venta cancelada — sigue siendo el registro fiel de lo que se
--    cobró, ahora marcado como anulado. ──
create or replace function public.cancel_sale(
  p_company     uuid,
  p_sale_id     uuid,
  p_user_name   text,
  p_client_date date default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_sale  public.sales;
  v_item  public.sale_items;
  v_stock numeric; v_min_stock numeric; v_new_stock numeric;
  v_date  date := coalesce(p_client_date, current_date);
begin
  if not public.has_perm(p_company,'registrar_ventas') then
    raise exception 'No autorizado.';
  end if;

  select * into v_sale from public.sales where id = p_sale_id and company_id = p_company for update;
  if not found then raise exception 'Venta no encontrada.'; end if;
  if v_sale.status = 'cancelada' then return; end if;

  for v_item in select * from public.sale_items where sale_id = p_sale_id loop
    if v_item.product_id is not null then
      select stock, min_stock into v_stock, v_min_stock
        from public.products where id = v_item.product_id and company_id = p_company for update;
      if found then
        v_new_stock := v_stock + v_item.qty_base;
        update public.products
          set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
          where id = v_item.product_id;
        insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
          values (p_company, v_item.product_id, v_date, 'Devolución por venta cancelada', v_item.qty_base, p_user_name, 'Venta ' || p_sale_id);
      end if;
    end if;
  end loop;

  update public.sales set status = 'cancelada', updated_at = now() where id = p_sale_id;
end;
$$;
revoke all on function public.cancel_sale(uuid,uuid,text,date) from public;
grant execute on function public.cancel_sale(uuid,uuid,text,date) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- record_purchase_by_presentation() — el lado de "ingresar a almacén" de
-- los Casos 1 y 3 ("Ingresa 1 caja con 10 packs", "Ingresa 1 Saco de
-- 35kg"). Reutiliza la tabla `transactions` que YA existe para compras (no
-- se duplica ese log) — lo único nuevo es que el factor se RESUELVE
-- SERVIDOR-SIDE desde product_presentations en vez de recibir un pack_qty
-- del cliente (mismo espíritu que el BUG 3 de send_warehouse_to_inventory).
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.record_purchase_by_presentation(
  p_company          uuid,
  p_presentation_id  uuid,
  p_qty_presentation numeric,   -- ej. 1 (una caja), 1 (un saco de 35kg)
  p_unit_cost        numeric,   -- costo de UNA unidad de esta presentación (costo de la caja completa, costo del saco completo)
  p_supplier_id      uuid default null,
  p_supplier_name    text default null,
  p_note             text default null,
  p_user_name        text default null,
  p_client_date      date default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_pres          record;
  v_qty_base      numeric;
  v_cost_per_base numeric;
  v_total         numeric;
  v_new_stock     numeric;
  v_tx_id         uuid;
  v_orders        integer; v_spent numeric;
  v_date          date := coalesce(p_client_date, current_date);
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;
  if p_qty_presentation is null or p_qty_presentation <= 0 then
    raise exception 'Cantidad inválida.';
  end if;

  select pp.id, pp.name, pp.factor, pr.id as product_id, pr.name as product_name, pr.sku, pr.stock, pr.min_stock
    into v_pres
    from public.product_presentations pp
    join public.products pr on pr.id = pp.product_id
    where pp.id = p_presentation_id and pp.company_id = p_company
    for update of pr;
  if not found then raise exception 'La presentación seleccionada ya no existe.'; end if;

  v_qty_base      := round(p_qty_presentation * v_pres.factor, 3);
  v_cost_per_base := round(p_unit_cost / v_pres.factor, 4);
  v_total         := round(p_qty_presentation * p_unit_cost, 2);
  v_new_stock     := v_pres.stock + v_qty_base;

  update public.products
    set stock = v_new_stock, cost = v_cost_per_base, status = public._stock_status(v_new_stock, v_pres.min_stock), updated_at = now()
    where id = v_pres.product_id;

  insert into public.transactions (
    company_id, type, date, product, sku, description, qty, unit_cost, total,
    supplier, note, created_by, pack_mode, pack_qty, pack_name, base_unit_name
  ) values (
    p_company, 'compra', v_date, v_pres.product_name, v_pres.sku,
    p_qty_presentation || ' × ' || v_pres.name, v_qty_base, v_cost_per_base, v_total,
    p_supplier_name, coalesce(p_note,''), p_user_name,
    true, v_pres.factor, v_pres.name, null
  ) returning id into v_tx_id;

  insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
    values (p_company, v_pres.product_id, v_date, 'Compra', v_qty_base, p_user_name, p_qty_presentation || ' × ' || v_pres.name);

  if p_supplier_id is not null then
    select total_orders, total_spent into v_orders, v_spent
      from public.suppliers where id = p_supplier_id and company_id = p_company for update;
    if found then
      update public.suppliers
        set total_orders = coalesce(v_orders,0)+1, total_spent = coalesce(v_spent,0)+v_total,
            last_order = v_date::text, updated_at = now()
        where id = p_supplier_id;
    end if;
  end if;

  return v_tx_id;
end;
$$;
revoke all on function public.record_purchase_by_presentation(uuid,uuid,numeric,numeric,uuid,text,text,text,date) from public;
grant execute on function public.record_purchase_by_presentation(uuid,uuid,numeric,numeric,uuid,text,text,text,date) to authenticated;

-- ── Realtime ────────────────────────────────────────────────────────────
alter publication supabase_realtime add table
  public.product_presentations,
  public.sales,
  public.sale_items;

-- 0020_backfill_default_presentations.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0020_backfill_default_presentations.sql
--
-- record_sale_v2() y el nuevo POS (MovementsModule.jsx) SOLO venden por
-- product_presentations — ya no existe un camino paralelo por
-- products.price directo. Sin este backfill, cualquier producto creado
-- ANTES de 0019 (o sea, todo tu catálogo actual) quedaría sin ninguna
-- presentación y por lo tanto invendible en el POS nuevo.
--
-- Idempotente: solo inserta si el producto todavía no tiene ninguna
-- presentación marcada is_default_sale — correr esto 2 veces no duplica
-- nada.
-- ═══════════════════════════════════════════════════════════════════════════
insert into public.product_presentations (company_id, product_id, name, factor, price, is_default_sale, active)
select
  p.company_id,
  p.id,
  case when p.unit_type = 'peso' then 'Kilogramo' else 'Unidad' end,
  1,
  p.price,
  true,
  true
from public.products p
where not exists (
  select 1 from public.product_presentations pp
  where pp.product_id = p.id and pp.is_default_sale = true
);

-- 00201_record_sale_by_presentation.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 00201_record_sale_by_presentation.sql
--
-- POS (Venta): el cajero ahora puede vender un producto por cualquiera de
-- sus presentaciones (Unidad, Pack, Caja...) — record_sale() recibe el
-- `presentationId` elegido dentro de cada ítem del carrito y, SIEMPRE del
-- lado del servidor, contra products.presentations (nunca contra lo que
-- mande el cliente):
--   1. Resuelve el multiplicador de esa presentación → unidades REALES a
--      descontar de products.stock = (cantidad vendida de esa presentación)
--      × multiplicador. Ej: vender 1 "Pack" (multiplicador 6) descuenta 6
--      unidades; vender 1 "Unidad" (multiplicador 1) descuenta 1.
--   2. Resuelve el precio de esa presentación → el total cobrado es
--      SIEMPRE presentación.price × cantidad vendida, nunca products.price
--      × unidades (una Caja/Pack normalmente NO cuesta lo mismo que N
--      veces el precio unitario — es precio propio, con su descuento por
--      volumen si lo hay).
--
-- products.qty / unit_price en la tabla `transactions` se siguen guardando
-- SIEMPRE en unidades base (igual que record_purchase, adjust_product_stock,
-- etc. — necesario para que el Dashboard pueda sumar "unidades vendidas" de
-- forma consistente entre filas, sin importar en qué presentación se vendió
-- cada una); pack_qty/pack_name quedan para poder mostrar "vendido como
-- Pack (×6)" en Historial (ver TransactionHistory.jsx, que ya lee
-- t.packName) sin tener que perder esa unidad base.
--
-- Compatibilidad con productos SIN presentaciones (creados antes de esta
-- función, o importados por Excel — products.presentations = '[]'): si el
-- carrito manda presentationId = 'legacy_pack' (ver getSellablePresentations
-- en src/utils/packaging.js, que sintetiza esa opción en el POS a partir
-- del viejo products.pack_qty), acá se resuelve igual de estricto: el
-- multiplicador se relee de products.pack_qty (NUNCA del carrito) y el
-- precio se deriva de products.price × ese pack_qty. Si presentationId no
-- viene, o no matchea nada (id viejo/inválido), cae exactamente al
-- comportamiento anterior: multiplicador 1, precio = products.price — venta
-- por unidad simple, como todo antes de esta migración.
--
-- Misma firma que la versión anterior (record_sale(uuid,jsonb,text,text,
-- text,date)) — no hace falta drop/grant, CREATE OR REPLACE conserva los
-- permisos ya otorgados en 0013_fix_dates_and_server_side_totals.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.record_sale(
  p_company        uuid,
  p_cart           jsonb,
  p_user_name      text,
  p_client_name    text default 'Cliente',
  p_payment_method text default 'Efectivo',
  p_client_date    date default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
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
      pack_mode, pack_qty, pack_name, base_unit_name, payment_method
    ) values (
      p_company, 'venta', v_date, v_item_name, v_item->>'sku', coalesce(v_description,''), v_units,
      v_unit_price, v_line_total, coalesce(p_client_name,'Cliente'), '', p_user_name,
      (v_multiplier <> 1), case when v_multiplier <> 1 then v_multiplier else 0 end,
      case when v_multiplier <> 1 then v_pack_name else '' end, coalesce(v_item->>'baseUnitName',''),
      coalesce(p_payment_method,'Efectivo')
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
$$;

-- 0021_unit_type_peso.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0021_unit_type_peso.sql
--
-- Soporte para productos que se venden/compran por PESO (ej. azúcar, arroz
-- a granel) en vez de por unidad discreta. unit_type es puramente
-- descriptivo — le dice al FRONTEND si debe aceptar decimales y mostrar
-- "Kg" en vez de "unidades" — no cambia ninguna función ni política RLS,
-- porque TODAS las columnas de cantidad (stock, qty, pack_qty, etc.) ya son
-- numeric(14,3) desde 0001_schema.sql: el backend siempre soportó
-- decimales, solo el frontend forzaba números enteros en varios lugares.
-- ═══════════════════════════════════════════════════════════════════════════
alter table public.products
  add column if not exists unit_type text not null default 'unidad';
alter table public.products
  drop constraint if exists products_unit_type_check;
alter table public.products
  add constraint products_unit_type_check check (unit_type in ('unidad', 'peso'));
comment on column public.products.unit_type is
  'unidad = cuenta discreta (1,2,3...); peso = vendido/comprado por Kg — admite decimales (ver InventoryModule.jsx / MovementsModule.jsx).';

alter table public.warehouse_products
  add column if not exists unit_type text not null default 'unidad';
alter table public.warehouse_products
  drop constraint if exists warehouse_products_unit_type_check;
alter table public.warehouse_products
  add constraint warehouse_products_unit_type_check check (unit_type in ('unidad', 'peso'));
comment on column public.warehouse_products.unit_type is
  'unidad = cajas/packs discretos; peso = Kg a granel — admite decimales.';

-- 0022_product_entry_expiry_dates.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0022_product_entry_expiry_dates.sql
--
-- RECONSTRUIDA: el archivo original se perdió del repo. Su contenido se
-- dedujo de 0023_product_expiry_lots.sql, que dice textualmente:
--   "Reemplaza el enfoque de una fecha de entrada / una fecha de caducidad
--    POR PRODUCTO (0022_product_entry_expiry_dates.sql) por una lista de
--    LOTES... Las columnas entry_date/expiry_date agregadas en 0022 se dejan
--    tal cual — el código de la app ya no las lee ni las escribe."
--
-- Es 100 % idempotente (add column if not exists): si 0022 ya está aplicada en
-- producción, esta migración no cambia nada.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.products
  add column if not exists entry_date  date,
  add column if not exists expiry_date date;

alter table public.warehouse_products
  add column if not exists entry_date  date,
  add column if not exists expiry_date date;

comment on column public.products.entry_date  is 'OBSOLETA desde 0023 (usar product_expiry_lots). Se conserva por si tenía datos.';
comment on column public.products.expiry_date is 'OBSOLETA desde 0023 (usar product_expiry_lots). Se conserva por si tenía datos.';
comment on column public.warehouse_products.entry_date  is 'OBSOLETA desde 0023 (usar product_expiry_lots). Se conserva por si tenía datos.';
comment on column public.warehouse_products.expiry_date is 'OBSOLETA desde 0023 (usar product_expiry_lots). Se conserva por si tenía datos.';

-- 0023_product_expiry_lots.sql
-- ─────────────────────────────────────────────────────────────────────────────
-- 0023_product_expiry_lots.sql
--
-- Reemplaza el enfoque de "una fecha de entrada / una fecha de caducidad
-- por producto" (0022_product_entry_expiry_dates.sql) por una lista de
-- LOTES por producto: el mismo producto puede recibir varios ingresos con
-- caducidades distintas (ej. un lote vence el 10/03 y otro, del mismo
-- producto, el 22/05) y ninguno es obligatorio — un producto puede no
-- tener ningún lote, uno, o varios.
--
-- Las columnas entry_date/expiry_date agregadas en 0022 se dejan tal cual
-- (no se borran ni se migran solas) — si tenían algún dato ya cargado no se
-- pierde, pero el código de la app ya no las lee ni las escribe: toda la
-- UI pasa a usar esta tabla. Se pueden eliminar en una migración futura si
-- se confirma que no se necesitan.
-- ─────────────────────────────────────────────────────────────────────────────

create table public.product_expiry_lots (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  -- 'inventario' → products.id (catálogo de Tienda) | 'almacen' → warehouse_products.id.
  -- No es una FK real porque el padre depende de `catalog` (dos tablas
  -- distintas) — Postgres no soporta FK condicional; la integridad se
  -- valida en la app (siempre a través de expiryLots.js).
  catalog      text not null check (catalog in ('inventario','almacen')),
  product_id   uuid not null,
  qty          numeric(14,3),        -- opcional: cantidad de ESE lote (no obligatorio)
  entry_date   date,                 -- opcional
  expiry_date  date not null,        -- razón de ser de la fila — si no tiene caducidad, no es un "lote de caducidad"
  note         text,
  created_at   timestamptz not null default now()
);
create index product_expiry_lots_company_idx  on public.product_expiry_lots(company_id);
create index product_expiry_lots_product_idx  on public.product_expiry_lots(company_id, catalog, product_id);
create index product_expiry_lots_expiry_idx   on public.product_expiry_lots(company_id, expiry_date);

alter table public.product_expiry_lots enable row level security;

-- Mismos permisos que ya existen para cada catálogo (products / warehouse_products)
-- — ver 0002_rls.sql — separados por `catalog` porque un lote de Inventario
-- y uno de Almacén se gobiernan por permisos distintos.
create policy product_expiry_lots_select on public.product_expiry_lots
  for select using (
    (catalog = 'inventario' and (
      public.has_perm(company_id,'ver_inventario') or public.has_perm(company_id,'crear_productos') or public.has_perm(company_id,'editar_productos')
    )) or
    (catalog = 'almacen' and (
      public.has_perm(company_id,'ver_almacen') or public.has_perm(company_id,'gestionar_almacen')
    ))
  );

create policy product_expiry_lots_insert on public.product_expiry_lots
  for insert with check (
    (catalog = 'inventario' and (
      public.has_perm(company_id,'crear_productos') or public.has_perm(company_id,'editar_productos')
    )) or
    (catalog = 'almacen' and public.has_perm(company_id,'gestionar_almacen'))
  );

create policy product_expiry_lots_update on public.product_expiry_lots
  for update using (
    (catalog = 'inventario' and public.has_perm(company_id,'editar_productos')) or
    (catalog = 'almacen' and public.has_perm(company_id,'gestionar_almacen'))
  );

create policy product_expiry_lots_delete on public.product_expiry_lots
  for delete using (
    (catalog = 'inventario' and (
      public.has_perm(company_id,'editar_productos') or public.has_perm(company_id,'eliminar_registros')
    )) or
    (catalog = 'almacen' and (
      public.has_perm(company_id,'gestionar_almacen') or public.has_perm(company_id,'eliminar_registros')
    ))
  );

alter publication supabase_realtime add table public.product_expiry_lots;

-- 0024_supplier_id_on_transactions_and_sales.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0024_supplier_id_on_transactions_and_sales.sql
--
-- BUG ENCONTRADO EN REVISIÓN: el historial de compras/ventas de un proveedor
-- en SuppliersModule.jsx (supplierOrders / supplierSalesHistory) filtra por
-- NOMBRE (`t.supplier === selSupplier.name`), porque transactions y
-- supplier_sales solo guardan el nombre del proveedor como texto — nunca
-- guardaron su id, aunque record_purchase/record_warehouse_purchase ya
-- reciben p_supplier_id (lo usaban solo para actualizar las estadísticas
-- agregadas de suppliers, nunca para guardarlo en la fila). Si se renombra
-- un proveedor, todo su historial anterior deja de aparecer en su ficha.
--
-- Arreglo: agregar supplier_id a ambas tablas, hacer backfill con lo que
-- todavía se puede resolver por nombre, y guardar el id de ahora en
-- adelante en las 3 rutas que crean estas filas (compra a Inventario,
-- compra a Almacén, venta a proveedor).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Columnas nuevas ──────────────────────────────────────────────────────
alter table public.transactions
  add column if not exists supplier_id uuid references public.suppliers(id) on delete set null;
alter table public.supplier_sales
  add column if not exists supplier_id uuid references public.suppliers(id) on delete set null;

create index if not exists transactions_supplier_id_idx on public.transactions(supplier_id) where supplier_id is not null;
create index if not exists supplier_sales_supplier_id_idx on public.supplier_sales(supplier_id) where supplier_id is not null;

-- ── Backfill de lo existente ─────────────────────────────────────────────
-- Solo puede recuperar filas cuyo texto `supplier` todavía coincide con el
-- nombre ACTUAL de algún proveedor de la misma empresa. Si un proveedor ya
-- fue renombrado antes de esta migración, esas filas viejas no se pueden
-- recuperar (no hay forma de saber a cuál correspondían) y quedan con
-- supplier_id null — igual que hoy, pero no empeora nada.
update public.transactions t
  set supplier_id = s.id
  from public.suppliers s
  where t.company_id = s.company_id
    and t.supplier_id is null
    and t.supplier is not null and t.supplier <> ''
    and t.supplier = s.name;

update public.supplier_sales ss
  set supplier_id = s.id
  from public.suppliers s
  where ss.company_id = s.company_id
    and ss.supplier_id is null
    and ss.supplier is not null and ss.supplier <> ''
    and ss.supplier = s.name;

-- ── record_purchase() — ahora SÍ guarda supplier_id en la fila ─────────────
create or replace function public.record_purchase(
  p_company        uuid,
  p_supplier_id    uuid,
  p_supplier_name  text,
  p_product_id     uuid,
  p_product_name   text,
  p_sku            text,
  p_description    text,
  p_qty            numeric,
  p_unit_cost      numeric,
  p_total          numeric,
  p_note           text,
  p_user_name      text,
  p_pack_mode      boolean default false,
  p_pack_qty       numeric default 0,
  p_pack_name      text default '',
  p_base_unit_name text default '',
  p_client_date    date default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_tx_id uuid;
  v_stock numeric; v_min_stock numeric; v_new_stock numeric;
  v_orders integer; v_spent numeric;
  v_total numeric := p_qty * p_unit_cost;
  v_date date := coalesce(p_client_date, current_date);
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;

  insert into public.transactions (
    company_id, type, date, product, sku, description, qty, unit_cost, total,
    supplier, supplier_id, note, created_by, pack_mode, pack_qty, pack_name, base_unit_name
  ) values (
    p_company, 'compra', v_date, p_product_name, p_sku, coalesce(p_description,''), p_qty, p_unit_cost, v_total,
    p_supplier_name, p_supplier_id, coalesce(p_note,''), p_user_name,
    p_pack_mode, case when p_pack_mode then p_pack_qty else 0 end,
    case when p_pack_mode then p_pack_name else '' end, case when p_pack_mode then p_base_unit_name else '' end
  ) returning id into v_tx_id;

  select stock, min_stock into v_stock, v_min_stock
    from public.products where id = p_product_id and company_id = p_company for update;
  if found then
    v_new_stock := v_stock + p_qty;
    update public.products
      set stock = v_new_stock, cost = p_unit_cost, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
      where id = p_product_id;
    insert into public.product_history (company_id, product_id, date, action, qty, user_name)
      values (p_company, p_product_id, v_date, 'Compra', p_qty, p_user_name);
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

  return v_tx_id;
end;
$$;
-- Mismo nombre y misma firma que 0013 — CREATE OR REPLACE alcanza, no hace
-- falta drop/regrant.

-- ── record_warehouse_purchase() — ídem, ahora guarda supplier_id ──────────
create or replace function public.record_warehouse_purchase(
  p_company               uuid,
  p_supplier_id           uuid,
  p_supplier_name         text,
  p_warehouse_product_id  uuid,
  p_warehouse_product_name text,
  p_sku                   text,
  p_description            text,
  p_location_id            uuid,
  p_location_name          text,
  p_pack_count             numeric,
  p_pack_name              text,
  p_pack_qty               numeric,
  p_unit_cost              numeric,
  p_note                   text,
  p_user_name              text,
  p_client_date            date default null,
  p_client_time            text default null
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_total numeric := p_pack_count * p_unit_cost;
  v_orders integer; v_spent numeric;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;

  insert into public.transactions (
    company_id, type, target, date, time, product, sku, description, qty,
    pack_name, pack_qty, unit_cost, total, supplier, supplier_id, location_id, location_name, note, created_by
  ) values (
    p_company, 'compra', 'almacen', v_date, v_time, p_warehouse_product_name, p_sku, coalesce(p_description,''), p_pack_count,
    p_pack_name, p_pack_qty, p_unit_cost, v_total, p_supplier_name, p_supplier_id, p_location_id, p_location_name, coalesce(p_note,''), p_user_name
  );

  perform public.add_warehouse_movement(
    p_company            => p_company,
    p_type                => 'entrada',
    p_product_id          => p_warehouse_product_id,
    p_product_name        => p_warehouse_product_name,
    p_sku                 => p_sku,
    p_qty                 => p_pack_count,
    p_to_location_id      => p_location_id,
    p_to_location_name    => p_location_name,
    p_reason              => 'Compra a proveedor: ' || p_supplier_name,
    p_user_name           => p_user_name,
    p_pack_name           => p_pack_name,
    p_pack_qty            => p_pack_qty,
    p_client_date         => v_date,
    p_client_time         => v_time
  );

  if p_supplier_id is not null then
    select total_orders, total_spent into v_orders, v_spent
      from public.suppliers where id = p_supplier_id and company_id = p_company for update;
    if found then
      update public.suppliers
        set total_orders = coalesce(v_orders,0)+1, total_spent = coalesce(v_spent,0) + v_total,
            last_order = v_date::text, updated_at = now()
        where id = p_supplier_id;
    end if;
  end if;

  return v_total;
end;
$$;
-- Mismo nombre y misma firma que 0013 — CREATE OR REPLACE alcanza.

-- ── sell_warehouse_to_supplier() — + p_supplier_id (parámetro nuevo) ──────
-- Cambia el número de argumentos (se agrega p_supplier_id al final con
-- default), así que Postgres lo trata como una firma distinta: hay que
-- tumbar la versión vieja de 17 parámetros para que no queden las dos.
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
  p_supplier_id            uuid default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_total numeric := p_pack_count * p_unit_price_per_pack;
  v_sale_id uuid;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
begin
  if not public.has_perm(p_company,'gestionar_proveedores') then
    raise exception 'No autorizado.';
  end if;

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

  return v_sale_id;
end;
$$;
drop function if exists public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text,date,text);
revoke all on function public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text,date,text,uuid) from public;
grant execute on function public.sell_warehouse_to_supplier(uuid,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,text,text,date,text,uuid) to authenticated;

-- 0025_add_brand_and_warehouse_category.sql
-- ─────────────────────────────────────────────────────────────────────────────
-- 0025_add_brand_and_warehouse_category.sql
--
-- Clasificación de productos por Categoría y Marca, NUNCA obligatoria (igual
-- que "category" en products desde 0001_schema.sql, que hasta ahora existía
-- en la base y en la importación por Excel pero no se podía ver ni editar a
-- mano — ver InventoryModule.jsx / ProductosTab.jsx):
--
--  · products (Inventario) ya tenía `category` — acá solo se le agrega `brand`.
--  · warehouse_products (Almacén) no tenía ninguna de las dos — se agregan
--    ambas, para que Inventario y Almacén queden simétricos.
--
-- Ambas columnas quedan `text` nullable, sin default obligatorio: un
-- producto sin categoría/marca sigue siendo perfectamente válido.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.products
  add column if not exists brand text;

alter table public.warehouse_products
  add column if not exists category text,
  add column if not exists brand    text;

-- 0026_close_open_join_company.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0026_close_open_join_company.sql
--
-- RECONSTRUIDA (el archivo original no está en el repo; AuthContext.jsx y
-- tests/sql/run.sh la referencian por este nombre). Idempotente.
--
-- HALLAZGO H-1 — Auto-unión a cualquier empresa. REPRODUCIDO en un Postgres
-- real contra 0001–0025:
--   · join_company(<uuid de la empresa>, ...) es SECURITY DEFINER y está
--     concedida a `authenticated`. Solo exige que la empresa exista y tenga
--     suscripción vigente: NO hay invitación, código ni aprobación del Dueño.
--     Cualquier usuario recién registrado pasa a ver el inventario ajeno.
--   · La policy users_insert permite el mismo alta con un INSERT directo
--     (rama role='empleado').
--   · company_id == uid del Dueño y todo el personal lo conoce; un empleado
--     despedido (active=false) se registra con otro correo y se re-une con
--     los permisos por defecto (ver_inventario + registrar_ventas).
--
-- HALLAZGO H-X (misma raíz, más grave) — Trial infinito. Las policies
-- companies_insert, users_insert (rama 'owner') y subscriptions_insert dejan
-- que cualquier usuario autenticado cree SU PROPIA empresa a mano y se inserte
-- una suscripción 'trial' con trial_ends_at = now() + 100 años (la policy solo
-- exige status='trial' y plan='trial', no acota la fecha). Se saltea el cobro.
--
-- Arreglo: el alta de tenants y perfiles deja de ser posible desde el cliente.
--   · create_company() (SECURITY DEFINER) sigue siendo la ÚNICA forma de crear
--     empresa + dueño + trial de 14 días.
--   · Los empleados los crea SOLO api/create-employee.js (service_role, que
--     verifica que quien llama es el Dueño activo y que hay suscripción).
--   · join_company() no la usa ninguna pantalla (createUserProfile solo se
--     re-exporta, nadie la llama) → se elimina.
-- ═══════════════════════════════════════════════════════════════════════════

drop function if exists public.join_company(uuid, text, text);

drop policy if exists users_insert         on public.users;
drop policy if exists companies_insert     on public.companies;
drop policy if exists subscriptions_insert on public.subscriptions;

-- Defensa en profundidad: aunque alguien recree una policy por error, el rol
-- del cliente no tiene privilegio de INSERT sobre estas tres tablas.
-- (service_role y las funciones SECURITY DEFINER no se ven afectados.)
revoke insert on public.users         from anon, authenticated;
revoke insert on public.companies     from anon, authenticated;
revoke insert on public.subscriptions from anon, authenticated;

comment on table public.users is
  'Perfil de app de cada usuario. Se crea SOLO por create_company() (dueño) o por api/create-employee.js (empleado, service_role). Sin INSERT desde el cliente (0026).';

-- 0027_enforce_subscription_on_writes.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0027_enforce_subscription_on_writes.sql
--
-- RECONSTRUIDA (referenciada en tests/sql/run.sh). Idempotente.
--
-- HALLAZGO: la suscripción solo se validaba en el alta de empleados (0018) y
-- en la UI (PaywallScreen). Con la suscripción VENCIDA, cualquier usuario
-- seguía escribiendo datos llamando directo a las RPC (record_sale,
-- record_purchase, adjust_product_stock...) o a las tablas por PostgREST.
-- REPRODUCIDO: record_sale e INSERT en products funcionan con la empresa
-- expirada.
--
-- Arreglo: un trigger BEFORE INSERT/UPDATE/DELETE en cada tabla de negocio.
-- Se usa un trigger (y no tocar cada RPC) porque los triggers también se
-- disparan DENTRO de las funciones SECURITY DEFINER, así que cubre de una vez
-- las RPC actuales y las futuras, y los INSERT/UPDATE/DELETE directos.
--
-- · Las LECTURAS siguen permitidas (el cliente puede ver/exportar sus datos).
-- · public.users NO se bloquea: el Dueño debe poder desactivar empleados aun
--   con la suscripción vencida.
-- · service_role / SQL editor / migraciones (auth.uid() IS NULL) no se
--   bloquean: son procesos del propio sistema (webhooks de pago, soporte).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.enforce_subscription_active_on_write()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_company uuid;
begin
  if auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  v_company := case when tg_op = 'DELETE' then old.company_id else new.company_id end;

  if not public.is_subscription_active(v_company) then
    raise exception 'La suscripción de esta empresa no está activa. Renueva tu plan para registrar o modificar datos.'
      using errcode = '42501';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.enforce_subscription_active_on_write() from public, anon;

do $$
declare
  t text;
begin
  foreach t in array array[
    'products', 'product_history', 'product_presentations', 'product_expiry_lots',
    'suppliers', 'transactions', 'supplier_sales',
    'sales', 'sale_items',
    'warehouse_locations', 'warehouse_stock', 'warehouse_movements', 'warehouse_products',
    'invoice_counters'
  ]
  loop
    execute format('drop trigger if exists trg_00_require_active_subscription on public.%I', t);
    execute format(
      'create trigger trg_00_require_active_subscription
         before insert or update or delete on public.%I
         for each row execute function public.enforce_subscription_active_on_write()', t);
  end loop;
end $$;

-- 0028_lock_product_columns_and_invoice_counters.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0028_lock_product_columns_and_invoice_counters.sql
--
-- RECONSTRUIDA (referenciada en tests/sql/run.sh). Idempotente.
--
-- HALLAZGOS (reproducidos con un "cajero": solo ver_inventario + registrar_ventas):
--
--  P1. products_update dejaba hacer UPDATE directo a quien tuviera
--      registrar_ventas o registrar_compras → el cajero cambiaba precio, costo
--      y nombre de cualquier producto (price=0, name='GRATIS'). Esos permisos
--      NO necesitan UPDATE directo: ventas y compras pasan por RPC SECURITY
--      DEFINER (record_sale, record_purchase...), que bypasean RLS.
--  P2. Mismo UPDATE directo permitía poner stock=99999 sin dejar rastro en
--      product_history (el cliente ya ajusta stock vía adjust_product_stock).
--  P3/P4. invoice_counters: policy de UPDATE con WITH CHECK (true) → el cajero
--      ponía el correlativo en 999999 (o lo bajaba y repetía números de
--      comprobante). El incremento real ya lo hace next_invoice_number()
--      (SECURITY DEFINER), así que el cliente no necesita escribir la tabla.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── products: UPDATE directo solo con 'editar_productos' ────────────────────
drop policy if exists products_update on public.products;
create policy products_update on public.products
  for update
  using      ( public.has_perm(company_id, 'editar_productos') )
  with check ( public.has_perm(company_id, 'editar_productos') );

-- Trigger: el stock NO cambia por UPDATE directo del cliente (solo por RPC
-- auditadas) y el estado siempre se recalcula en el servidor.
-- current_user es 'authenticated' en un UPDATE directo vía PostgREST y el dueño
-- de la función (postgres) dentro de una RPC SECURITY DEFINER.
create or replace function public.products_guard_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.company_id <> old.company_id then
    raise exception 'No se puede mover un producto a otra empresa.' using errcode = '42501';
  end if;

  if current_user in ('authenticated', 'anon') and new.stock is distinct from old.stock then
    raise exception 'El stock solo cambia con ventas, compras o ajustes registrados (adjust_product_stock).'
      using errcode = '42501';
  end if;

  new.status := public._stock_status(new.stock, new.min_stock);
  return new;
end;
$$;
revoke all on function public.products_guard_update() from public, anon;

drop trigger if exists trg_10_products_guard_update on public.products;
create trigger trg_10_products_guard_update
  before update on public.products
  for each row execute function public.products_guard_update();

-- ── invoice_counters: el cliente solo lee; escribe next_invoice_number() ────
drop policy if exists invoice_counters_insert on public.invoice_counters;
drop policy if exists invoice_counters_update on public.invoice_counters;
revoke insert, update, delete on public.invoice_counters from anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoice_counters_value_nonneg') then
    alter table public.invoice_counters
      add constraint invoice_counters_value_nonneg check (value >= 0) not valid;
  end if;
end $$;

-- 0029_server_side_actor_and_cancel_authorization.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0029_server_side_actor_and_cancel_authorization.sql
--
-- RECONSTRUIDA (referenciada en tests/sql/run.sh). Idempotente.
--
-- HALLAZGOS (reproducidos):
--  S1. El "quién hizo esto" (transactions.created_by, product_history.user_name,
--      warehouse_movements.user_name, sales.created_by) viene del parámetro
--      p_user_name que manda el NAVEGADOR. Un cajero registra una venta
--      diciendo ser "Dueño A" y queda así en el historial de auditoría.
--  T2. supplier_sales_update (gestionar_proveedores) permitía UPDATE directo de
--      CUALQUIER columna: total=0.01, qty=99 y status='Cancelado' SIN devolver
--      el stock al almacén (la devolución solo la hace cancel_supplier_sale).
--  C1. cancel_sale() (devuelve stock y marca la venta cancelada) la podía
--      ejecutar cualquiera con registrar_ventas.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Actor sellado por el servidor ────────────────────────────────────────
-- Un trigger BEFORE INSERT sobrescribe la columna del actor con el nombre real
-- del perfil de quien está autenticado (auth.uid()), ignorando lo que mande el
-- cliente. Cubre RPC actuales/futuras e inserts directos. service_role (sin
-- uid) conserva el valor recibido.
create or replace function public.stamp_actor_name()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_name text;
begin
  if auth.uid() is null then
    return new;
  end if;

  select u.name into v_name
    from public.users u
   where u.id = auth.uid() and u.company_id = new.company_id;

  if v_name is not null then
    new := jsonb_populate_record(new, jsonb_build_object(tg_argv[0], v_name));
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_actor_name() from public, anon;

drop trigger if exists trg_20_stamp_actor on public.transactions;
create trigger trg_20_stamp_actor before insert on public.transactions
  for each row execute function public.stamp_actor_name('created_by');

drop trigger if exists trg_20_stamp_actor on public.product_history;
create trigger trg_20_stamp_actor before insert on public.product_history
  for each row execute function public.stamp_actor_name('user_name');

drop trigger if exists trg_20_stamp_actor on public.warehouse_movements;
create trigger trg_20_stamp_actor before insert on public.warehouse_movements
  for each row execute function public.stamp_actor_name('user_name');

drop trigger if exists trg_20_stamp_actor on public.sales;
create trigger trg_20_stamp_actor before insert on public.sales
  for each row execute function public.stamp_actor_name('created_by');

-- ── 2. supplier_sales: sin edición libre desde el cliente ───────────────────
-- Un UPDATE directo solo puede cambiar `note` y mover el estado entre estados
-- NO cancelados (p. ej. Pendiente → Entregado, que usa la UI). Cancelar (o
-- "des-cancelar") exige cancel_supplier_sale(), que mueve el stock.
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
      new.warehouse_product_id, new.location_id, new.location_name, new.date)
     is distinct from
     (old.id, old.company_id, old.supplier, old.supplier_id, old.product, old.description,
      old.sku, old.qty, old.pack_name, old.pack_qty, old.unit_price, old.total,
      old.warehouse_product_id, old.location_id, old.location_name, old.date) then
    raise exception 'Una venta a proveedor registrada no se edita: cancélala y registra una nueva.'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status
     and (new.status = 'Cancelado' or old.status = 'Cancelado') then
    raise exception 'Para cancelar una venta a proveedor usa "Cancelar": devuelve el stock al almacén.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;
revoke all on function public.supplier_sales_guard_update() from public, anon;

drop trigger if exists trg_10_supplier_sales_guard_update on public.supplier_sales;
create trigger trg_10_supplier_sales_guard_update
  before update on public.supplier_sales
  for each row execute function public.supplier_sales_guard_update();

-- ── 3. cancel_sale(): solo con 'eliminar_registros' (o Dueño) ───────────────
-- (cancel_supplier_sale conserva gestionar_proveedores: es el permiso de quien
--  crea esas ventas y la UI no pide otro; su bypass real era el UPDATE directo,
--  cerrado arriba.)
create or replace function public.cancel_sale(
  p_company     uuid,
  p_sale_id     uuid,
  p_user_name   text,
  p_client_date date default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_sale  public.sales;
  v_item  public.sale_items;
  v_stock numeric; v_min_stock numeric; v_new_stock numeric;
  v_date  date := coalesce(p_client_date, current_date);
begin
  if not public.has_perm(p_company, 'eliminar_registros') then
    raise exception 'No autorizado: cancelar una venta requiere el permiso eliminar_registros.';
  end if;

  select * into v_sale from public.sales where id = p_sale_id and company_id = p_company for update;
  if not found then raise exception 'Venta no encontrada.'; end if;
  if v_sale.status = 'cancelada' then return; end if;

  for v_item in select * from public.sale_items where sale_id = p_sale_id loop
    if v_item.product_id is not null then
      select stock, min_stock into v_stock, v_min_stock
        from public.products where id = v_item.product_id and company_id = p_company for update;
      if found then
        v_new_stock := v_stock + v_item.qty_base;
        update public.products
          set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
          where id = v_item.product_id;
        insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
          values (p_company, v_item.product_id, v_date, 'Devolución por venta cancelada', v_item.qty_base, p_user_name, 'Venta ' || p_sale_id);
      end if;
    end if;
  end loop;

  update public.sales set status = 'cancelada', updated_at = now() where id = p_sale_id;
end;
$$;
revoke all on function public.cancel_sale(uuid,uuid,text,date) from public, anon;
grant execute on function public.cancel_sale(uuid,uuid,text,date) to authenticated;

-- 0030_subscription_payments_and_audited_grants.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0030_subscription_payments_and_audited_grants.sql
--
-- HALLAZGO #6 (auditoría) — Culqi y renovaciones:
--   a) Si el cobro salía bien pero fallaba el upsert, el cliente pagaba sin
--      acceso y no quedaba ningún registro del cobro.
--   b) Cada pago fijaba paid_until = ahora + 30 días: pagar con 10 días
--      pendientes regalaba 10 días a la pasarela (se perdían).
--   c) culqi-charge no comprobaba que la empresa fuera de Perú, y el dueño
--      puede editar companies.country / payment_gateway / currency_code
--      (companies_update = is_owner) justo antes de pagar → pagar S/ 62.99
--      en vez de US$ 39.99.
-- HALLAZGO #7 — grant-access:
--   • sobrescribía paid_until con ahora + N (podía ACORTAR un plan pagado) y
--     pisaba plan con 'cortesia';
--   • no dejaba registro de quién concedió qué ni por qué.
--
-- CORRECCIÓN
--   1. subscription_payments: libro de pagos. Se inserta 'pending' ANTES de
--      cobrar (unique por token de la pasarela → un token no se procesa dos
--      veces) y se cierra al activar. Si algo falla queda rastro para conciliar.
--   2. apply_subscription_payment(): aplica el pago de forma ATÓMICA e
--      IDEMPOTENTE por (pasarela, charge_id). Suma 30 días sobre lo que reste
--      (no reinicia). Bajo un lock por empresa: webhooks duplicados o pagos
--      simultáneos no pueden regalar ni perder días.
--   3. grant_subscription_days(): suma días (nunca acorta), conserva el plan de
--      pago vigente, exige actor + motivo y limita a 365 días.
--   4. subscription_audit: bitácora append-only (UPDATE/DELETE prohibidos).
--   5. platform_admins: quién puede llamar a api/grant-access (reemplaza al
--      ADMIN_SECRET compartido por identidad individual).
--   6. Trigger: tras el primer pago, el cliente ya no puede cambiar
--      country / payment_gateway / currency_* de su empresa.
--
-- Solo service_role (los endpoints /api) puede ejecutar las funciones y
-- escribir estas tablas. Es idempotente (create if not exists / or replace).
-- ═══════════════════════════════════════════════════════════════════════════

-- 1) Libro de pagos -----------------------------------------------------------
-- Sin FK a companies a propósito: el historial de cobros debe sobrevivir al
-- borrado de una empresa/usuario (contabilidad y reclamos).
create table if not exists public.subscription_payments (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid        not null,
  gateway text not null check (gateway='culqi'),
  token_id         text,
  charge_id        text,
  amount_cents     integer,
  currency_code    text,
  status           text        not null default 'pending'
                   check (status in ('pending', 'charged', 'applied', 'failed',
                                     'unknown', 'refunded', 'refund_failed')),
  error            text,
  paid_until_after timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create unique index if not exists subscription_payments_gateway_token_uq
  on public.subscription_payments (gateway, token_id) where token_id is not null;
create unique index if not exists subscription_payments_gateway_charge_uq
  on public.subscription_payments (gateway, charge_id) where charge_id is not null;
create index if not exists subscription_payments_company_idx
  on public.subscription_payments (company_id, created_at desc);
-- Para conciliar: cobros que no terminaron bien.
create index if not exists subscription_payments_attention_idx
  on public.subscription_payments (created_at)
  where status in ('pending', 'charged', 'unknown', 'refund_failed');

alter table public.subscription_payments enable row level security;
revoke all on public.subscription_payments from anon, authenticated;
grant select on public.subscription_payments to authenticated;
drop policy if exists subscription_payments_select on public.subscription_payments;
create policy subscription_payments_select on public.subscription_payments
  for select to authenticated
  using (public.is_owner(company_id));          -- el Dueño ve su propio historial

-- 2) Bitácora append-only -------------------------------------------------------
create table if not exists public.subscription_audit (
  id            bigint generated always as identity primary key,
  company_id    uuid        not null,
  action        text        not null,
  actor_user_id uuid,
  details       jsonb       not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists subscription_audit_company_idx
  on public.subscription_audit (company_id, created_at desc);

alter table public.subscription_audit enable row level security;
revoke all on public.subscription_audit from anon, authenticated;

create or replace function public.subscription_audit_immutable()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'subscription_audit es de solo inserción.';
end;
$$;
drop trigger if exists trg_subscription_audit_immutable on public.subscription_audit;
create trigger trg_subscription_audit_immutable
  before update or delete on public.subscription_audit
  for each row execute function public.subscription_audit_immutable();

-- 3) Administradores de plataforma (quién puede conceder acceso) -----------------
create table if not exists public.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from anon, authenticated;
-- Permisos explícitos del rol que usan los endpoints /api (no depender de privilegios por defecto).
-- subscription_audit no necesita ninguno: solo la escriben las funciones SECURITY DEFINER.
grant select, insert, update on public.subscription_payments to service_role;
grant select                  on public.platform_admins       to service_role;

comment on table public.platform_admins is
  'Usuarios autorizados a usar api/grant-access. Alta manual: insert into platform_admins(user_id, note) select id, ''tu nombre'' from auth.users where email = ''...'';';

-- 4) Aplicar un pago: atómico, idempotente, suma días ----------------------------
create or replace function public.apply_subscription_payment(
  p_company      uuid,
  p_gateway      text,
  p_charge_id    text,
  p_amount_cents integer,
  p_currency     text,
  p_days         integer,
  p_payment_id   uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_pay  public.subscription_payments;
  v_sub  public.subscriptions;
  v_base timestamptz := now();
  v_new  timestamptz;
begin
  if p_days is null or p_days < 1 or p_days > 366 then
    raise exception 'Días de suscripción inválidos.' using errcode = '22023';
  end if;
  if p_charge_id is null or btrim(p_charge_id) = '' then
    raise exception 'charge_id es obligatorio.' using errcode = '22023';
  end if;
  if p_gateway is distinct from 'culqi' then
    raise exception 'Pasarela desconocida.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.companies where id = p_company) then
    raise exception 'La empresa no existe.' using errcode = 'P0002';
  end if;

  -- Serializa TODO lo de facturación de esta empresa (cubre también el caso de
  -- empresa sin fila en subscriptions, donde un FOR UPDATE no tendría qué bloquear).
  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_company::text, 0));

  -- Fila del libro de pagos
  if p_payment_id is not null then
    select * into v_pay from public.subscription_payments where id = p_payment_id for update;
    if not found or v_pay.company_id <> p_company or v_pay.gateway <> p_gateway then
      raise exception 'El pago no existe o no coincide con la empresa.' using errcode = 'P0002';
    end if;
  else
    insert into public.subscription_payments (company_id, gateway, charge_id, amount_cents, currency_code, status)
    values (p_company, p_gateway, p_charge_id, p_amount_cents, p_currency, 'charged')
    on conflict (gateway, charge_id) where charge_id is not null do nothing;
    select * into v_pay from public.subscription_payments
      where gateway = p_gateway and charge_id = p_charge_id for update;
    if v_pay.company_id <> p_company then
      raise exception 'Ese cobro ya pertenece a otra empresa.' using errcode = '42501';
    end if;
  end if;

  -- Idempotencia: el mismo cobro nunca extiende dos veces.
  if v_pay.status = 'applied' then
    return jsonb_build_object('paid_until', v_pay.paid_until_after, 'already_applied', true);
  end if;
  if v_pay.status = 'refunded' then
    raise exception 'Ese cobro fue reembolsado y no puede activar la suscripción.' using errcode = '42501';
  end if;

  -- Suma sobre lo que reste (si sigue vigente); si venció, desde ahora.
  select * into v_sub from public.subscriptions where company_id = p_company for update;
  if found and v_sub.status = 'active' and v_sub.paid_until is not null and v_sub.paid_until > v_base then
    v_base := v_sub.paid_until;
  end if;
  v_new := v_base + make_interval(days => p_days);

  insert into public.subscriptions
    (company_id, status, plan, paid_until, last_payment_at, last_charge_id, payment_gateway, currency_code, updated_at)
  values
    (p_company, 'active', 'monthly', v_new, now(), p_charge_id, p_gateway, p_currency, now())
  on conflict (company_id) do update set
    status          = 'active',
    plan            = 'monthly',
    paid_until      = excluded.paid_until,
    last_payment_at = excluded.last_payment_at,
    last_charge_id  = excluded.last_charge_id,
    payment_gateway = excluded.payment_gateway,
    currency_code   = excluded.currency_code,
    updated_at      = now();

  update public.subscription_payments set
    status           = 'applied',
    charge_id        = p_charge_id,
    amount_cents     = coalesce(amount_cents, p_amount_cents),
    currency_code    = coalesce(currency_code, p_currency),
    paid_until_after = v_new,
    error            = null,
    updated_at       = now()
  where id = v_pay.id;

  insert into public.subscription_audit (company_id, action, actor_user_id, details)
  values (p_company, 'payment_applied', null, jsonb_build_object(
    'payment_id', v_pay.id, 'gateway', p_gateway, 'charge_id', p_charge_id,
    'days', p_days, 'paid_until_before', v_sub.paid_until, 'paid_until_after', v_new));

  return jsonb_build_object('paid_until', v_new, 'already_applied', false);
end;
$$;

-- 5) Conceder días: suma, nunca acorta, con actor y motivo --------------------------
create or replace function public.grant_subscription_days(
  p_company uuid,
  p_days    integer,
  p_actor   uuid,
  p_reason  text
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_sub  public.subscriptions;
  v_base timestamptz := now();
  v_new  timestamptz;
  v_plan text;
begin
  if p_days is null or p_days < 1 or p_days > 365 then
    raise exception 'dias debe estar entre 1 y 365.' using errcode = '22023';
  end if;
  if p_actor is null then
    raise exception 'Se requiere el usuario que concede el acceso.' using errcode = '22023';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'Se requiere un motivo (mínimo 3 caracteres).' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_company::text, 0));

  select * into v_sub from public.subscriptions where company_id = p_company for update;
  if not found then
    raise exception 'No existe una suscripción para la empresa.' using errcode = 'P0002';
  end if;

  if v_sub.status = 'active' and v_sub.paid_until is not null and v_sub.paid_until > v_base then
    v_base := v_sub.paid_until;
  elsif v_sub.status = 'trial' and v_sub.trial_ends_at is not null and v_sub.trial_ends_at > v_base then
    v_base := v_sub.trial_ends_at;
  end if;
  v_new := v_base + make_interval(days => p_days);

  -- Un cliente que paga conserva su plan; solo los demás pasan a 'cortesia'.
  v_plan := case
              when v_sub.status = 'active' and v_sub.paid_until > now() and v_sub.plan <> 'cortesia'
                then v_sub.plan
              else 'cortesia'
            end;

  update public.subscriptions set
    status              = 'active',
    plan                = v_plan,
    paid_until          = v_new,
    granted_manually_at = now(),
    updated_at          = now()
  where company_id = p_company;

  insert into public.subscription_audit (company_id, action, actor_user_id, details)
  values (p_company, 'access_granted', p_actor, jsonb_build_object(
    'days', p_days, 'reason', btrim(p_reason),
    'before', jsonb_build_object('status', v_sub.status, 'plan', v_sub.plan,
                                 'paid_until', v_sub.paid_until, 'trial_ends_at', v_sub.trial_ends_at),
    'after',  jsonb_build_object('status', 'active', 'plan', v_plan, 'paid_until', v_new)));

  return jsonb_build_object('paid_until', v_new, 'plan', v_plan);
end;
$$;

-- Solo los endpoints /api (service_role) pueden ejecutarlas.
revoke all on function public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid) from public, anon, authenticated;
revoke all on function public.grant_subscription_days(uuid, integer, uuid, text)                          from public, anon, authenticated;
grant execute on function public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid) to service_role;
grant execute on function public.grant_subscription_days(uuid, integer, uuid, text)                          to service_role;

-- 6) País / pasarela / moneda: inmutables tras el primer pago -------------------------
-- (errcode por defecto P0001: la UI muestra este mensaje tal cual.)
create or replace function public.lock_company_billing_fields()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;                               -- service_role / SQL editor
  end if;

  if (new.country, new.payment_gateway, new.currency_code, new.currency_symbol)
     is distinct from
     (old.country, old.payment_gateway, old.currency_code, old.currency_symbol) then
    if exists (select 1 from public.subscription_payments
               where company_id = old.id
                 and status in ('applied', 'charged', 'unknown', 'refund_failed'))
       or exists (select 1 from public.subscriptions
                  where company_id = old.id and last_payment_at is not null) then
      raise exception 'El país y la moneda no se pueden cambiar después del primer pago. Contacta a soporte.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_companies_lock_billing_fields on public.companies;
create trigger trg_companies_lock_billing_fields
  before update on public.companies
  for each row execute function public.lock_company_billing_fields();

-- ── Operación (ejecutar a mano) ────────────────────────────────────────────────────
-- 1) Dar de alta a quien podrá conceder acceso:
--      insert into public.platform_admins (user_id, note)
--      select id, 'Soporte — Tu Nombre' from auth.users where email = 'tu@correo.com';
-- 2) Conciliación: cobros que requieren atención (pendientes/sin activar/sin reembolsar):
--      select id, company_id, gateway, charge_id, status, error, created_at
--      from public.subscription_payments
--      where status in ('pending','charged','unknown','refund_failed')
--        and created_at < now() - interval '10 minutes'
--      order by created_at;
--    Un cobro 'charged' se activa re-ejecutando apply_subscription_payment con su charge_id.
-- 3) Quién concedió qué:
--      select created_at, company_id, actor_user_id, details from public.subscription_audit
--      where action = 'access_granted' order by created_at desc;

-- 0031_shared_rate_limits.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0031_shared_rate_limits.sql
--
-- HALLAZGO MEDIO (auditoría): api/_rateLimit.js guardaba los contadores en un
-- Map en memoria. En Vercel cada instancia serverless tiene SU PROPIO Map:
--   • el límite real se multiplica por el número de instancias activas y se
--     reinicia en cada arranque en frío (un atacante lo evade repitiendo);
--   • las claves nunca se purgaban: una IP distinta por petición hacía crecer
--     la memoria sin límite.
--
-- CORRECCIÓN: contador COMPARTIDO en Postgres, atómico, de ventana fija.
--   rate_limit_hit(clave, máximo, ventana_en_segundos) → jsonb
--     { limited: bool, remaining: int, retry_after: int }
-- Una sola sentencia INSERT … ON CONFLICT DO UPDATE incrementa bajo el lock de
-- la fila: N peticiones simultáneas desde N instancias cuentan exactamente N.
-- Se limpia sola (borrado oportunista de filas con más de 1 día), sin pg_cron.
--
-- Solo service_role (los endpoints /api) puede ejecutarla; la tabla no es
-- accesible desde el cliente. La clave llega ya hasheada desde la API (no se
-- guardan IPs en claro). Idempotente.
--
-- Nota: la ventana fija permite, en el peor caso, hasta 2×máximo alrededor del
-- cambio de ventana. Es aceptable para estos endpoints; si se necesitara algo
-- más fino, se cambiaría por una ventana deslizante sin tocar a los llamadores.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.rate_limits (
  key          text        primary key,
  window_start timestamptz not null,
  hits         integer     not null
);
create index if not exists rate_limits_window_start_idx on public.rate_limits (window_start);

alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

create or replace function public.rate_limit_hit(
  p_key            text,
  p_max            integer,
  p_window_seconds integer
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_now   timestamptz := clock_timestamp();
  v_win   interval;
  v_hits  integer;
  v_start timestamptz;
begin
  if p_key is null or char_length(p_key) = 0 or char_length(p_key) > 200 then
    raise exception 'clave inválida' using errcode = '22023';
  end if;
  if p_max is null or p_max < 1 or p_max > 100000 then
    raise exception 'máximo inválido' using errcode = '22023';
  end if;
  if p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'ventana inválida' using errcode = '22023';
  end if;
  v_win := make_interval(secs => p_window_seconds);

  -- Incremento atómico: si la ventana venció, se reinicia en la misma sentencia.
  insert into public.rate_limits as r (key, window_start, hits)
  values (p_key, v_now, 1)
  on conflict (key) do update set
    hits         = case when r.window_start <= v_now - v_win then 1     else r.hits + 1       end,
    window_start = case when r.window_start <= v_now - v_win then v_now else r.window_start end
  returning r.hits, r.window_start into v_hits, v_start;

  -- Limpieza oportunista (≈2 % de las llamadas, acotada a 500 filas por vez).
  if random() < 0.02 then
    delete from public.rate_limits
    where key in (select key from public.rate_limits
                  where window_start < v_now - interval '1 day' limit 500);
  end if;

  return jsonb_build_object(
    'limited',     v_hits > p_max,
    'remaining',   greatest(p_max - v_hits, 0),
    'retry_after', greatest(ceil(extract(epoch from (v_start + v_win - v_now)))::integer, 1)
  );
end;
$$;

revoke all on function public.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;

-- 0032_payment_country_evidence_and_app_errors.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0032_payment_country_evidence_and_app_errors.sql
--
-- Evidencia del país del cargo Culqi. Se utiliza el país del
--   banco emisor (iin.issuer.country_code) y el de la IP desde la que se tokenizó
--   (client.ip_country_code). api/culqi-charge.js las compara con "PE" y guarda
--   aquí lo que vio, para auditoría y para limitar reintentos.
--
-- HALLAZGO MEDIO #5 — sin observabilidad:
--   logError() no imprimía nada en producción y no hay Sentry: los fallos de RLS,
--   de pago o los errores de JavaScript de los clientes pasaban inadvertidos.
--   Se agrega app_errors (errores de cliente/servidor agrupados por huella, con
--   contador) y record_app_error(), que solo pueden usar los endpoints /api
--   (service_role). Se limita a 5 000 huellas distintas (una inundación de
--   errores distintos no puede llenar la base) y se purga sola tras 30 días.
--
-- Idempotente.
-- ═══════════════════════════════════════════════════════════════════════════

-- 4) Evidencia de país en el libro de pagos ------------------------------------------
alter table public.subscription_payments
  add column if not exists issuer_country text,
  add column if not exists ip_country     text,
  add column if not exists country_check  text
    constraint subscription_payments_country_check_chk
    check (country_check in ('pass', 'unknown', 'mismatch', 'monitor', 'skipped'));

create index if not exists subscription_payments_country_mismatch_idx
  on public.subscription_payments (company_id, created_at)
  where country_check = 'mismatch';

-- 5) Errores de la aplicación ----------------------------------------------------------
create table if not exists public.app_errors (
  id           bigint generated always as identity primary key,
  fingerprint  text        not null unique,
  source       text        not null check (source in ('client', 'server')),
  level        text        not null default 'error' check (level in ('warn', 'error', 'fatal')),
  message      text        not null,
  stack        text,
  path         text,
  release      text,
  count        integer     not null default 1,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  last_user    uuid,
  context      jsonb       not null default '{}'::jsonb
);
create index if not exists app_errors_last_seen_idx on public.app_errors (last_seen desc);

alter table public.app_errors enable row level security;
revoke all on public.app_errors from anon, authenticated;

create or replace function public.record_app_error(
  p_fingerprint text,
  p_source      text,
  p_level       text,
  p_message     text,
  p_stack       text,
  p_path        text,
  p_release     text,
  p_user        uuid,
  p_context     jsonb
)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx jsonb := coalesce(p_context, '{}'::jsonb);
begin
  if p_fingerprint is null or char_length(p_fingerprint) not between 8 and 64 then
    raise exception 'huella inválida' using errcode = '22023';
  end if;
  if p_source not in ('client', 'server') then
    raise exception 'origen inválido' using errcode = '22023';
  end if;
  if p_level not in ('warn', 'error', 'fatal') then
    raise exception 'nivel inválido' using errcode = '22023';
  end if;
  if p_message is null or btrim(p_message) = '' then
    raise exception 'mensaje vacío' using errcode = '22023';
  end if;
  if jsonb_typeof(v_ctx) <> 'object' or octet_length(v_ctx::text) > 2000 then
    v_ctx := '{}'::jsonb;                       -- contexto absurdo: se descarta, no se rechaza el error
  end if;

  -- Misma huella: solo se cuenta (no crece la tabla).
  update public.app_errors set
    count     = count + 1,
    last_seen = now(),
    last_user = coalesce(p_user, last_user),
    level     = case when p_level = 'fatal' or level = 'fatal' then 'fatal'
                     when p_level = 'error' or level = 'error' then 'error'
                     else 'warn' end
  where fingerprint = p_fingerprint;

  if not found then
    -- Huella nueva: se rechaza en silencio si ya hay demasiadas (anti-inundación).
    if (select count(*) from public.app_errors) >= 5000 then
      return;
    end if;
    insert into public.app_errors
      (fingerprint, source, level, message, stack, path, release, last_user, context)
    values
      (p_fingerprint, p_source, p_level, left(p_message, 500), left(p_stack, 4000),
       left(p_path, 200), left(p_release, 64), p_user, v_ctx)
    on conflict (fingerprint) do update set count = app_errors.count + 1, last_seen = now();
  end if;

  -- Retención: purga oportunista de lo que no se ve hace 30 días (≤ 500 filas por vez).
  if random() < 0.02 then
    delete from public.app_errors
    where id in (select id from public.app_errors where last_seen < now() - interval '30 days' limit 500);
  end if;
end;
$$;

revoke all on function public.record_app_error(text, text, text, text, text, text, text, uuid, jsonb) from public, anon, authenticated;
grant  execute on function public.record_app_error(text, text, text, text, text, text, text, uuid, jsonb) to service_role;

-- ── Consultas útiles (ejecutar a mano en el SQL editor) ────────────────────────────────
-- Errores más frecuentes de la última semana:
--   select level, count, left(message, 120) as mensaje, path, release, last_seen
--   from public.app_errors where last_seen > now() - interval '7 days'
--   order by (level = 'fatal') desc, count desc limit 50;
-- Intentos de pago desde fuera de Perú:
--   select company_id, issuer_country, ip_country, country_check, status, created_at
--   from public.subscription_payments where country_check in ('mismatch', 'monitor') order by created_at desc;

-- 0033_complaints_book.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0033_complaints_book.sql  —  Libro de Reclamaciones virtual (INDECOPI)
--
-- Requisito de Culqi / Código de Protección y Defensa del Consumidor
-- (Ley 29571) y su Reglamento del Libro de Reclamaciones (D.S. 011-2011-PCM,
-- modificado por D.S. 101-2022-PCM): el libro debe estar en la propia web (no un
-- formulario externo ni un archivo en Drive), generar una hoja con número
-- correlativo y fecha/hora, y conservar los registros.
--
-- DISEÑO
--   • public.complaints: una fila = una hoja de reclamación. Solo service_role
--     (el endpoint api/libro-reclamaciones.js) la lee/escribe; anon y
--     authenticated no tienen NINGÚN acceso (RLS activada y sin políticas).
--   • register_complaint(): inserta de forma atómica, asigna el correlativo
--     (NNNNNN-AAAA, año en hora de Lima) y calcula la fecha máxima de respuesta
--     (15 días hábiles; solo excluye sábados y domingos, por lo que la fecha
--     calculada nunca es posterior a la legal — los feriados solo la alargan).
--   • Integridad: los datos que declaró el consumidor NO se pueden modificar y
--     las hojas NO se pueden borrar. Solo cambian los campos de gestión
--     (estado, respuesta, prórroga).
--
-- GESTIÓN (hasta que exista un panel): Supabase → Table editor → complaints.
-- Para responder: status='respondido', response_text, responded_at=now().
-- Idempotente.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.complaints (
  id               uuid        primary key default gen_random_uuid(),
  seq              bigint      generated always as identity,
  number           text        unique,                       -- NNNNNN-AAAA (lo asigna register_complaint)
  created_at       timestamptz not null default now(),
  due_at           date        not null,                     -- fecha máxima de respuesta (15 días hábiles)
  kind             text        not null check (kind in ('reclamo','queja')),

  -- Consumidor
  name             text        not null check (char_length(name)    between 3 and 150),
  doc_type         text        not null check (doc_type in ('DNI','CE','PASAPORTE','RUC')),
  doc_number       text        not null check (char_length(doc_number) between 5 and 20),
  address          text        not null check (char_length(address) between 5 and 250),
  phone            text        not null check (char_length(phone)   between 6 and 25),
  email            text        not null check (char_length(email)   between 5 and 150),
  is_minor         boolean     not null default false,
  guardian_name    text        check (guardian_name is null or char_length(guardian_name) <= 150),
  guardian_doc     text        check (guardian_doc  is null or char_length(guardian_doc)  <= 30),

  -- Bien contratado
  item_type        text        not null check (item_type in ('producto','servicio')),
  item_description text        not null check (char_length(item_description) between 3 and 250),
  claimed_amount   numeric(12,2) check (claimed_amount is null or claimed_amount >= 0),
  claimed_currency text        not null default 'PEN' check (claimed_currency in ('PEN','USD')),

  -- Detalle
  detail           text        not null check (char_length(detail)  between 20 and 3000),
  request          text        not null check (char_length(request) between 10 and 2000),
  response_channel text        not null default 'email' check (response_channel in ('email','domicilio')),

  -- Gestión por el proveedor (lo único que se puede modificar)
  status           text        not null default 'pendiente' check (status in ('pendiente','en_proceso','respondido')),
  extended_due_at  date,                                      -- prórroga única, motivada y comunicada antes del vencimiento
  response_text    text,
  responded_at     timestamptz,

  -- Trazabilidad
  copy_emailed_at  timestamptz,                               -- cuándo se envió la copia al consumidor
  ip_hash          text
);

create index if not exists complaints_status_due_idx on public.complaints (status, due_at);
create index if not exists complaints_email_idx      on public.complaints (lower(email));

alter table public.complaints enable row level security;
revoke all on public.complaints from anon, authenticated;
grant select, insert, update on public.complaints to service_role;

-- Fecha + N días hábiles (sin sábados ni domingos).
create or replace function public.add_business_days(p_from date, p_days integer)
returns date
language plpgsql immutable
as $$
declare
  d date := p_from;
  n integer := 0;
begin
  while n < p_days loop
    d := d + 1;
    if extract(isodow from d) < 6 then n := n + 1; end if;
  end loop;
  return d;
end;
$$;

-- Alta atómica de una hoja de reclamación. Devuelve lo que ve el consumidor.
create or replace function public.register_complaint(p jsonb)
returns table (id uuid, number text, created_at timestamptz, due_at date)
language plpgsql security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_id    uuid;
  v_seq   bigint;
  v_now   timestamptz := now();
  v_today date := (v_now at time zone 'America/Lima')::date;
  v_due   date := public.add_business_days((v_now at time zone 'America/Lima')::date, 15);
begin
  insert into public.complaints as c (
    created_at, due_at, kind, name, doc_type, doc_number, address, phone, email,
    is_minor, guardian_name, guardian_doc, item_type, item_description,
    claimed_amount, claimed_currency, detail, request, response_channel, ip_hash
  ) values (
    v_now, v_due, p->>'kind', p->>'name', p->>'doc_type', p->>'doc_number', p->>'address', p->>'phone', p->>'email',
    coalesce((p->>'is_minor')::boolean, false), nullif(p->>'guardian_name',''), nullif(p->>'guardian_doc',''),
    p->>'item_type', p->>'item_description',
    nullif(p->>'claimed_amount','')::numeric, coalesce(nullif(p->>'claimed_currency',''), 'PEN'),
    p->>'detail', p->>'request', coalesce(nullif(p->>'response_channel',''), 'email'), p->>'ip_hash'
  )
  returning c.id, c.seq into v_id, v_seq;

  update public.complaints c
     set number = lpad(v_seq::text, 6, '0') || '-' || to_char(v_today, 'YYYY')
   where c.id = v_id;

  return query
    select c.id, c.number, c.created_at, c.due_at from public.complaints c where c.id = v_id;
end;
$$;

revoke all on function public.register_complaint(jsonb)   from public, anon, authenticated;
revoke all on function public.add_business_days(date, integer) from public, anon, authenticated;
grant execute on function public.register_complaint(jsonb)   to service_role;
grant execute on function public.add_business_days(date, integer) to service_role;

-- Integridad: no se borran hojas y no se alteran los datos declarados por el consumidor.
create or replace function public.complaints_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Las hojas de reclamación no se pueden eliminar.' using errcode = '42501';
  end if;
  -- El número lo asigna register_complaint() una sola vez, justo tras el alta.
  if old.number is not null and new.number is distinct from old.number then
    raise exception 'El número de la hoja no se puede modificar.' using errcode = '42501';
  end if;
  if (new.id, new.seq, new.created_at, new.due_at, new.kind, new.name, new.doc_type, new.doc_number,
      new.address, new.phone, new.email, new.is_minor, new.guardian_name, new.guardian_doc,
      new.item_type, new.item_description, new.claimed_amount, new.claimed_currency,
      new.detail, new.request, new.response_channel, new.ip_hash)
     is distinct from
     (old.id, old.seq, old.created_at, old.due_at, old.kind, old.name, old.doc_type, old.doc_number,
      old.address, old.phone, old.email, old.is_minor, old.guardian_name, old.guardian_doc,
      old.item_type, old.item_description, old.claimed_amount, old.claimed_currency,
      old.detail, old.request, old.response_channel, old.ip_hash) then
    raise exception 'Los datos declarados por el consumidor no se pueden modificar.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists complaints_guard_trg on public.complaints;
create trigger complaints_guard_trg
  before update or delete on public.complaints
  for each row execute function public.complaints_guard();

-- 0034_hardening_review.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0034_hardening_review.sql
--
-- Revisión completa de 0001–0033. Se asume aplicadas 0022 y 0026–0029
-- (reconstruidas en esta misma entrega). Idempotente.
--
-- Cada bloque dice el hallazgo, si se REPRODUJO en un Postgres real y qué
-- cambia. Todo se diseñó para NO cambiar las firmas de las RPC que usa el
-- cliente (src/services/firestore/*.js) ni romper sus flujos.
-- ═══════════════════════════════════════════════════════════════════════════


-- ═══ A. Aislamiento entre empresas: adjust_warehouse_stock() ═══════════════
-- HALLAZGO CRÍTICO (reproducido, T1): la función leía y hacía UPSERT sobre
-- warehouse_stock por `id` (= producto__ubicacion) SIN filtrar por empresa, y
-- el ON CONFLICT (id) DO UPDATE pisaba la fila de OTRA empresa. Un empleado de A
-- con registrar_compras que conozca/adivine los uuid de producto y ubicación de
-- B ponía el stock de B en cero (stock de B: 50 → 0).
-- Arreglo: la ubicación debe ser de la empresa, la fila existente debe ser de la
-- empresa, y el upsert solo actualiza filas de la empresa.
create or replace function public.adjust_warehouse_stock(
  p_company        uuid,
  p_product_id     uuid,
  p_product_name   text,
  p_sku            text,
  p_location_id    uuid,
  p_location_name  text,
  p_delta          numeric
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_id text := p_product_id::text || '__' || p_location_id::text;
  v_current numeric; v_next numeric;
begin
  if not (public.has_perm(p_company,'gestionar_almacen') or public.has_perm(p_company,'registrar_compras') or public.has_perm(p_company,'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;

  if not exists (select 1 from public.warehouse_locations where id = p_location_id and company_id = p_company) then
    raise exception 'La ubicación no existe o no pertenece a esta empresa.' using errcode = '42501';
  end if;
  if exists (select 1 from public.warehouse_stock where id = v_id and company_id <> p_company) then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;

  select qty into v_current from public.warehouse_stock where id = v_id and company_id = p_company for update;
  v_next := greatest(0, coalesce(v_current,0) + p_delta);

  insert into public.warehouse_stock (id, company_id, product_id, product_name, sku, location_id, location_name, qty, updated_at)
  values (v_id, p_company, p_product_id, p_product_name, p_sku, p_location_id, p_location_name, v_next, now())
  on conflict (id) do update
    set qty = v_next, product_name = p_product_name, sku = p_sku, location_name = p_location_name, updated_at = now()
    where public.warehouse_stock.company_id = p_company;

  return v_next;
end;
$$;
revoke all on function public.adjust_warehouse_stock(uuid,uuid,text,text,uuid,text,numeric) from public, anon;
grant execute on function public.adjust_warehouse_stock(uuid,uuid,text,text,uuid,text,numeric) to authenticated;


-- ═══ B. Cantidades y precios negativos / cero ═══════════════════════════════
-- HALLAZGO (reproducido, S2/S3): ninguna RPC valida el signo. Una venta con
-- qty = -50 pasa la validación de stock (stock < -50 es falso), SUBE el stock y
-- registra un total negativo; una compra con qty = -30 lo baja. Se valida en un
-- trigger (y no en cada RPC) para cubrir también las RPC futuras. Aplica a
-- filas NUEVAS: no revisa datos históricos, así que no puede fallar al migrar.
create or replace function public.validate_positive_quantities()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.qty is null or new.qty <= 0 then
    raise exception 'La cantidad debe ser mayor que cero.' using errcode = '22023';
  end if;

  if tg_table_name = 'transactions' then
    if coalesce(new.unit_cost, 0) < 0 or coalesce(new.unit_price, 0) < 0 or coalesce(new.total, 0) < 0 then
      raise exception 'Los precios, costos y totales no pueden ser negativos.' using errcode = '22023';
    end if;
  elsif tg_table_name = 'supplier_sales' then
    if coalesce(new.unit_price, 0) < 0 or coalesce(new.total, 0) < 0 then
      raise exception 'Los precios y totales no pueden ser negativos.' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.validate_positive_quantities() from public, anon;

do $$
declare t text;
begin
  foreach t in array array['transactions','product_history','warehouse_movements','supplier_sales']
  loop
    execute format('drop trigger if exists trg_30_positive_quantities on public.%I', t);
    execute format(
      'create trigger trg_30_positive_quantities before insert on public.%I
         for each row execute function public.validate_positive_quantities()', t);
  end loop;
end $$;


-- ═══ C. Fechas retroactivas ═════════════════════════════════════════════════
-- HALLAZGO (reproducido, S1): todas las RPC aceptan p_client_date del navegador
-- sin límite (0013). Un empleado fecha una venta en 2020 y altera reportes y
-- cierres. La fecha del cliente existe solo por la zona horaria, así que basta
-- una ventana de ±2 días respecto al servidor (UTC-12…UTC+14 cabe sobrados).
create or replace function public.enforce_business_date_window()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.date is not null and abs(new.date - current_date) > 2 then
    raise exception 'La fecha del registro no puede diferir más de 2 días de la fecha actual del servidor.'
      using errcode = '22008';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_business_date_window() from public, anon;

do $$
declare t text;
begin
  foreach t in array array['transactions','product_history','warehouse_movements','supplier_sales','sales']
  loop
    execute format('drop trigger if exists trg_31_business_date_window on public.%I', t);
    execute format(
      'create trigger trg_31_business_date_window before insert on public.%I
         for each row execute function public.enforce_business_date_window()', t);
  end loop;
end $$;


-- ═══ D. Escrituras directas que se saltan las RPC ═══════════════════════════
-- El cliente NO escribe estas tablas directamente (solo vía RPC SECURITY
-- DEFINER, que bypasean RLS). Las policies de INSERT/UPDATE permitían forjar
-- ventas/compras con cualquier total, fecha y autor, falsear el historial de
-- stock o fijar el stock de almacén sin movimiento. Se eliminan; las RPC siguen
-- funcionando igual. (addSupplierSale() del cliente no la llama ninguna
-- pantalla; sellWarehouseToSupplier es el flujo real.)
drop policy if exists transactions_insert         on public.transactions;
drop policy if exists product_history_insert      on public.product_history;
drop policy if exists warehouse_movements_insert  on public.warehouse_movements;
drop policy if exists warehouse_stock_insert      on public.warehouse_stock;
drop policy if exists warehouse_stock_update      on public.warehouse_stock;
drop policy if exists supplier_sales_insert       on public.supplier_sales;


-- ═══ E. Menor privilegio al leer transacciones ══════════════════════════════
-- HALLAZGO (reproducido, T4): transactions_select dejaba a quien solo tiene
-- registrar_ventas leer TAMBIÉN las compras (proveedor, costo unitario, total).
-- Ahora cada tipo exige su permiso; ver_metricas_financieras sigue viendo todo.
-- Efecto visible: un cajero deja de ver compras en el Historial/Dashboard.
drop policy if exists transactions_select on public.transactions;
create policy transactions_select on public.transactions
  for select using (
    public.has_perm(company_id, 'ver_metricas_financieras')
    or (type = 'venta'  and public.has_perm(company_id, 'registrar_ventas'))
    or (type = 'compra' and public.has_perm(company_id, 'registrar_compras'))
  );


-- ═══ F. Estadísticas de proveedor falsificables ═════════════════════════════
-- suppliers_update/insert dejan a registrar_compras escribir total_orders,
-- total_spent y last_order directo. Esas columnas las mantienen las RPC de
-- compra. En escrituras directas del cliente se conservan/ponen en cero (sin
-- error, para no romper el formulario, que manda el objeto completo).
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
  else
    new.total_orders := old.total_orders;
    new.total_spent  := old.total_spent;
    new.last_order   := old.last_order;
    if new.company_id <> old.company_id then
      raise exception 'No se puede mover un proveedor a otra empresa.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.suppliers_guard_stats() from public, anon;

drop trigger if exists trg_10_suppliers_guard_stats on public.suppliers;
create trigger trg_10_suppliers_guard_stats
  before insert or update on public.suppliers
  for each row execute function public.suppliers_guard_stats();


-- ═══ G. Referencias cruzadas entre empresas (supplier_id) ═══════════════════
-- transactions.supplier_id / supplier_sales.supplier_id son FK a suppliers(id)
-- pero la FK no comprueba la empresa: una RPC podía enlazar un proveedor ajeno.
create or replace function public.enforce_supplier_same_company()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if new.supplier_id is not null
     and not exists (select 1 from public.suppliers s where s.id = new.supplier_id and s.company_id = new.company_id) then
    raise exception 'El proveedor no pertenece a esta empresa.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_supplier_same_company() from public, anon;

drop trigger if exists trg_32_supplier_same_company on public.transactions;
create trigger trg_32_supplier_same_company before insert or update of supplier_id on public.transactions
  for each row execute function public.enforce_supplier_same_company();
drop trigger if exists trg_32_supplier_same_company on public.supplier_sales;
create trigger trg_32_supplier_same_company before insert or update of supplier_id on public.supplier_sales
  for each row execute function public.enforce_supplier_same_company();


-- ═══ H. Borrado por comodín en las limpiezas de duplicados ══════════════════
-- HALLAZGO (reproducido, T3): cleanup_zero_stock_products/_warehouse_products
-- usan `name LIKE p_base_name || ' (%'` sin escapar. Con p_base_name = '%' un
-- empleado que solo tiene registrar_compras borra TODOS los productos con
-- stock 0 cuyo nombre contenga " (" (no tiene eliminar_registros).
-- Se escapan \ % _ y se usa ESCAPE.
create or replace function public.cleanup_zero_stock_products(
  p_company   uuid,
  p_base_name text
)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_has_stock boolean;
  v_deleted   integer;
  v_pat       text;
begin
  if not public.has_perm(p_company, 'registrar_compras') then
    raise exception 'No autorizado.';
  end if;
  if p_base_name is null or length(trim(p_base_name)) = 0 then
    return 0;
  end if;

  v_pat := replace(replace(replace(p_base_name, '\', '\\'), '%', '\%'), '_', '\_') || ' (%';

  select exists (
    select 1 from public.products
    where company_id = p_company
      and (name = p_base_name or name like v_pat escape '\')
      and coalesce(stock, 0) > 0
  ) into v_has_stock;

  if not v_has_stock then
    return 0;
  end if;

  delete from public.products
  where company_id = p_company
    and (name = p_base_name or name like v_pat escape '\')
    and coalesce(stock, 0) <= 0;

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.cleanup_zero_stock_products(uuid,text) from public, anon;
grant execute on function public.cleanup_zero_stock_products(uuid,text) to authenticated;

create or replace function public.cleanup_zero_stock_warehouse_products(
  p_company   uuid,
  p_base_name text
)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_has_stock boolean;
  v_deleted   integer := 0;
  v_id        uuid;
  v_pat       text;
begin
  if not (public.has_perm(p_company, 'registrar_compras') or public.has_perm(p_company, 'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;
  if p_base_name is null or length(trim(p_base_name)) = 0 then
    return 0;
  end if;

  v_pat := replace(replace(replace(p_base_name, '\', '\\'), '%', '\%'), '_', '\_') || ' (%';

  select exists (
    select 1
    from public.warehouse_products wp
    where wp.company_id = p_company
      and (wp.name = p_base_name or wp.name like v_pat escape '\')
      and coalesce((select sum(ws.qty) from public.warehouse_stock ws
                     where ws.product_id = wp.id and ws.company_id = p_company), 0) > 0
  ) into v_has_stock;

  if not v_has_stock then
    return 0;
  end if;

  for v_id in
    select wp.id
    from public.warehouse_products wp
    where wp.company_id = p_company
      and (wp.name = p_base_name or wp.name like v_pat escape '\')
      and coalesce((select sum(ws.qty) from public.warehouse_stock ws
                     where ws.product_id = wp.id and ws.company_id = p_company), 0) <= 0
  loop
    delete from public.warehouse_stock    where product_id = v_id and company_id = p_company;
    delete from public.warehouse_products where id = v_id and company_id = p_company;
    v_deleted := v_deleted + 1;
  end loop;

  return v_deleted;
end;
$$;
revoke all on function public.cleanup_zero_stock_warehouse_products(uuid,text) from public, anon;
grant execute on function public.cleanup_zero_stock_warehouse_products(uuid,text) to authenticated;


-- ═══ I. users: id inmutable y permisos solo booleanos ═══════════════════════
-- enforce_users_update (0002) no protegía `id` ni el TIPO de los valores de
-- permissions. has_perm() hace (permissions->clave)::boolean: un valor no
-- booleano rompe con error TODA consulta de ese empleado. Se agregan ambas
-- comprobaciones; el resto del trigger queda idéntico.
create or replace function public.enforce_users_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.id <> old.id then
    raise exception 'No se puede cambiar el id de un usuario.';
  end if;
  if new.company_id <> old.company_id then
    raise exception 'No se puede mover un usuario a otra empresa.';
  end if;
  if new.role <> old.role then
    raise exception 'No se puede cambiar el rol de un usuario.';
  end if;
  if new.name <> old.name or new.email <> old.email then
    raise exception 'Este canal solo puede actualizar permissions/active.';
  end if;
  if new.permissions <> old.permissions then
    if jsonb_typeof(new.permissions) <> 'object' then
      raise exception 'permissions debe ser un objeto.';
    end if;
    if not (select coalesce(bool_and(key = any(public.valid_permission_keys())), true)
            from jsonb_object_keys(new.permissions) as key) then
      raise exception 'permissions contiene una clave inválida.';
    end if;
    if exists (select 1 from jsonb_each(new.permissions) e where jsonb_typeof(e.value) <> 'boolean') then
      raise exception 'Todos los valores de permissions deben ser true/false.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;


-- ═══ J. anon sin privilegios sobre tablas ═══════════════════════════════════
-- La app no usa el rol anon contra tablas (login = esquema auth; formularios
-- públicos pasan por endpoints con service_role). Defensa en profundidad: si
-- alguien deshabilita RLS por error en una tabla nueva, anon no la ve.
revoke all on all tables    in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables    from anon;
alter default privileges in schema public revoke all on sequences from anon;


-- ═══ K. Funciones trigger sin EXECUTE para PUBLIC/anon ══════════════════════
-- Higiene: estas funciones solo se usan como trigger (el disparo del trigger no
-- depende del EXECUTE del rol, ver nota en 0008). Nadie debe poder llamarlas.
revoke all on function public.enforce_product_presentations_write() from public, anon;
revoke all on function public.subscription_audit_immutable()        from public, anon;
revoke all on function public.lock_company_billing_fields()         from public, anon;
revoke all on function public.complaints_guard()                    from public, anon;

-- 0035_apparel_variants_and_assorted_lots.sql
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

-- 0036_customer_returns.sql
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

-- 0037_stocktake.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- 0037_stocktake.sql — CONTEO FÍSICO DE INVENTARIO (tienda de ropa)
--
-- Contar el stock real de las prendas y corregir las diferencias en un solo
-- paso, dejando rastro. Reglas:
--   · Permiso editar_productos (el mismo de adjust_product_stock).
--   · Atómico y con bloqueo de filas (en orden de id: sin deadlocks).
--   · NO pisa a ciegas: cada ítem trae `expected` (el stock que la persona vio al
--     contar). Si mientras tanto cambió (una venta, una compra), esa prenda se
--     OMITE y se devuelve en `conflicts` para recontarla.
--   · Cada corrección entra en product_history como 'Ajuste +' / 'Ajuste -' con
--     la nota "Conteo físico": así las mermas siguen el mismo camino contable
--     que ya usa el sistema (egreso por merma en el historial).
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.record_stocktake(
  p_company     uuid,
  p_items       jsonb,      -- [{ "productId": "<uuid>", "expected": 12, "counted": 10 }, ...]
  p_user_name   text,
  p_note        text default null,
  p_client_date date default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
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
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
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
    select id, name, stock, min_stock into v_row from public.products
      where id = (v_item->>'productId')::uuid and company_id = p_company;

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
    insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
      values (p_company, v_row.id, v_date, case when v_diff > 0 then 'Ajuste +' else 'Ajuste -' end, abs(v_diff), p_user_name, v_note);

    v_adjusted := v_adjusted + 1;
    if v_diff > 0 then v_plus := v_plus + v_diff; else v_minus := v_minus + abs(v_diff); end if;
  end loop;

  return jsonb_build_object('adjusted', v_adjusted, 'unchanged', v_same,
                            'units_plus', v_plus, 'units_minus', v_minus, 'conflicts', v_conflicts);
end;
$$;

revoke all on function public.record_stocktake(uuid, jsonb, text, text, date) from public, anon;
grant execute on function public.record_stocktake(uuid, jsonb, text, text, date) to authenticated;

-- 0038_receipt_numbers.sql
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

-- 0039_audit_leftovers.sql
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

-- 0040_user_phone.sql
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

-- 0041_purchase_extra_costs.sql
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

-- 0042_einvoice_sunat.sql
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

-- 0043_einvoice_direct_sunat.sql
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

-- 0044_vestiflow.sql
-- VestiFlow 2.5. Aplicar una vez después de 0043.

create table public.vf_records(
 id uuid primary key default gen_random_uuid(), tenant uuid not null references public.companies(id) on delete cascade,
 kind text not null, actor uuid not null, created timestamptz not null default now(),
 data jsonb not null, state text not null default 'active'
);
create index vf_scope on public.vf_records(tenant,kind,created desc);
create unique index vf_shift on public.vf_records(tenant,actor) where kind='shift' and state='active';
create unique index vf_dni on public.vf_records(tenant,(data->>'doc')) where kind='customer' and data->>'doc'<>'';
create table public.vf_log(tenant uuid references public.companies(id) on delete cascade, request uuid, actor uuid not null,
 created timestamptz default now(), action text not null, payload jsonb not null, result jsonb not null,
 primary key(tenant,request));

create table public.vf_costs(tx uuid primary key references public.transactions(id) on delete cascade,
 tenant uuid references public.companies(id) on delete cascade, actor uuid, unit_cost numeric, commission numeric);
alter table public.vf_records enable row level security;
alter table public.vf_log enable row level security;

alter table public.vf_costs enable row level security;
revoke all on public.vf_records, public.vf_log, public.vf_costs from public,authenticated,anon;
alter table public.transactions add column gross_amount numeric(14,2), add column discount_amount numeric(14,2) default 0,
 add column promotion_name text, add column ticket_id uuid, add column payment_split jsonb;
create index vf_history on public.transactions(company_id,date);
-- Máximo un turno abierto por operador. Las reservas no alteran el valor físico del stock.
create function public.vf_guard() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare n numeric;
begin
 select sum((data->>'qty')::numeric) into n from vf_records where tenant=old.company_id and kind='hold' and state='active' and data->>'product'=old.id::text;
 if n>0 and (tg_op='DELETE' or new.stock<n) then raise exception 'Stock comprometido en reservas. Liquida o cancela la reserva primero.'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
create trigger vf_hold before update of stock or delete on public.products for each row execute function public.vf_guard();

create function public.vf_stock_event() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare s uuid; rate numeric; cost numeric;
begin
 select id into s from vf_records where tenant=new.company_id and kind='shift' and actor=auth.uid() and state='active' for update;
 if new.type='venta' then
   select p.cost into cost from products p where p.company_id=new.company_id and p.id=new.product_id;
   select (data->>'rate')::numeric into rate from vf_records where tenant=new.company_id and kind='goal' and data->>'seller'=auth.uid()::text order by created desc limit 1;
   insert into vf_costs values(new.id,new.company_id,auth.uid(),nullif(cost,0),coalesce(rate,0));
 elsif new.type='devolucion_cliente' then
   insert into vf_costs select new.id,tenant,actor,unit_cost,commission from vf_costs where tx=new.ref_transaction_id and tenant=new.company_id;
 end if;
 if new.type in ('compra','devolucion_cliente') and s is not null and new.payment_method is not null then
   insert into vf_records(tenant,kind,actor,data) values(new.company_id,'flow',auth.uid(),
    jsonb_build_object('shift',s,'type',new.type,'method',new.payment_method,'amount',-new.total,'note',new.product,'tx',new.id));
 end if;
 return new;
end $$;
create trigger vf_stock_event after insert on public.transactions for each row execute function public.vf_stock_event();
-- Se mantiene el motor de presentaciones y devoluciones existente como implementación interna.
revoke execute on function public.record_sale(uuid,jsonb,text,text,text,date,uuid) from public,authenticated,anon;
revoke execute on function public.record_customer_return(uuid,uuid,numeric,boolean,text,text,text,date,text,uuid) from public,authenticated,anon;

create function public.vf_price(c uuid, b jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare item jsonb; prod products%rowtype; pres jsonb; q numeric; price numeric; mult numeric;
 lines jsonb:='[]'; gross numeric:=0; best numeric:=0; campaign uuid; disc numeric; title text:=''; rule record; r jsonb;
 eligible numeric; n numeric; cheap numeric; val numeric; line jsonb; picked jsonb:='[]'; ids jsonb;
 remaining numeric; net numeric; share numeric; result jsonb:='[]'; localtimepe timestamp:=now() at time zone 'America/Lima';
begin
 if jsonb_typeof(b->'cart') is distinct from 'array' or jsonb_array_length(b->'cart') not between 1 and 200 then raise exception 'Carrito inválido'; end if;
 for item in select * from jsonb_array_elements(b->'cart') loop
   select * into strict prod from products where company_id=c and id=(item->>'id')::uuid;
   q:=(item->>'qty')::numeric;
   if prod.unit_type='peso' and round(q,3)<>q then raise exception 'Usa hasta tres decimales'; end if;
   if q is null or q<=0 or q>1000000 or round(q,3)<>q or (prod.unit_type is distinct from 'peso' and q<>trunc(q)) then raise exception 'Cantidad inválida'; end if;
   select x into pres from jsonb_array_elements(coalesce(prod.presentations,'[]')) x where x->>'id'=item->>'presentationId' limit 1;
   mult:=case when item->>'presentationId'='legacy_pack' then greatest(prod.pack_qty,1) else coalesce((pres->>'multiplier')::numeric,1) end;
   price:=case when item->>'presentationId'='legacy_pack' then prod.price*mult else coalesce((pres->>'price')::numeric,prod.price) end;
   if price<=0 or mult<=0 then raise exception 'Revisa presentación y precio'; end if;
   gross:=gross+round(price*q,2);
   lines:=lines||jsonb_build_array(jsonb_build_object('id',prod.id,'name',prod.name,'sku',prod.sku,'qty',q,'presentationId',item->>'presentationId','units',q*mult,
    'price',price,'gross',round(price*q,2),'category',prod.category,'brand',prod.brand,'size',prod.size,'color',prod.color,'idx',jsonb_array_length(lines)));
 end loop;
 if gross<=0 then raise exception 'Total inválido'; end if;
 for rule in select * from vf_records where tenant=c and kind='promo' and state='active' order by created loop
   r:=rule.data;
   if r->>'birth'='yes' and not exists(select 1 from vf_records where tenant=c and kind='customer' and id::text=b->>'customer' and right(data->>'birth',5)=to_char(localtimepe,'MM-DD')) then continue; end if;
   if coalesce(nullif(r->>'perCustomer','')::int,0)>0 and
      (coalesce(b->>'customer','')='' or (select count(*) from vf_records where tenant=c and kind='ticket' and data->>'campaign'=rule.id::text and data->>'customer'=b->>'customer')>=(r->>'perCustomer')::int) then continue; end if;
   if nullif(r->>'startHour','') is not null and localtimepe::time < (r->>'startHour')::time then continue; end if;
   if nullif(r->>'endHour','') is not null and localtimepe::time > (r->>'endHour')::time then continue; end if;
   if coalesce(nullif(r->>'limit','')::int,0)>0 and
     (select count(*) from vf_records where tenant=c and kind='ticket' and data->>'campaign'=rule.id::text)>=(r->>'limit')::int then continue; end if;
   if localtimepe::date not between (r->>'start')::date and (r->>'end')::date or gross<(r->>'minimum')::numeric
     or (coalesce(r->>'code','')<>'' and upper(trim(coalesce(b->>'coupon','')))<>r->>'code') then continue; end if;
   select sum((x->>'gross')::numeric),sum((x->>'qty')::numeric),min((x->>'price')::numeric),jsonb_agg(x->'idx')
    into eligible,n,cheap,ids from jsonb_array_elements(lines) x
    where (coalesce(r->>'product','')='' or x->>'id' in (r->>'product',r->>'second'))
    and (coalesce(r->>'category','')='' or x->>'category'=r->>'category')
    and (coalesce(r->>'brand','')='' or x->>'brand'=r->>'brand')
    and (coalesce(r->>'size','')='' or x->>'size'=r->>'size')
    and (coalesce(r->>'color','')='' or x->>'color'=r->>'color')
    and (nullif(r->>'idle','') is null or (
      exists(select 1 from products where company_id=c and id=(x->>'id')::uuid and created_at::date<=localtimepe::date-(r->>'idle')::int)
      and not exists(select 1 from transactions where company_id=c and product_id=(x->>'id')::uuid and type='venta' and date>localtimepe::date-(r->>'idle')::int)
    ));
   if n is null or n<(r->>'qty')::numeric then continue; end if;
   val:=(r->>'value')::numeric;
   disc:=case r->>'mode'
    when 'percent' then eligible*val/100 when 'fixed' then val
    when '2x1' then floor(n/2)*cheap when '3x2' then floor(n/3)*cheap
    when 'second' then floor(n/2)*cheap*val/100
    when 'wholesale' then eligible-val*n
    when 'bundle' then case when n=(r->>'qty')::numeric then eligible-val else 0 end
    when 'combo' then case when n=2 and (select count(distinct x->>'id') from jsonb_array_elements(lines) x where ids @> jsonb_build_array(x->'idx'))=2 then eligible-val else 0 end
    else 0 end;
   disc:=round(disc,2);
   if nullif(r->>'margin','') is not null and exists(
      select 1 from jsonb_array_elements(lines) z join products pr on pr.id=(z->>'id')::uuid
      where pr.company_id=c and ids @> jsonb_build_array(z->'idx')
      and (pr.cost<=0 or (z->>'units')::numeric*pr.cost >
        trunc((z->>'gross')::numeric*(1-disc/eligible),2)*(1-(r->>'margin')::numeric/100))
    ) then continue; end if;
   if disc>best and disc<eligible then best:=disc; title:=r->>'name'; picked:=ids;campaign:=rule.id; end if;
 end loop;
 val:=coalesce((b->>'manual')::numeric,0);
 if val<0 or val>90 or (val>0 and not is_owner(c) and val>coalesce((select (data->>'manualMax')::numeric from vf_records where tenant=c and kind='goal' and data->>'seller'=auth.uid()::text order by created desc limit 1),0)) then raise exception 'Descuento superior a tu límite autorizado'; end if;
 if round(gross*val/100,2)>best then
   best:=round(gross*val/100,2);title:='Manual';campaign:=null;select jsonb_agg(x->'idx') into picked from jsonb_array_elements(lines) x;
 end if;
 select sum((x->>'gross')::numeric) into remaining from jsonb_array_elements(lines) x where picked @> jsonb_build_array(x->'idx');
 disc:=best;
 for line in select * from jsonb_array_elements(lines) loop
   net:=(line->>'gross')::numeric;share:=0;
   if picked @> jsonb_build_array(line->'idx') then
     share:=round(disc*net/remaining,2);disc:=disc-share;remaining:=remaining-net;
   end if;
   if net-share<=0 then raise exception 'El precio neto debe ser positivo'; end if;
   result:=result||jsonb_build_array(line||jsonb_build_object('total',net-share,'discount',share));
 end loop;
 return jsonb_build_object('lines',result,'gross',gross,'discount',best,'total',gross-best,'promo',title,'campaign',campaign);
end $$;
revoke all on function public.vf_price(uuid,jsonb), public.vf_guard(),public.vf_stock_event() from public,authenticated,anon;
create function public.vf_ops(p_company uuid,p_action text,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 fin boolean:=coalesce(has_perm(c,'ver_metricas_financieras'),false); adm boolean:=exists(select 1 from platform_admins where user_id=u);
 nm text; sid uuid; shiftdata jsonb; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid; customer uuid:=nullif(b->>'customer','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; voucher uuid; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;
 if a='admin' and adm then
   return jsonb_build_object('companies',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from
    (select co.id,co.name,s.status,s.paid_until,s.trial_ends_at,
       (select count(*) from users where company_id=co.id and active) as users,
       (select count(*) from subscription_payments where company_id=co.id and status in ('unknown','refund_failed','charged')) as review
     from companies co left join subscriptions s on s.company_id=co.id order by co.name) t),
    'incidents',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select source,level,release,count,last_seen from app_errors order by last_seen desc limit 50)t),
    'usage',(select count(*) from products),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t));
 end if;
 if a='read' then
   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'manualMax',coalesce((select (data->>'manualMax')::numeric from vf_records where tenant=c and kind='goal' and data->>'seller'=u::text order by created desc limit 1),0),'records',(
    select coalesce(jsonb_agg(to_jsonb(v) order by created desc),'[]') from vf_records v where tenant=c and (
     (kind='promo' and (own or sell)) or (kind in ('customer','hold','deposit','ticket') and (own or sell) and (kind<>'ticket' or actor=u or own))
     or (kind in ('flow','shift') and (fin or actor=u)) or (kind in ('goal','account','adjustment') and fin) or (kind='voucher' and own)
    )), 'sellers',case when fin then (select jsonb_agg(jsonb_build_object('id',id,'name',name)) from users where company_id=c) else '[]'::jsonb end);
 end if;
 if a='report' and fin then
   d1:=(b->>'from')::date; d2:=(b->>'to')::date;
   if d1 is null or d2 is null or d2<d1 or d2-d1>366 then raise exception 'Revisa el período, máximo 366 días de diferencia'; end if;
   return jsonb_build_object('lines',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (
    select tr.date,tr.type,tr.product,tr.sku,tr.qty,tr.total,tr.discount_amount,tr.payment_method,
     vc.unit_cost,vc.commission,coalesce(us.name,tr.created_by) seller,vc.actor,p.category,p.size,p.color,p.brand
    from transactions tr left join vf_costs vc on vc.tx=tr.id and vc.tenant=c left join users us on us.id=vc.actor and us.company_id=c
    left join products p on p.id=tr.product_id and p.company_id=c
    where tr.company_id=c and tr.date between d1 and d2 order by tr.date desc) t));
 end if;
 if a='voucher' and sell then
   select (data->>'balance')::numeric into bal from vf_records where id=rid and tenant=c and kind='voucher' and state='active';
   if not found then raise exception 'Vale no disponible'; end if;
   return jsonb_build_object('balance',bal);
 end if;
 if a='quote' and sell then return vf_price(c,b); end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 select id,data into sid,shiftdata from vf_records where tenant=c and kind='shift' and state='active' and actor=u for update;
 if a in ('sale','close','flow','deposit','cancel','return') and sid is null then raise exception 'Primero abre tu turno de caja'; end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='open' and (sell or own or has_perm(c,'registrar_compras')) then
    if sid is not null then raise exception 'Ya existe un turno abierto'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'shift',jsonb_build_object('opening',amt,'seller',nm,'note',note));
 elsif a='close' then
    select coalesce(jsonb_object_agg(m,total),'{}') into expected from (
      select data->>'method' m,sum((data->>'amount')::numeric) total from vf_records where tenant=c and kind='flow' and data->>'shift'=sid::text group by 1) t;
    exp:=(shiftdata->>'opening')::numeric+coalesce((expected->>'Efectivo')::numeric,0);
    if exp<>amt and length(note)<3 then raise exception 'Justifica la diferencia de caja'; end if;
    update vf_records set state='closed',data=data||jsonb_build_object('counted',amt,'closed',now(),'expected',exp,'difference',amt-exp,'methods',expected,'reason',note)
      where id=sid and tenant=c;
 elsif a='flow' and (sell or own or has_perm(c,'registrar_compras')) then
    if amt<=0 or length(note)<2 or coalesce(b->>'type','') not in ('Ingreso','Retiro','Gasto') or method not in ('Efectivo','Yape','Transferencia','Plin','Tarjeta') then raise exception 'Revisa movimiento, importe y motivo'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'flow',jsonb_build_object('shift',sid,'type',b->>'type','method',method,'amount',case when b->>'type'='Ingreso' then amt else -amt end,'note',note));
 elsif a='customer' and sell then
    if length(trim(coalesce(b->>'name','')))<2 or coalesce(b->>'doc','') !~ '^([0-9]{8}|[0-9]{11})?$' then raise exception 'Revisa el nombre o documento'; end if;
    if rid is null then
     insert into vf_records(tenant,actor,kind,data) values(c,u,'customer',b||'{"points":0}'::jsonb);
    else
     update vf_records set data=data||(b-'points') where id=rid and tenant=c and kind='customer';
     if not found then raise exception 'Cliente no disponible'; end if;
    end if;
 elsif a='goal' and own then
    if coalesce((b->>'manualMax')::numeric,0) not between 0 and 90 or not exists(select 1 from users where company_id=c and id=(b->>'seller')::uuid) or coalesce((b->>'rate')::numeric,-1) not between 0 and 100 or amt<=0 then raise exception 'Revisa vendedor, meta y porcentaje'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'perCustomer','')::int<1 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a='hold' and sell then
    qty:=(b->>'qty')::numeric;pid:=(b->>'product')::uuid;
    select stock into strict n from products where id=pid and company_id=c for update;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true)
      or not exists(select 1 from vf_records where tenant=c and kind='customer' and id=customer) then raise exception 'Revisa cliente, fecha o disponibilidad'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||'{"paid":0}'::jsonb);
 elsif a in ('deposit','cancel') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a='deposit' then
      select price*(row1.data->>'qty')::numeric into strict n from products where id=(row1.data->>'product')::uuid and company_id=c;
      if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo'; end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
    if amt<>0 then
      insert into vf_records(tenant,actor,kind,data) values(c,u,'flow',jsonb_build_object('shift',sid,'type',case when a='deposit' then 'Adelanto' else 'Reembolso de reserva' end,'method','Efectivo','amount',amt,'note',rid));
    end if;
 elsif a='account' and own then
    if amt<=0 or coalesce(b->>'direction','') not in ('Cobrar','Pagar') or length(note)<2 or (b->>'due')::date is null then raise exception 'Revisa la cuenta'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('balance',amt));
 elsif a='settle' and own then
    if sid is null or method not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') then raise exception 'Abre caja y revisa el método'; end if;
    select * into strict row1 from vf_records where tenant=c and id=rid and kind='account' and state='active' for update;
    bal:=(row1.data->>'balance')::numeric;
    if amt<=0 or amt>bal then raise exception 'Abono superior al saldo o inválido'; end if;
    update vf_records set data=data||jsonb_build_object('balance',bal-amt),state=case when bal=amt then 'paid' else 'active' end where tenant=c and id=rid;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'flow',jsonb_build_object('shift',sid,'type',row1.data->>'direction','method',method,'amount',case when row1.data->>'direction'='Pagar' then -amt else amt end,'note',row1.data->>'note','account',rid));
 elsif a='adjustment' and own then
    if not exists(select 1 from electronic_documents where id=rid and company_id=c and status='issued') or coalesce(b->>'type','') not in ('Nota de crédito','Nota de débito','Baja') or length(note)<3 then raise exception 'Revisa el documento o el motivo'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b);
 elsif a='resolved' and own then
    if length(note)<3 then raise exception 'Falta constancia externa'; end if;
    update vf_records set state='resolved', data=data||jsonb_build_object('evidence',note) where tenant=c and kind='adjustment' and id=rid and state='active';
    if not found then raise exception 'Solicitud no disponible'; end if;
 elsif a='batch' and has_perm(c,'registrar_compras') then
    if jsonb_typeof(b->'items') is distinct from 'array' or jsonb_array_length(b->'items') not between 1 and 200 then raise exception 'Selecciona variantes'; end if;
    select name into strict txt from suppliers where id=(b->>'supplier')::uuid and company_id=c;
    for x in select * from jsonb_array_elements(b->'items') order by value->>'id' loop
      if coalesce((x->>'cost')::numeric,0)<=0 or coalesce((x->>'qty')::int,0)<=0 then raise exception 'Revisa importes'; end if;
      perform record_garment_purchase(c,(b->>'supplier')::uuid,txt,'piso',(x->>'id')::uuid,null,(x->>'qty')::int,(x->>'cost')::numeric,method,note,nm,dt,null,null,0,null);
    end loop;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Vale','Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Vale','Plin','Tarjeta') then
      voucher:=gen_random_uuid();
      update vf_records set data=data||jsonb_build_object('method',method) where tenant=c and kind='flow' and data->>'tx'=outp->>'transaction_id';
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
      if method='Vale' then
      insert into vf_records(id,tenant,actor,kind,data) values(voucher,c,u,'voucher',jsonb_build_object('balance',outp->'refund','origin',rid));
      outp:=outp||jsonb_build_object('voucher',voucher);
      end if;
    end if;
    insert into vf_records(tenant,actor,kind,data)
      select c,u,'adjustment',jsonb_build_object('id',d.id,'amount',outp->'refund','note',coalesce(nullif(note,''),'Devolución de cliente'),'type','Revisar devolución','return',outp->'transaction_id')
      from electronic_documents d where d.company_id=c and d.status='issued' and d.environment='produccion' and rid=any(d.source_ids);
    select * into row1 from vf_records where tenant=c and kind='ticket' and data->'ids' @> jsonb_build_array(rid);
    if found and row1.data->>'customer' is not null then
      select coalesce(sum(total),0) into val from transactions where company_id=c and ref_transaction_id::text in(select jsonb_array_elements_text(row1.data->'ids')) and type='devolucion_cliente';
      n:=floor(greatest(0,(row1.data->>'total')::numeric-val)/10);
      update vf_records set data=data||jsonb_build_object('points',(data->>'points')::numeric+n-(row1.data->>'points')::numeric)
        where tenant=c and kind='customer' and id=(row1.data->>'customer')::uuid;
      update vf_records set data=data||jsonb_build_object('points',n) where id=row1.id;
    end if;
 elsif a='sale' and sell then
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    if exists(select 1 from products p join (select (z->>'id')::uuid pid2,sum((z->>'units')::numeric) units from jsonb_array_elements(quote1->'lines') z group by 1) l on p.id=l.pid2 where p.company_id=c and p.stock<l.units) then raise exception 'Stock insuficiente'; end if;
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if (row1.data->>'customer')::uuid is distinct from customer or not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al cliente o al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:=coalesce(nullif(trim(b->>'client'),''),'Cliente');
    if customer is not null then
      select data->>'name',(data->>'points')::numeric into strict txt,n from vf_records where tenant=c and kind='customer' and id=customer for update;
      if b->>'redeem'='true' then
        if n<100 then raise exception 'Saldo de puntos insuficiente'; end if;
        paid:=paid+10;
      end if;
      update vf_records set data=data||jsonb_build_object('points',n+floor(val/10)-case when b->>'redeem'='true' then 100 else 0 end) where id=customer;
    end if;
    if paid>val then raise exception 'Los adelantos y puntos superan el total'; end if;
    voucher:=nullif(trim(b->>'voucher'),'')::uuid;
    if voucher is not null then
      select (data->>'balance')::numeric into strict bal from vf_records where tenant=c and kind='voucher' and state='active' and id=voucher for update;
      if bal is distinct from (b->>'voucherBalance')::numeric then raise exception 'Vuelve a verificar el vale'; end if;
      n:=least(bal,val-paid);
      paid:=paid+n;
      update vf_records set data=data||jsonb_build_object('balance',bal-n),state=case when bal=n then 'used' else 'active' end where id=voucher;
    end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
      insert into vf_records(tenant,actor,kind,data) values(c,u,'flow',jsonb_build_object('shift',sid,'type','Venta','amount',n,'method',key1,'note',txt,'ticket',p_request));
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        promotion_name=quote1->>'promo',note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    perform assign_receipt_number(c,'transaction',array(select jsonb_array_elements_text(txids)::uuid),nm);
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('customer',customer,'total',val,'points',floor(val/10),'voucher',voucher,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $$;
revoke all on function public.vf_ops(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.vf_ops(uuid,text,jsonb,uuid) to authenticated;


-- 0045_simplificar.sql
-- VestiFlow 2.6. Aplicar una vez después de 0044.

drop trigger vf_stock_event on public.transactions;
drop function public.vf_stock_event();
revoke execute on function public.assign_receipt_number(uuid,text,uuid[],text), public.get_einvoice_public(uuid) from authenticated, anon, public;
revoke select on public.electronic_documents from authenticated, anon, public;
-- Las reservas antiguas conservan su referencia, sin exponer la ficha al punto de venta.
update public.vf_records h set data=h.data||jsonb_build_object('reference',coalesce(nullif(trim(c.data->>'name'),''),'Reserva '||left(h.id::text,8)))
from public.vf_records c where h.kind='hold' and c.kind='customer' and c.tenant=h.tenant and h.data->>'customer'=c.id::text;
update public.vf_records set state='paused' where kind='promo' and state='active' and (data->>'birth'='yes' or coalesce(data->>'perCustomer','') not in ('','0'));
create or replace function public.vf_price(c uuid, b jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare item jsonb; prod products%rowtype; pres jsonb; q numeric; price numeric; mult numeric;
 lines jsonb:='[]'; gross numeric:=0; best numeric:=0; campaign uuid; disc numeric; title text:=''; rule record; r jsonb;
 eligible numeric; n numeric; cheap numeric; val numeric; line jsonb; picked jsonb:='[]'; ids jsonb;
 remaining numeric; net numeric; share numeric; result jsonb:='[]'; localtimepe timestamp:=now() at time zone 'America/Lima';
begin
 if jsonb_typeof(b->'cart') is distinct from 'array' or jsonb_array_length(b->'cart') not between 1 and 200 then raise exception 'Carrito inválido'; end if;
 for item in select * from jsonb_array_elements(b->'cart') loop
   select * into strict prod from products where company_id=c and id=(item->>'id')::uuid;
   q:=(item->>'qty')::numeric;
   if prod.unit_type='peso' and round(q,3)<>q then raise exception 'Usa hasta tres decimales'; end if;
   if q is null or q<=0 or q>1000000 or round(q,3)<>q or (prod.unit_type is distinct from 'peso' and q<>trunc(q)) then raise exception 'Cantidad inválida'; end if;
   select x into pres from jsonb_array_elements(coalesce(prod.presentations,'[]')) x where x->>'id'=item->>'presentationId' limit 1;
   mult:=case when item->>'presentationId'='legacy_pack' then greatest(prod.pack_qty,1) else coalesce((pres->>'multiplier')::numeric,1) end;
   price:=case when item->>'presentationId'='legacy_pack' then prod.price*mult else coalesce((pres->>'price')::numeric,prod.price) end;
   if price<=0 or mult<=0 then raise exception 'Revisa presentación y precio'; end if;
   gross:=gross+round(price*q,2);
   lines:=lines||jsonb_build_array(jsonb_build_object('id',prod.id,'name',prod.name,'sku',prod.sku,'qty',q,'presentationId',item->>'presentationId','units',q*mult,
    'price',price,'gross',round(price*q,2),'category',prod.category,'brand',prod.brand,'size',prod.size,'color',prod.color,'idx',jsonb_array_length(lines)));
 end loop;
 if gross<=0 then raise exception 'Total inválido'; end if;
 for rule in select * from vf_records where tenant=c and kind='promo' and state='active' order by created loop
   r:=rule.data;
   if r->>'birth'='yes' or coalesce(r->>'perCustomer','') not in ('','0') then continue; end if;
   if nullif(r->>'startHour','') is not null and localtimepe::time < (r->>'startHour')::time then continue; end if;
   if nullif(r->>'endHour','') is not null and localtimepe::time > (r->>'endHour')::time then continue; end if;
   if coalesce(nullif(r->>'limit','')::int,0)>0 and
     (select count(*) from vf_records where tenant=c and kind='ticket' and data->>'campaign'=rule.id::text)>=(r->>'limit')::int then continue; end if;
   if localtimepe::date not between (r->>'start')::date and (r->>'end')::date or gross<(r->>'minimum')::numeric
     or (coalesce(r->>'code','')<>'' and upper(trim(coalesce(b->>'coupon','')))<>r->>'code') then continue; end if;
   select sum((x->>'gross')::numeric),sum((x->>'qty')::numeric),min((x->>'price')::numeric),jsonb_agg(x->'idx')
    into eligible,n,cheap,ids from jsonb_array_elements(lines) x
    where (coalesce(r->>'product','')='' or x->>'id' in (r->>'product',r->>'second'))
    and (coalesce(r->>'category','')='' or x->>'category'=r->>'category')
    and (coalesce(r->>'brand','')='' or x->>'brand'=r->>'brand')
    and (coalesce(r->>'size','')='' or x->>'size'=r->>'size')
    and (coalesce(r->>'color','')='' or x->>'color'=r->>'color')
    and (nullif(r->>'idle','') is null or (
      exists(select 1 from products where company_id=c and id=(x->>'id')::uuid and created_at::date<=localtimepe::date-(r->>'idle')::int)
      and not exists(select 1 from transactions where company_id=c and product_id=(x->>'id')::uuid and type='venta' and date>localtimepe::date-(r->>'idle')::int)
    ));
   if n is null or n<(r->>'qty')::numeric then continue; end if;
   val:=(r->>'value')::numeric;
   disc:=case r->>'mode'
    when 'percent' then eligible*val/100 when 'fixed' then val
    when '2x1' then floor(n/2)*cheap when '3x2' then floor(n/3)*cheap
    when 'second' then floor(n/2)*cheap*val/100
    when 'wholesale' then eligible-val*n
    when 'bundle' then case when n=(r->>'qty')::numeric then eligible-val else 0 end
    when 'combo' then case when n=2 and (select count(distinct x->>'id') from jsonb_array_elements(lines) x where ids @> jsonb_build_array(x->'idx'))=2 then eligible-val else 0 end
    else 0 end;
   disc:=round(disc,2);
   if nullif(r->>'margin','') is not null and exists(
      select 1 from jsonb_array_elements(lines) z join products pr on pr.id=(z->>'id')::uuid
      where pr.company_id=c and ids @> jsonb_build_array(z->'idx')
      and (pr.cost<=0 or (z->>'units')::numeric*pr.cost >
        trunc((z->>'gross')::numeric*(1-disc/eligible),2)*(1-(r->>'margin')::numeric/100))
    ) then continue; end if;
   if disc>best and disc<eligible then best:=disc; title:=r->>'name'; picked:=ids;campaign:=rule.id; end if;
 end loop;
 val:=coalesce((b->>'manual')::numeric,0);
 if val<0 or val>90 or (val>0 and not is_owner(c)) then raise exception 'Descuento superior a tu límite autorizado'; end if;
 if round(gross*val/100,2)>best then
   best:=round(gross*val/100,2);title:='Manual';campaign:=null;select jsonb_agg(x->'idx') into picked from jsonb_array_elements(lines) x;
 end if;
 select sum((x->>'gross')::numeric) into remaining from jsonb_array_elements(lines) x where picked @> jsonb_build_array(x->'idx');
 disc:=best;
 for line in select * from jsonb_array_elements(lines) loop
   net:=(line->>'gross')::numeric;share:=0;
   if picked @> jsonb_build_array(line->'idx') then
     share:=round(disc*net/remaining,2);disc:=disc-share;remaining:=remaining-net;
   end if;
   if net-share<=0 then raise exception 'El precio neto debe ser positivo'; end if;
   result:=result||jsonb_build_array(line||jsonb_build_object('total',net-share,'discount',share));
 end loop;
 return jsonb_build_object('lines',result,'gross',gross,'discount',best,'total',gross-best,'promo',title,'campaign',campaign);
end $$;
create or replace function public.vf_ops(p_company uuid,p_action text,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 adm boolean:=exists(select 1 from platform_admins where user_id=u);
 nm text; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; voucher uuid; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','voucher','quote','promo','toggle','hold','deposit','cancel','sale','return')
   then raise exception 'Operación no disponible'; end if;
 if b ?| array['customer','redeem','points','perCustomer','birth'] then raise exception 'Actualiza la aplicación antes de continuar'; end if;
 if a='admin' and adm then
   return jsonb_build_object('companies',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from
    (select co.id,co.name,s.status,s.paid_until,s.trial_ends_at,
       (select count(*) from users where company_id=co.id and active) as users,
       (select count(*) from subscription_payments where company_id=co.id and status in ('unknown','refund_failed','charged')) as review
     from companies co left join subscriptions s on s.company_id=co.id order by co.name) t),
    'incidents',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select source,level,release,count,last_seen from app_errors order by last_seen desc limit 50)t),
    'usage',(select count(*) from products),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t));
 end if;
 if a='read' then

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'records',(
    select coalesce(jsonb_agg((to_jsonb(v)-'data')||jsonb_build_object('data',v.data-'customer') order by created desc),'[]') from vf_records v where tenant=c and (
     (kind='promo' and (own or sell) and coalesce(data->>'birth','')<>'yes' and coalesce(data->>'perCustomer','') in ('','0'))
     or (kind='hold' and (own or sell)) or (kind='voucher' and own)
    )));
 end if;
 if a='voucher' and sell then
   select (data->>'balance')::numeric into bal from vf_records where id=rid and tenant=c and kind='voucher' and state='active';
   if not found then raise exception 'Vale no disponible'; end if;
   return jsonb_build_object('balance',bal);
 end if;
 if a='quote' and sell then return vf_price(c,b); end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a='hold' and sell then
    qty:=(b->>'qty')::numeric;pid:=(b->>'product')::uuid;
    select stock into strict n from products where id=pid and company_id=c for update;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true)
      or length(trim(coalesce(b->>'reference',''))) not between 2 and 80 then raise exception 'Revisa referencia, cantidad y vencimiento'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||'{"paid":0}'::jsonb);
 elsif a in ('deposit','cancel') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a='deposit' then
      select price*(row1.data->>'qty')::numeric into strict n from products where id=(row1.data->>'product')::uuid and company_id=c;
      if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo'; end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Vale','Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Vale','Plin','Tarjeta') then
      voucher:=gen_random_uuid();
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
      if method='Vale' then
      insert into vf_records(id,tenant,actor,kind,data) values(voucher,c,u,'voucher',jsonb_build_object('balance',outp->'refund','origin',rid));
      outp:=outp||jsonb_build_object('voucher',voucher);
      end if;
    end if;
 elsif a='sale' and sell then
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    if exists(select 1 from products p join (select (z->>'id')::uuid pid2,sum((z->>'units')::numeric) units from jsonb_array_elements(quote1->'lines') z group by 1) l on p.id=l.pid2 where p.company_id=c and p.stock<l.units) then raise exception 'Stock insuficiente'; end if;
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:='Venta directa';
    if paid>val then raise exception 'Los adelantos superan el total'; end if;
    voucher:=nullif(trim(b->>'voucher'),'')::uuid;
    if voucher is not null then
      select (data->>'balance')::numeric into strict bal from vf_records where tenant=c and kind='voucher' and state='active' and id=voucher for update;
      if bal is distinct from (b->>'voucherBalance')::numeric then raise exception 'Vuelve a verificar el vale'; end if;
      n:=least(bal,val-paid);
      paid:=paid+n;
      update vf_records set data=data||jsonb_build_object('balance',bal-n),state=case when bal=n then 'used' else 'active' end where id=voucher;
    end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        promotion_name=quote1->>'promo',note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'voucher',voucher,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $$;
revoke all on function public.vf_ops(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.vf_ops(uuid,text,jsonb,uuid) to authenticated;


-- 0046_caja_movimientos.sql
-- VestiFlow 2.7. Aplicar una vez después de 0045.

create unique index vf_turno_abierto on public.vf_records(tenant,actor) where kind='turno' and state='active';
create index vf_cobro_turno on public.vf_records(tenant,(data->>'turno')) where kind='cobro';
create function public.caja_operar(p_empresa uuid,p_accion text,p_turno uuid default null,p_monto numeric default null,
 p_motivo text default '',p_solicitud uuid default null,p_pagina integer default 0)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_empresa; u uuid:=auth.uid(); a text:=p_accion; owner_ok boolean:=coalesce(is_owner(c),false);
 t vf_records; prev vf_log; r jsonb; d jsonb; expected numeric; name1 text;
 payload jsonb:=jsonb_build_object('id',p_turno,'amount',p_monto,'reason',p_motivo);
begin
 if u is null or is_same_company(c) is not true or is_subscription_active(c) is not true or has_perm(c,'registrar_ventas') is not true then raise exception 'Sin permiso de caja'; end if;
 if a='estado' then
  select id into p_turno from vf_records where tenant=c and actor=u and kind='turno' and state='active';
  return jsonb_build_object('id',p_turno);
 end if;
 if a in ('historial','abiertos') then
  if not owner_ok then raise exception 'Solo el titular puede consultar otras cajas'; end if;
  select coalesce(jsonb_agg(h.item order by h.fecha desc,h.id),'[]') into r from (
   select data||jsonb_build_object('id',id) item,coalesce((data->>'cierre')::timestamptz,created) fecha,id
   from vf_records where tenant=c and kind='turno' and
    ((a='abiertos' and actor<>u and state='active') or (a='historial' and state='closed'))
   order by fecha desc,id limit 20 offset greatest(0,p_pagina::bigint)*20
  ) h;
  return r;
 end if;
 if p_solicitud is null or a is null or a not in ('abrir','cerrar','ingreso','retiro') or p_monto is null or p_monto not between 0 and 999999999999.99 or p_monto<>round(p_monto,2) then raise exception 'Operación o monto inválido'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_solicitud;
 if found then
  if prev.actor<>u or prev.action<>'caja_'||a or prev.payload<>payload then raise exception 'La solicitud ya se usó con otros datos'; end if;
  return prev.result;
 end if;
 if a='abrir' then
  select name into strict name1 from users where id=u and company_id=c;
  if exists(select 1 from vf_records where tenant=c and actor=u and kind='turno' and state='active') then raise exception 'Ya tienes un turno abierto'; end if;
  insert into vf_records(tenant,kind,actor,data) values(c,'turno',u,jsonb_build_object('nombre',name1,'inicial',p_monto,'apertura',clock_timestamp())) returning id into p_turno;
  r:=jsonb_build_object('id',p_turno);
 else
  select * into t from vf_records where tenant=c and id=p_turno and kind='turno' and state='active' for update;
  if not found or (t.actor<>u and not (a='cerrar' and owner_ok)) then raise exception 'Turno cerrado o no disponible'; end if;
  if a='cerrar' then
   select jsonb_build_object('efectivo',coalesce(sum((data->>'Efectivo')::numeric),0),
    'digital',coalesce(sum((data->>'Yape')::numeric),0)+coalesce(sum((data->>'Plin')::numeric),0),
    'transferencia',coalesce(sum((data->>'Transferencia')::numeric),0),
    'tarjeta',coalesce(sum((data->>'Tarjeta')::numeric),0),
    'ingresos',coalesce(sum((data->>'ingreso')::numeric),0),
    'retiros',coalesce(sum((data->>'retiro')::numeric),0))
   into d from vf_records where tenant=c and kind='cobro' and data->>'turno'=p_turno::text;
   expected:=(t.data->>'inicial')::numeric+(d->>'efectivo')::numeric+(d->>'ingresos')::numeric-(d->>'retiros')::numeric;
   r:=t.data||d||jsonb_build_object('id',p_turno,'cierre',clock_timestamp(),'cerrado_por',u,'declarado',p_monto,'esperado',expected,'diferencia',p_monto-expected);
   update vf_records set state='closed',data=r where id=t.id;
  else
   if p_monto<=0 or length(trim(coalesce(p_motivo,''))) not between 1 and 180 then raise exception 'Indica monto y motivo'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',jsonb_build_object('turno',p_turno,a,p_monto,'motivo',p_motivo));
   r:=jsonb_build_object('id',p_turno);
  end if;
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_solicitud,u,'caja_'||a,payload,r);
 return r;
end $$;
revoke all on function public.caja_operar(uuid,text,uuid,numeric,text,uuid,integer) from public,anon;
grant execute on function public.caja_operar(uuid,text,uuid,numeric,text,uuid,integer) to authenticated;
create or replace function public.vf_ops(p_company uuid,p_action text,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 adm boolean:=exists(select 1 from platform_admins where user_id=u);
 sid uuid; movement jsonb; nm text; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; voucher uuid; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','voucher','quote','promo','toggle','hold','deposit','cancel','sale','return')
   then raise exception 'Operación no disponible'; end if;
 if b ?| array['customer','redeem','points','perCustomer','birth'] then raise exception 'Actualiza la aplicación antes de continuar'; end if;
 if a='admin' and adm then
   return jsonb_build_object('companies',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from
    (select co.id,co.name,s.status,s.paid_until,s.trial_ends_at,
       (select count(*) from users where company_id=co.id and active) as users,
       (select count(*) from subscription_payments where company_id=co.id and status in ('unknown','refund_failed','charged')) as review
     from companies co left join subscriptions s on s.company_id=co.id order by co.name) t),
    'incidents',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select source,level,release,count,last_seen from app_errors order by last_seen desc limit 50)t),
    'usage',(select count(*) from products),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t));
 end if;
 if a='read' then

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'records',(
    select coalesce(jsonb_agg((to_jsonb(v)-'data')||jsonb_build_object('data',v.data-'customer') order by created desc),'[]') from vf_records v where tenant=c and (
     (kind='promo' and (own or sell) and coalesce(data->>'birth','')<>'yes' and coalesce(data->>'perCustomer','') in ('','0'))
     or (kind='hold' and (own or sell)) or (kind='voucher' and own)
    )));
 end if;
 if a='voucher' and sell then
   select (data->>'balance')::numeric into bal from vf_records where id=rid and tenant=c and kind='voucher' and state='active';
   if not found then raise exception 'Vale no disponible'; end if;
   return jsonb_build_object('balance',bal);
 end if;
 if a='quote' and sell then return vf_price(c,b); end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 if a in ('sale','return','deposit','cancel') then
    select id into sid from vf_records where tenant=c and kind='turno' and state='active' and actor=u for update;
    if a='sale' and (sid is null or sid::text is distinct from b->>'turno') then raise exception 'Abre un turno para confirmar la venta.'; end if;
 end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a='hold' and sell then
    qty:=(b->>'qty')::numeric;pid:=(b->>'product')::uuid;
    select stock into strict n from products where id=pid and company_id=c for update;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true)
      or length(trim(coalesce(b->>'reference',''))) not between 2 and 80 then raise exception 'Revisa referencia, cantidad y vencimiento'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||'{"paid":0}'::jsonb);
 elsif a in ('deposit','cancel') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a='deposit' then
      select price*(row1.data->>'qty')::numeric into strict n from products where id=(row1.data->>'product')::uuid and company_id=c;
      if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo'; end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Vale','Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Vale','Plin','Tarjeta') then
      voucher:=gen_random_uuid();
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
      if method='Vale' then
      insert into vf_records(id,tenant,actor,kind,data) values(voucher,c,u,'voucher',jsonb_build_object('balance',outp->'refund','origin',rid));
      outp:=outp||jsonb_build_object('voucher',voucher);
      end if;
    end if;
 elsif a='sale' and sell then
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    if exists(select 1 from products p join (select (z->>'id')::uuid pid2,sum((z->>'units')::numeric) units from jsonb_array_elements(quote1->'lines') z group by 1) l on p.id=l.pid2 where p.company_id=c and p.stock<l.units) then raise exception 'Stock insuficiente'; end if;
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:='Venta directa';
    if paid>val then raise exception 'Los adelantos superan el total'; end if;
    voucher:=nullif(trim(b->>'voucher'),'')::uuid;
    if voucher is not null then
      select (data->>'balance')::numeric into strict bal from vf_records where tenant=c and kind='voucher' and state='active' and id=voucher for update;
      if bal is distinct from (b->>'voucherBalance')::numeric then raise exception 'Vuelve a verificar el vale'; end if;
      n:=least(bal,val-paid);
      paid:=paid+n;
      update vf_records set data=data||jsonb_build_object('balance',bal-n),state=case when bal=n then 'used' else 'active' end where id=voucher;
    end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        promotion_name=quote1->>'promo',note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'voucher',voucher,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 if a='sale' then movement:=split-'Saldo aplicado';
 elsif a='return' and method<>'Vale' then
    if method not in ('Efectivo','Transferencia','Yape','Plin','Tarjeta') then raise exception 'Medio de devolución inválido'; end if;
    movement:=jsonb_build_object(method,-(outp->>'refund')::numeric);
 elsif a in ('deposit','cancel') and amt<>0 then
    movement:=jsonb_build_object(case when a='deposit' then 'ingreso' else 'retiro' end,abs(amt));
 end if;
 if movement is not null then
   if sid is null then raise exception 'Abre tu turno en Movimientos para registrar el pago o reembolso.'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',movement||jsonb_build_object('turno',sid,'operacion',a,'solicitud',p_request));
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $$;
revoke all on function public.vf_ops(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.vf_ops(uuid,text,jsonb,uuid) to authenticated;


-- 0047_prueba_anticipada.sql
-- VestiFlow 2.8. Conserva los días de prueba al aplicar un pago confirmado.

create or replace function public.apply_subscription_payment(
  p_company      uuid,
  p_gateway      text,
  p_charge_id    text,
  p_amount_cents integer,
  p_currency     text,
  p_days         integer,
  p_payment_id   uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_pay  public.subscription_payments;
  v_sub  public.subscriptions;
  v_base timestamptz := now();
  v_new  timestamptz;
begin
  if p_days is null or p_days < 1 or p_days > 366 then
    raise exception 'Días de suscripción inválidos.' using errcode = '22023';
  end if;
  if p_charge_id is null or btrim(p_charge_id) = '' then
    raise exception 'charge_id es obligatorio.' using errcode = '22023';
  end if;
  if p_gateway is distinct from 'culqi' then
    raise exception 'Pasarela desconocida.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.companies where id = p_company) then
    raise exception 'La empresa no existe.' using errcode = 'P0002';
  end if;

  -- Serializa TODO lo de facturación de esta empresa (cubre también el caso de
  -- empresa sin fila en subscriptions, donde un FOR UPDATE no tendría qué bloquear).
  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_company::text, 0));

  -- Fila del libro de pagos
  if p_payment_id is not null then
    select * into v_pay from public.subscription_payments where id = p_payment_id for update;
    if not found or v_pay.company_id <> p_company or v_pay.gateway <> p_gateway then
      raise exception 'El pago no existe o no coincide con la empresa.' using errcode = 'P0002';
    end if;
  else
    insert into public.subscription_payments (company_id, gateway, charge_id, amount_cents, currency_code, status)
    values (p_company, p_gateway, p_charge_id, p_amount_cents, p_currency, 'charged')
    on conflict (gateway, charge_id) where charge_id is not null do nothing;
    select * into v_pay from public.subscription_payments
      where gateway = p_gateway and charge_id = p_charge_id for update;
    if v_pay.company_id <> p_company then
      raise exception 'Ese cobro ya pertenece a otra empresa.' using errcode = '42501';
    end if;
  end if;

  -- Idempotencia: el mismo cobro nunca extiende dos veces.
  if v_pay.status = 'applied' then
    return jsonb_build_object('paid_until', v_pay.paid_until_after, 'already_applied', true);
  end if;
  if v_pay.status = 'refunded' then
    raise exception 'Ese cobro fue reembolsado y no puede activar la suscripción.' using errcode = '42501';
  end if;

  -- Suma sobre lo que reste (si sigue vigente); si venció, desde ahora.
  select * into v_sub from public.subscriptions where company_id = p_company for update;
  if found and v_sub.status = 'active' and v_sub.paid_until is not null and v_sub.paid_until > v_base then
    v_base := v_sub.paid_until;
  elsif v_sub.status = 'trial' and v_sub.trial_ends_at > v_base then
    v_base := v_sub.trial_ends_at;
  end if;
  v_new := v_base + make_interval(days => p_days);

  insert into public.subscriptions
    (company_id, status, plan, paid_until, last_payment_at, last_charge_id, payment_gateway, currency_code, updated_at)
  values
    (p_company, 'active', 'monthly', v_new, now(), p_charge_id, p_gateway, p_currency, now())
  on conflict (company_id) do update set
    status          = 'active',
    plan            = 'monthly',
    paid_until      = excluded.paid_until,
    last_payment_at = excluded.last_payment_at,
    last_charge_id  = excluded.last_charge_id,
    payment_gateway = excluded.payment_gateway,
    currency_code   = excluded.currency_code,
    updated_at      = now();

  update public.subscription_payments set
    status           = 'applied',
    charge_id        = p_charge_id,
    amount_cents     = coalesce(amount_cents, p_amount_cents),
    currency_code    = coalesce(currency_code, p_currency),
    paid_until_after = v_new,
    error            = null,
    updated_at       = now()
  where id = v_pay.id;

  insert into public.subscription_audit (company_id, action, actor_user_id, details)
  values (p_company, 'payment_applied', null, jsonb_build_object(
    'payment_id', v_pay.id, 'gateway', p_gateway, 'charge_id', p_charge_id,
    'days', p_days, 'paid_until_before', v_sub.paid_until, 'paid_until_after', v_new));

  return jsonb_build_object('paid_until', v_new, 'already_applied', false);
end;
$$;

revoke all on function public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid) from public, anon, authenticated;
grant execute on function public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid) to service_role;


-- 0048_facturacion.sql

-- ─────────────────────────────────────────────────────────────────────────────
-- 0042_einvoice_sunat.sql
-- Facturación electrónica SUNAT (boletas 03 y facturas 01) vía proveedor REST
-- (APIsPERU, plan gratuito de 200 comprobantes/mes; ver api/sunat.js).
--
--   vf_einvoice_settings    → configuración por empresa (incluye el token del
--                          proveedor: SOLO backend, deny-all para clientes).
--   vf_einvoice_counters    → correlativo por (empresa, serie), atómico.
--   vf_electronic_documents → libro de comprobantes emitidos (el Dueño lo lee;
--                          solo el backend escribe).
-- Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.vf_einvoice_settings (
  company_id      uuid primary key references public.companies(id) on delete cascade,
  enabled         boolean not null default false,
  provider        text    not null default 'apisperu' check (provider in ('apisperu')),
  environment     text    not null default 'beta'     check (environment in ('beta','produccion')),
  api_token       text,
  ruc             text    check (ruc is null or ruc ~ '^[0-9]{11}$'),
  razon_social    text    check (razon_social is null or char_length(razon_social) <= 200),
  nombre_comercial text   check (nombre_comercial is null or char_length(nombre_comercial) <= 200),
  direccion       text    check (direccion is null or char_length(direccion) <= 250),
  ubigeo          text    check (ubigeo is null or ubigeo ~ '^[0-9]{6}$'),
  departamento    text,
  provincia       text,
  distrito        text,
  serie_boleta    text    not null default 'B001' check (serie_boleta  ~ '^B[A-Z0-9]{3}$'),
  serie_factura   text    not null default 'F001' check (serie_factura ~ '^F[A-Z0-9]{3}$'),
  igv_included    boolean not null default true,
  updated_at      timestamptz not null default now()
);

create table if not exists public.vf_einvoice_counters (
  company_id  uuid not null references public.companies(id) on delete cascade,
  serie       text not null,
  last_number integer not null default 0 check (last_number >= 0),
  primary key (company_id, serie)
);

create table if not exists public.vf_electronic_documents (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id) on delete cascade,
  sale_key        uuid not null,                 -- primera transacción de la venta: idempotencia
  transaction_ids uuid[] not null default '{}',
  tipo_doc        text not null check (tipo_doc in ('01','03')),
  serie           text not null,
  correlativo     integer not null check (correlativo > 0),
  status          text not null default 'pending' check (status in ('pending','accepted','rejected','error')),
  environment     text not null default 'beta',
  client_tipo_doc text,
  client_num_doc  text,
  client_name     text,
  total           numeric not null default 0,
  igv             numeric not null default 0,
  sunat_code      text,
  sunat_message   text,
  hash            text,
  error           text,
  payload         jsonb,                          -- JSON enviado (permite regenerar el PDF)
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (company_id, serie, correlativo),
  unique (company_id, sale_key)
);
create index if not exists vf_electronic_documents_company_created_idx
  on public.vf_electronic_documents (company_id, created_at desc);

alter table public.vf_einvoice_settings    enable row level security;
alter table public.vf_einvoice_counters    enable row level security;
alter table public.vf_electronic_documents enable row level security;

-- Solo backend (service_role ignora RLS): se declara la intención explícita.
drop policy if exists deny_all_client_access on public.vf_einvoice_settings;
create policy deny_all_client_access on public.vf_einvoice_settings
  as restrictive for all to anon, authenticated using (false) with check (false);
drop policy if exists deny_all_client_access on public.vf_einvoice_counters;
create policy deny_all_client_access on public.vf_einvoice_counters
  as restrictive for all to anon, authenticated using (false) with check (false);

-- El Dueño lee su libro de comprobantes; nadie del navegador escribe.
revoke all on public.vf_electronic_documents from anon, authenticated;
grant select on public.vf_electronic_documents to authenticated;
drop policy if exists vf_electronic_documents_select on public.vf_electronic_documents;
create policy vf_electronic_documents_select on public.vf_electronic_documents
  for select to authenticated using (public.is_owner(company_id));

-- Correlativo atómico por serie (solo backend).
create or replace function public.vf_next_einvoice_number(p_company uuid, p_serie text)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v integer;
begin
  insert into public.vf_einvoice_counters as c (company_id, serie, last_number)
  values (p_company, p_serie, 1)
  on conflict (company_id, serie) do update set last_number = c.last_number + 1
  returning last_number into v;
  return v;
end;
$$;
revoke all on function public.vf_next_einvoice_number(uuid, text) from public, anon, authenticated;
grant execute on function public.vf_next_einvoice_number(uuid, text) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 0043_einvoice_direct_sunat.sql
-- Emisor propio: la empresa firma con su certificado digital y envía directo a SUNAT
-- (proveedor 'sunat'), sin intermediarios ni costo por comprobante.
-- Credenciales (clave SOL y certificado .pfx + su contraseña) se guardan CIFRADAS con
-- AES-256-GCM desde el backend (clave maestra EINVOICE_ENCRYPTION_KEY); la tabla sigue
-- siendo deny-all para el navegador. Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.vf_einvoice_settings drop constraint if exists vf_einvoice_settings_provider_check;
alter table public.vf_einvoice_settings
  add constraint vf_einvoice_settings_provider_check check (provider in ('apisperu', 'sunat'));

alter table public.vf_einvoice_settings
  add column if not exists sol_user        text check (sol_user is null or sol_user ~ '^[A-Z0-9]{1,20}$'),
  add column if not exists sol_pass_enc    text,
  add column if not exists cert_pfx_enc    text,
  add column if not exists cert_pass_enc   text,
  add column if not exists cert_subject    text,
  add column if not exists cert_expires_at timestamptz;

-- Qué emisor generó cada comprobante (para reimprimir con el mismo) y los archivos conservados.
alter table public.vf_electronic_documents
  add column if not exists provider   text not null default 'apisperu' check (provider in ('apisperu', 'sunat')),
  add column if not exists xml_signed text,
  add column if not exists cdr_xml    text;

-- ─────────────────────────────────────────────────────────────────────────────
-- 0044_einvoice_notes_voids.sql
-- Notas de crédito (07) y débito (08), comunicaciones de baja (RA) y resúmenes diarios (RC)
-- en el mismo libro vf_electronic_documents. Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.vf_electronic_documents drop constraint if exists vf_electronic_documents_tipo_doc_check;
alter table public.vf_electronic_documents
  add constraint vf_electronic_documents_tipo_doc_check check (tipo_doc in ('01','03','07','08','RA','RC'));

alter table public.vf_electronic_documents drop constraint if exists vf_electronic_documents_status_check;
alter table public.vf_electronic_documents
  add constraint vf_electronic_documents_status_check check (status in ('pending','accepted','rejected','error','voided'));

alter table public.vf_electronic_documents
  add column if not exists ref_document_id uuid references public.vf_electronic_documents(id) on delete set null,
  add column if not exists ref_number      text,   -- número del comprobante que modifica/da de baja (ej. F001-12)
  add column if not exists reason_code     text,   -- catálogo 09/10 de SUNAT (notas)
  add column if not exists reason          text,
  add column if not exists ticket          text;   -- ticket de SUNAT (RA/RC) para consultar el resultado

create index if not exists vf_electronic_documents_ref_idx
  on public.vf_electronic_documents (company_id, ref_document_id) where ref_document_id is not null;

-- ─────────────────────────────────────────────────────────────────────────────
-- 0045_einvoice_audit_fixes.sql  (hallazgos de la auditoría de noviembre 2026)
--  1. Índice que cubre la FK ref_document_id (el de 0044 empezaba por company_id).
--  2. Una sola baja/resumen "en trámite o aceptado" por comprobante (evita RA/RC duplicados
--     por doble clic o dos pestañas).
--  3. has_xml / has_cdr generadas: la lista "Comprobantes emitidos" ya no descarga los XML
--     completos solo para saber si existen.
-- Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
create index if not exists vf_electronic_documents_ref_document_id_idx
  on public.vf_electronic_documents (ref_document_id);
drop index if exists public.vf_electronic_documents_ref_idx;

create unique index if not exists vf_electronic_documents_one_open_void
  on public.vf_electronic_documents (ref_document_id)
  where tipo_doc in ('RA','RC') and status in ('pending','accepted');

alter table public.vf_electronic_documents
  add column if not exists has_xml boolean generated always as (xml_signed is not null) stored,
  add column if not exists has_cdr boolean generated always as (cdr_xml is not null) stored;

-- ─────────────────────────────────────────────────────────────────────────────
-- 0056_einvoice_atomic_numbering.sql                                 (auditoría L-02)
--
-- Antes: vf_next_einvoice_number() subía el contador y, en una llamada aparte, la API insertaba el comprobante.
-- Si el insert fallaba (choque de unicidad, error de red…), el correlativo ya estaba gastado: hueco en la
-- numeración (y las facturas/boletas/notas deben ser consecutivas).
--
-- Ahora vf_create_einvoice_document() numera E inserta en UNA sola transacción: si el insert falla, el
-- contador también se deshace. Devuelve la fila insertada (jsonb). Solo service_role.
-- Las comunicaciones de baja (RA/RC) siguen con vf_next_einvoice_number: su identificador diario no exige
-- consecutividad y su payload necesita el número antes de insertar.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.vf_create_einvoice_document(p_company uuid, p_serie text, p_fields jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_n   integer;
  v_row public.vf_electronic_documents;
  f     jsonb := coalesce(p_fields, '{}'::jsonb);
begin
  v_n := public.vf_next_einvoice_number(p_company, p_serie);

  insert into public.vf_electronic_documents (
    company_id, sale_key, transaction_ids, tipo_doc, serie, correlativo, status, environment, provider,
    created_by, ref_document_id, ref_number, reason_code, reason, payload, total, igv
  ) values (
    p_company,
    (f ->> 'sale_key')::uuid,
    coalesce(array(select jsonb_array_elements_text(f -> 'transaction_ids'))::uuid[], '{}'::uuid[]),
    f ->> 'tipo_doc',
    p_serie,
    v_n,
    coalesce(f ->> 'status', 'pending'),
    coalesce(f ->> 'environment', 'beta'),
    coalesce(f ->> 'provider', 'apisperu'),
    (f ->> 'created_by')::uuid,
    (f ->> 'ref_document_id')::uuid,
    f ->> 'ref_number',
    f ->> 'reason_code',
    f ->> 'reason',
    nullif(f -> 'payload', 'null'::jsonb),
    coalesce((f ->> 'total')::numeric, 0),
    coalesce((f ->> 'igv')::numeric, 0)
  )
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;
revoke all on function public.vf_create_einvoice_document(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.vf_create_einvoice_document(uuid, text, jsonb) to service_role;

alter table public.vf_einvoice_settings enable row level security;
alter table public.vf_einvoice_counters enable row level security;
revoke all on public.vf_einvoice_settings, public.vf_einvoice_counters from public, anon, authenticated;
grant select,insert,update,delete on public.vf_einvoice_settings to service_role;
alter table public.vf_electronic_documents enable row level security;
drop policy if exists documentos_propietario_0084 on public.vf_electronic_documents;
create policy documentos_propietario_0084 on public.vf_electronic_documents
 as restrictive for select to authenticated using (public.is_owner(company_id));



-- Mantiene los datos y permisos de las filas existentes.

alter table public.vf_einvoice_settings drop constraint if exists vf_einvoice_settings_pkey;
alter table public.vf_einvoice_settings add constraint vf_einvoice_settings_pkey
  primary key (company_id,provider,environment);

create unique index if not exists einvoice_one_enabled_per_company
  on public.vf_einvoice_settings(company_id) where enabled;

create or replace function public.vf_einvoice_switch_active() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if new.enabled then
    update public.vf_einvoice_settings set enabled=false, updated_at=clock_timestamp()
      where company_id=new.company_id and enabled
        and (provider,environment) <> (new.provider,new.environment);
  end if;
  return new;
end;
$$;
revoke all on function public.vf_einvoice_switch_active() from public, anon, authenticated;
drop trigger if exists vf_einvoice_switch_active on public.vf_einvoice_settings;
create trigger vf_einvoice_switch_active before insert or update of enabled
  on public.vf_einvoice_settings for each row execute function public.vf_einvoice_switch_active();



alter table public.vf_einvoice_settings
  drop constraint vf_einvoice_settings_provider_check,
  add constraint vf_einvoice_settings_provider_check check (provider in ('apisperu','sunat','facturalibre')),
  add constraint facturalibre_sin_credenciales check (provider <> 'facturalibre' or
    (environment='produccion' and api_token is null and sol_user is null and sol_pass_enc is null and cert_pfx_enc is null and cert_pass_enc is null));
alter table public.vf_electronic_documents
  drop constraint vf_electronic_documents_provider_check,
  add constraint vf_electronic_documents_provider_check check (provider in ('apisperu','sunat','facturalibre'));



revoke all on public.vf_electronic_documents from authenticated,anon,public;
grant select(id,tipo_doc,serie,correlativo,status,total,client_name,ref_number,reason,ticket,
 sunat_message,created_at,provider,has_xml,has_cdr,transaction_ids,company_id) on public.vf_electronic_documents to authenticated;
grant select,insert,update on public.vf_electronic_documents,public.vf_einvoice_counters to service_role;
grant execute on function public.assign_receipt_number(uuid,text,uuid[],text) to authenticated;
grant execute on function public.is_subscription_active(uuid) to service_role;
notify pgrst,'reload schema';


-- 0049_reparar_facturacion.sql

do $vfguard$
begin
 if to_regprocedure('public.vf_ops(uuid,text,jsonb,uuid)') is null
 or to_regprocedure('public.caja_operar(uuid,text,uuid,numeric,text,uuid,integer)') is null
 or to_regprocedure('public.apply_subscription_payment(uuid,text,text,integer,text,integer,uuid)') is null then
   raise exception 'Comprueba el proyecto VestiFlow y las migraciones hasta 0047 antes de continuar.';
 end if;
end $vfguard$;
-- ═══════════════════════════════════════════════════════════════════════════
-- 0031_shared_rate_limits.sql
--
-- HALLAZGO MEDIO (auditoría): api/_rateLimit.js guardaba los contadores en un
-- Map en memoria. En Vercel cada instancia serverless tiene SU PROPIO Map:
--   • el límite real se multiplica por el número de instancias activas y se
--     reinicia en cada arranque en frío (un atacante lo evade repitiendo);
--   • las claves nunca se purgaban: una IP distinta por petición hacía crecer
--     la memoria sin límite.
--
-- CORRECCIÓN: contador COMPARTIDO en Postgres, atómico, de ventana fija.
--   rate_limit_hit(clave, máximo, ventana_en_segundos) → jsonb
--     { limited: bool, remaining: int, retry_after: int }
-- Una sola sentencia INSERT … ON CONFLICT DO UPDATE incrementa bajo el lock de
-- la fila: N peticiones simultáneas desde N instancias cuentan exactamente N.
-- Se limpia sola (borrado oportunista de filas con más de 1 día), sin pg_cron.
--
-- Solo service_role (los endpoints /api) puede ejecutarla; la tabla no es
-- accesible desde el cliente. La clave llega ya hasheada desde la API (no se
-- guardan IPs en claro). Idempotente.
--
-- Nota: la ventana fija permite, en el peor caso, hasta 2×máximo alrededor del
-- cambio de ventana. Es aceptable para estos endpoints; si se necesitara algo
-- más fino, se cambiaría por una ventana deslizante sin tocar a los llamadores.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.rate_limits (
  key          text        primary key,
  window_start timestamptz not null,
  hits         integer     not null
);
create index if not exists rate_limits_window_start_idx on public.rate_limits (window_start);

alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

create or replace function public.rate_limit_hit(
  p_key            text,
  p_max            integer,
  p_window_seconds integer
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_now   timestamptz := clock_timestamp();
  v_win   interval;
  v_hits  integer;
  v_start timestamptz;
begin
  if p_key is null or char_length(p_key) = 0 or char_length(p_key) > 200 then
    raise exception 'clave inválida' using errcode = '22023';
  end if;
  if p_max is null or p_max < 1 or p_max > 100000 then
    raise exception 'máximo inválido' using errcode = '22023';
  end if;
  if p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'ventana inválida' using errcode = '22023';
  end if;
  v_win := make_interval(secs => p_window_seconds);

  -- Incremento atómico: si la ventana venció, se reinicia en la misma sentencia.
  insert into public.rate_limits as r (key, window_start, hits)
  values (p_key, v_now, 1)
  on conflict (key) do update set
    hits         = case when r.window_start <= v_now - v_win then 1     else r.hits + 1       end,
    window_start = case when r.window_start <= v_now - v_win then v_now else r.window_start end
  returning r.hits, r.window_start into v_hits, v_start;

  -- Limpieza oportunista (≈2 % de las llamadas, acotada a 500 filas por vez).
  if random() < 0.02 then
    delete from public.rate_limits
    where key in (select key from public.rate_limits
                  where window_start < v_now - interval '1 day' limit 500);
  end if;

  return jsonb_build_object(
    'limited',     v_hits > p_max,
    'remaining',   greatest(p_max - v_hits, 0),
    'retry_after', greatest(ceil(extract(epoch from (v_start + v_win - v_now)))::integer, 1)
  );
end;
$$;

revoke all on function public.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;

alter table public.vf_electronic_documents enable row level security;
revoke all on public.vf_electronic_documents from authenticated,anon,public;
grant select(id,tipo_doc,serie,correlativo,status,total,client_name,ref_number,reason,ticket,
 sunat_message,created_at,provider,has_xml,has_cdr,transaction_ids,company_id) on public.vf_electronic_documents to authenticated;
drop policy if exists vf_electronic_documents_select on public.vf_electronic_documents;
create policy vf_electronic_documents_select on public.vf_electronic_documents
 for select to authenticated using (public.is_owner(company_id));
grant execute on function public.is_owner(uuid) to authenticated;
revoke all on public.vf_einvoice_settings,public.vf_einvoice_counters from public,anon,authenticated;
grant select,insert,update,delete on public.vf_einvoice_settings to service_role;
grant select,insert,update on public.vf_electronic_documents,public.vf_einvoice_counters to service_role;
grant select on public.users, public.transactions, public.supplier_sales to service_role;
grant execute on function public.vf_create_einvoice_document(uuid,text,jsonb),public.is_subscription_active(uuid) to service_role;
notify pgrst,'reload schema';


-- 0050_reservas.sql
-- VestiFlow 2.11. Reserva y adelanto en una sola transacción.

create or replace function public.vf_ops(p_company uuid,p_action text,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 adm boolean:=exists(select 1 from platform_admins where user_id=u);
 sid uuid; movement jsonb; nm text; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; voucher uuid; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','voucher','quote','promo','toggle','reserve','deposit','cancel','sale','return')
   then raise exception 'Operación no disponible'; end if;
 if b ?| array['customer','redeem','points','perCustomer','birth'] then raise exception 'Actualiza la aplicación antes de continuar'; end if;
 if a='admin' and adm then
   return jsonb_build_object('companies',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from
    (select co.id,co.name,s.status,s.paid_until,s.trial_ends_at,
       (select count(*) from users where company_id=co.id and active) as users,
       (select count(*) from subscription_payments where company_id=co.id and status in ('unknown','refund_failed','charged')) as review
     from companies co left join subscriptions s on s.company_id=co.id order by co.name) t),
    'incidents',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select source,level,release,count,last_seen from app_errors order by last_seen desc limit 50)t),
    'usage',(select count(*) from products),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t));
 end if;
 if a='read' then

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'records',(
    select coalesce(jsonb_agg((to_jsonb(v)-'data')||jsonb_build_object('data',v.data-'customer') order by created desc),'[]') from vf_records v where tenant=c and (
     (kind='promo' and (own or sell) and coalesce(data->>'birth','')<>'yes' and coalesce(data->>'perCustomer','') in ('','0'))
     or (kind='hold' and (own or sell)) or (kind='voucher' and own)
    )));
 end if;
 if a='voucher' and sell then
   select (data->>'balance')::numeric into bal from vf_records where id=rid and tenant=c and kind='voucher' and state='active';
   if not found then raise exception 'Vale no disponible'; end if;
   return jsonb_build_object('balance',bal);
 end if;
 if a='quote' and sell then return vf_price(c,b); end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 if a in ('sale','return','deposit','cancel') or (a='reserve' and amt>0) then
    select id into sid from vf_records where tenant=c and kind='turno' and state='active' and actor=u for update;
    if a='sale' and (sid is null or sid::text is distinct from b->>'turno') then raise exception 'Abre un turno para confirmar la venta.'; end if;
 end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a='reserve' and sell then
    txt:=btrim(coalesce(b->>'name',''));
    if length(txt) not between 2 and 80 or txt !~ '[[:alpha:]]' or txt ~ '[[:cntrl:]]' then
      raise exception 'Indica el nombre del cliente';
    end if;
    key1:=regexp_replace(coalesce(b->>'phone',''),'[ ()-]','','g');
    if key1 !~ '^[+]?[0-9]{7,15}$' then raise exception 'Revisa el teléfono del cliente'; end if;
    if amt>0 and sid is null then raise exception 'Abre un turno en Movimientos para recibir el adelanto.'; end if;
    qty:=(b->>'qty')::numeric;
    pid:=(b->>'product')::uuid;
    select stock,price into n,val from products where id=pid and company_id=c for update;
    if not found or val is null or val<0 then raise exception 'Prenda no disponible'; end if;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true) then
      raise exception 'Revisa la cantidad disponible y el vencimiento';
    end if;
    if amt>round(val*qty,2) then raise exception 'El adelanto supera el total de la reserva'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'hold',
      jsonb_build_object('reference',txt,'phone',key1,'product',pid,'qty',qty,'due',(b->>'due')::date,'paid',amt))
      returning id into rid;
    outp:=jsonb_build_object('id',rid,'paid',amt);
    if amt>0 then
      movement:=jsonb_build_object('ingreso',amt,'reserva',rid);
    end if;
 elsif a in ('deposit','cancel') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a='deposit' then
      select price*(row1.data->>'qty')::numeric into strict n from products where id=(row1.data->>'product')::uuid and company_id=c;
      if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo'; end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Vale','Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Vale','Plin','Tarjeta') then
      voucher:=gen_random_uuid();
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
      if method='Vale' then
      insert into vf_records(id,tenant,actor,kind,data) values(voucher,c,u,'voucher',jsonb_build_object('balance',outp->'refund','origin',rid));
      outp:=outp||jsonb_build_object('voucher',voucher);
      end if;
    end if;
 elsif a='sale' and sell then
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    if exists(select 1 from products p join (select (z->>'id')::uuid pid2,sum((z->>'units')::numeric) units from jsonb_array_elements(quote1->'lines') z group by 1) l on p.id=l.pid2 where p.company_id=c and p.stock<l.units) then raise exception 'Stock insuficiente'; end if;
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:=case when rid is not null and row1.data ? 'phone' then row1.data->>'reference' else 'Venta directa' end;
    if paid>val then raise exception 'Los adelantos superan el total'; end if;
    voucher:=nullif(trim(b->>'voucher'),'')::uuid;
    if voucher is not null then
      select (data->>'balance')::numeric into strict bal from vf_records where tenant=c and kind='voucher' and state='active' and id=voucher for update;
      if bal is distinct from (b->>'voucherBalance')::numeric then raise exception 'Vuelve a verificar el vale'; end if;
      n:=least(bal,val-paid);
      paid:=paid+n;
      update vf_records set data=data||jsonb_build_object('balance',bal-n),state=case when bal=n then 'used' else 'active' end where id=voucher;
    end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        promotion_name=quote1->>'promo',note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'voucher',voucher,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 if a='sale' then movement:=split-'Saldo aplicado';
 elsif a='return' and method<>'Vale' then
    if method not in ('Efectivo','Transferencia','Yape','Plin','Tarjeta') then raise exception 'Medio de devolución inválido'; end if;
    movement:=jsonb_build_object(method,-(outp->>'refund')::numeric);
 elsif a in ('deposit','cancel') and amt<>0 then
    movement:=jsonb_build_object(case when a='deposit' then 'ingreso' else 'retiro' end,abs(amt),'reserva',rid);
 end if;
 if movement is not null then
   if sid is null then raise exception 'Abre tu turno en Movimientos para registrar el pago o reembolso.'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',movement||jsonb_build_object('turno',sid,'operacion',a,'solicitud',p_request));
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $$;
revoke all on function public.vf_ops(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.vf_ops(uuid,text,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';


-- 0051_acceso_reservas.sql
-- VestiFlow 2.11.1. Incluye la lógica de 0050 sin cambiar permisos ni registros.

do $guard$
begin
 if to_regprocedure('public.caja_operar(uuid,text,uuid,numeric,text,uuid,integer)') is null
 or to_regprocedure('public.vf_ops(uuid,text,jsonb,uuid)') is null then
  raise exception 'Comprueba que usas VestiFlow con la migración 0046 de caja instalada.';
 end if;
end $guard$;
create or replace function public.vf_ops(p_company uuid,p_action text,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 adm boolean:=exists(select 1 from platform_admins where user_id=u);
 sid uuid; movement jsonb; nm text; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; voucher uuid; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','voucher','quote','promo','toggle','reserve','deposit','cancel','sale','return')
   then raise exception 'Operación no disponible'; end if;
 if b ?| array['customer','redeem','points','perCustomer','birth'] then raise exception 'Actualiza la aplicación antes de continuar'; end if;
 if a='admin' and adm then
   return jsonb_build_object('companies',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from
    (select co.id,co.name,s.status,s.paid_until,s.trial_ends_at,
       (select count(*) from users where company_id=co.id and active) as users,
       (select count(*) from subscription_payments where company_id=co.id and status in ('unknown','refund_failed','charged')) as review
     from companies co left join subscriptions s on s.company_id=co.id order by co.name) t),
    'incidents',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select source,level,release,count,last_seen from app_errors order by last_seen desc limit 50)t),
    'usage',(select count(*) from products),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t));
 end if;
 if a='read' then

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'canReserve',sell,'records',(
    select coalesce(jsonb_agg((to_jsonb(v)-'data')||jsonb_build_object('data',v.data-'customer') order by created desc),'[]') from vf_records v where tenant=c and (
     (kind='promo' and (own or sell) and coalesce(data->>'birth','')<>'yes' and coalesce(data->>'perCustomer','') in ('','0'))
     or (kind='hold' and (own or sell)) or (kind='voucher' and own)
    )));
 end if;
 if a='voucher' and sell then
   select (data->>'balance')::numeric into bal from vf_records where id=rid and tenant=c and kind='voucher' and state='active';
   if not found then raise exception 'Vale no disponible'; end if;
   return jsonb_build_object('balance',bal);
 end if;
 if a='quote' and sell then return vf_price(c,b); end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 if a in ('sale','return','deposit','cancel') or (a='reserve' and amt>0) then
    select id into sid from vf_records where tenant=c and kind='turno' and state='active' and actor=u for update;
    if a='sale' and (sid is null or sid::text is distinct from b->>'turno') then raise exception 'Abre un turno para confirmar la venta.'; end if;
 end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a in ('reserve','deposit','cancel') and not sell then
    raise exception 'Tu cuenta necesita el permiso Registrar ventas. Pide al dueño que lo active en Panel → Equipo.';
 elsif a='reserve' and sell then
    txt:=btrim(coalesce(b->>'name',''));
    if length(txt) not between 2 and 80 or txt !~ '[[:alpha:]]' or txt ~ '[[:cntrl:]]' then
      raise exception 'Indica el nombre del cliente';
    end if;
    key1:=regexp_replace(coalesce(b->>'phone',''),'[ ()-]','','g');
    if key1 !~ '^[+]?[0-9]{7,15}$' then raise exception 'Revisa el teléfono del cliente'; end if;
    if amt>0 and sid is null then raise exception 'Abre un turno en Reservas o Movimientos para recibir el adelanto.'; end if;
    qty:=(b->>'qty')::numeric;
    pid:=(b->>'product')::uuid;
    select stock,price into n,val from products where id=pid and company_id=c for update;
    if not found or val is null or val<0 then raise exception 'Prenda no disponible'; end if;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true) then
      raise exception 'Revisa la cantidad disponible y el vencimiento';
    end if;
    if amt>round(val*qty,2) then raise exception 'El adelanto supera el total de la reserva'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'hold',
      jsonb_build_object('reference',txt,'phone',key1,'product',pid,'qty',qty,'due',(b->>'due')::date,'paid',amt))
      returning id into rid;
    outp:=jsonb_build_object('id',rid,'paid',amt);
    if amt>0 then
      movement:=jsonb_build_object('ingreso',amt,'reserva',rid);
    end if;
 elsif a in ('deposit','cancel') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a='deposit' then
      select price*(row1.data->>'qty')::numeric into strict n from products where id=(row1.data->>'product')::uuid and company_id=c;
      if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo'; end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Vale','Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Vale','Plin','Tarjeta') then
      voucher:=gen_random_uuid();
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
      if method='Vale' then
      insert into vf_records(id,tenant,actor,kind,data) values(voucher,c,u,'voucher',jsonb_build_object('balance',outp->'refund','origin',rid));
      outp:=outp||jsonb_build_object('voucher',voucher);
      end if;
    end if;
 elsif a='sale' and sell then
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    if exists(select 1 from products p join (select (z->>'id')::uuid pid2,sum((z->>'units')::numeric) units from jsonb_array_elements(quote1->'lines') z group by 1) l on p.id=l.pid2 where p.company_id=c and p.stock<l.units) then raise exception 'Stock insuficiente'; end if;
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:=case when rid is not null and row1.data ? 'phone' then row1.data->>'reference' else 'Venta directa' end;
    if paid>val then raise exception 'Los adelantos superan el total'; end if;
    voucher:=nullif(trim(b->>'voucher'),'')::uuid;
    if voucher is not null then
      select (data->>'balance')::numeric into strict bal from vf_records where tenant=c and kind='voucher' and state='active' and id=voucher for update;
      if bal is distinct from (b->>'voucherBalance')::numeric then raise exception 'Vuelve a verificar el vale'; end if;
      n:=least(bal,val-paid);
      paid:=paid+n;
      update vf_records set data=data||jsonb_build_object('balance',bal-n),state=case when bal=n then 'used' else 'active' end where id=voucher;
    end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        promotion_name=quote1->>'promo',note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'voucher',voucher,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 if a='sale' then movement:=split-'Saldo aplicado';
 elsif a='return' and method<>'Vale' then
    if method not in ('Efectivo','Transferencia','Yape','Plin','Tarjeta') then raise exception 'Medio de devolución inválido'; end if;
    movement:=jsonb_build_object(method,-(outp->>'refund')::numeric);
 elsif a in ('deposit','cancel') and amt<>0 then
    movement:=jsonb_build_object(case when a='deposit' then 'ingreso' else 'retiro' end,abs(amt),'reserva',rid);
 end if;
 if movement is not null then
   if sid is null then raise exception 'Abre tu turno en Movimientos para registrar el pago o reembolso.'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',movement||jsonb_build_object('turno',sid,'operacion',a,'solicitud',p_request));
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $$;
revoke all on function public.vf_ops(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.vf_ops(uuid,text,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';


-- 0053_solo_reservas.sql
-- Retira los vales sin tocar reservas, adelantos ni movimientos previos.

lock table public.vf_records in share row exclusive mode;
do $check$
begin
 if exists(select 1 from public.vf_records where kind='voucher' and state='active' and coalesce((data->>'balance')::numeric,1)>0)
 then raise exception 'Hay saldos pendientes. Revisar antes de retirar este medio de pago.'; end if;
 if to_regprocedure('public.record_sale(uuid,jsonb,text,text,text,date)') is not null or
 not exists(select 1 from pg_proc where oid='public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure and position('canReserve' in prosrc)>0)
 then raise exception 'Verifica la versión de caja y reservas.'; end if;
end $check$;
create or replace function public.vf_ops(p_company uuid,p_action text,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 adm boolean:=exists(select 1 from platform_admins where user_id=u);
 sid uuid; movement jsonb; nm text; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','quote','promo','toggle','reserve','deposit','cancel','sale','return')
   then raise exception 'Operación no disponible'; end if;
 if b ?| array['customer','redeem','points','perCustomer','birth'] then raise exception 'Actualiza la aplicación antes de continuar'; end if;
 if a='admin' and adm then
   return jsonb_build_object('companies',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from
    (select co.id,co.name,s.status,s.paid_until,s.trial_ends_at,
       (select count(*) from users where company_id=co.id and active) as users,
       (select count(*) from subscription_payments where company_id=co.id and status in ('unknown','refund_failed','charged')) as review
     from companies co left join subscriptions s on s.company_id=co.id order by co.name) t),
    'incidents',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select source,level,release,count,last_seen from app_errors order by last_seen desc limit 50)t),
    'usage',(select count(*) from products),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t));
 end if;
 if a='read' then

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'canReserve',sell,'records',(
    select coalesce(jsonb_agg((to_jsonb(v)-'data')||jsonb_build_object('data',v.data-'customer') order by created desc),'[]') from vf_records v where tenant=c and (
     (kind='promo' and (own or sell) and coalesce(data->>'birth','')<>'yes' and coalesce(data->>'perCustomer','') in ('','0'))
     or (kind='hold' and (own or sell))
    )));
 end if;
 if a='quote' and sell then return vf_price(c,b); end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 if a in ('sale','return','deposit','cancel') or (a='reserve' and amt>0) then
    select id into sid from vf_records where tenant=c and kind='turno' and state='active' and actor=u for update;
    if a='sale' and (sid is null or sid::text is distinct from b->>'turno') then raise exception 'Abre un turno para confirmar la venta.'; end if;
 end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a in ('reserve','deposit','cancel') and not sell then
    raise exception 'Tu cuenta necesita el permiso Registrar ventas. Pide al dueño que lo active en Panel → Equipo.';
 elsif a='reserve' and sell then
    txt:=btrim(coalesce(b->>'name',''));
    if length(txt) not between 2 and 80 or txt !~ '[[:alpha:]]' or txt ~ '[[:cntrl:]]' then
      raise exception 'Indica el nombre del cliente';
    end if;
    key1:=regexp_replace(coalesce(b->>'phone',''),'[ ()-]','','g');
    if key1 !~ '^[+]?[0-9]{7,15}$' then raise exception 'Revisa el teléfono del cliente'; end if;
    if amt>0 and sid is null then raise exception 'Abre un turno en Reservas o Movimientos para recibir el adelanto.'; end if;
    qty:=(b->>'qty')::numeric;
    pid:=(b->>'product')::uuid;
    select stock,price into n,val from products where id=pid and company_id=c for update;
    if not found or val is null or val<0 then raise exception 'Prenda no disponible'; end if;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true) then
      raise exception 'Revisa la cantidad disponible y el vencimiento';
    end if;
    if amt>round(val*qty,2) then raise exception 'El adelanto supera el total de la reserva'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'hold',
      jsonb_build_object('reference',txt,'phone',key1,'product',pid,'qty',qty,'due',(b->>'due')::date,'paid',amt))
      returning id into rid;
    outp:=jsonb_build_object('id',rid,'paid',amt);
    if amt>0 then
      movement:=jsonb_build_object('ingreso',amt,'reserva',rid);
    end if;
 elsif a in ('deposit','cancel') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a='deposit' then
      select price*(row1.data->>'qty')::numeric into strict n from products where id=(row1.data->>'product')::uuid and company_id=c;
      if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo'; end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    if method not in ('Efectivo','Transferencia','Yape','Plin','Tarjeta') then raise exception 'Elige un medio de reembolso disponible'; end if;
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Plin','Tarjeta') then
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
    end if;
 elsif a='sale' and sell then
    if nullif(btrim(b->>'voucher'),'') is not null or coalesce(nullif(b->>'voucherBalance','')::numeric,0)<>0 then
      raise exception 'Este medio de pago fue retirado. Actualiza la página y revisa el importe.';
    end if;
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    if exists(select 1 from products p join (select (z->>'id')::uuid pid2,sum((z->>'units')::numeric) units from jsonb_array_elements(quote1->'lines') z group by 1) l on p.id=l.pid2 where p.company_id=c and p.stock<l.units) then raise exception 'Stock insuficiente'; end if;
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:=case when rid is not null and row1.data ? 'phone' then row1.data->>'reference' else 'Venta directa' end;
    if paid>val then raise exception 'Los adelantos superan el total'; end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null::uuid);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        promotion_name=quote1->>'promo',note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 if a='sale' then movement:=split-'Saldo aplicado';
 elsif a='return' then
    movement:=jsonb_build_object(method,-(outp->>'refund')::numeric);
 elsif a in ('deposit','cancel') and amt<>0 then
    movement:=jsonb_build_object(case when a='deposit' then 'ingreso' else 'retiro' end,abs(amt),'reserva',rid);
 end if;
 if movement is not null then
   if sid is null then raise exception 'Abre tu turno en Movimientos para registrar el pago o reembolso.'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',movement||jsonb_build_object('turno',sid,'operacion',a,'solicitud',p_request));
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $$;
revoke all on function public.vf_ops(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.vf_ops(uuid,text,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';


revoke truncate on all tables in schema public from anon,authenticated;
alter table public.invoice_counters validate constraint invoice_counters_value_nonneg;
notify pgrst,'reload schema';
-- Una única operación atómica. No convertir una oferta con código en descuento general.
do $migration$
declare
  pricing text := pg_get_functiondef('public.vf_price(uuid,jsonb)'::regprocedure);
  operations text := pg_get_functiondef('public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure);
  old_filter text := $f$or (coalesce(r->>'code','')<>'' and upper(trim(coalesce(b->>'coupon','')))<>r->>'code') $f$;
  old_insert text := $f$insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));$f$;
  new_insert text := $f$if coalesce(b->>'code','')<>'' or coalesce(b->>'coupon','')<>'' then
      raise exception 'Solo se admiten promociones automáticas';
    end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b-'code'-'coupon');$f$;
begin
  lock table public.vf_records in share row exclusive mode;
  if exists(select from public.vf_records where kind='promo' and coalesce(data->>'code','')<>'') then
    raise exception 'Hay promociones con código. Revisa las campañas antes de continuar.';
  end if;
  if strpos(operations,new_insert)>0 and strpos(pricing,'coupon')=0 then return; end if;
  if strpos(pricing,old_filter)=0 or strpos(operations,old_insert)=0 or strpos(operations,'voucherBalance')=0 then
    raise exception 'Se requiere la versión 0053 de operaciones y precios.';
  end if;
  execute replace(operations,old_insert,new_insert);
  execute replace(pricing,old_filter,'');
end
$migration$;
alter table public.subscription_payments drop constraint if exists subscription_payments_gateway_check;
alter table public.subscription_payments add constraint subscription_payments_gateway_check check (gateway='culqi');
alter table public.companies drop constraint if exists vf_company_pe;
alter table public.companies add constraint vf_company_pe check (country='PE' and payment_gateway='culqi' and currency_code='PEN' and currency_symbol='S/');
alter table public.subscriptions drop constraint if exists vf_subscription_pe;
alter table public.subscriptions add constraint vf_subscription_pe check ((payment_gateway is null or payment_gateway='culqi') and (currency_code is null or currency_code='PEN'));
create or replace function public.enforce_companies_update()
returns trigger language plpgsql as $$
begin
  if new.owner_id <> old.owner_id then
    raise exception 'No se puede cambiar el dueño de la empresa.';
  end if;
  if new.plan <> old.plan then
    raise exception 'El plan solo lo cambia el backend de pagos.';
  end if;
  if (new.country,new.payment_gateway,new.currency_code,new.currency_symbol)
     is distinct from ('PE'::text,'culqi'::text,'PEN'::text,'S/'::text) then
    raise exception 'La suscripción requiere Culqi en soles.' using errcode='22023';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create or replace function public.create_company(
  p_company_name text,
  p_country       text default 'PE',
  p_owner_name    text default 'Propietario',
  p_owner_email   text default ''
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_gateway text;
  v_currency_code text;
  v_currency_symbol text;
begin
  if v_uid is null then
    raise exception 'No autenticado.';
  end if;

  if p_country is distinct from 'PE' then
    raise exception 'VestiFlow solo admite empresas de Perú.' using errcode='22023';
  end if;
  v_gateway := 'culqi'; v_currency_code := 'PEN'; v_currency_symbol := 'S/';

  insert into public.companies (id, owner_id, name, plan, country, payment_gateway, currency_code, currency_symbol)
  values (v_uid, v_uid, p_company_name, 'free', coalesce(p_country,'OTHER'), v_gateway, v_currency_code, v_currency_symbol);

  insert into public.users (id, company_id, name, email, role, permissions, active)
  values (v_uid, v_uid, p_owner_name, p_owner_email, 'owner', '{}'::jsonb, true);

  insert into public.subscriptions (company_id, status, plan, trial_ends_at, payment_gateway, currency_code)
  values (v_uid, 'trial', 'trial', now() + interval '14 days', v_gateway, v_currency_code);

  return v_uid;
end;
$$;
create or replace function public.apply_subscription_payment(
  p_company      uuid,
  p_gateway      text,
  p_charge_id    text,
  p_amount_cents integer,
  p_currency     text,
  p_days         integer,
  p_payment_id   uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_pay  public.subscription_payments;
  v_sub  public.subscriptions;
  v_base timestamptz := now();
  v_new  timestamptz;
begin
  if p_days is distinct from 30 or p_amount_cents is distinct from 8000 or p_currency is distinct from 'PEN' then
    raise exception 'Se requiere el plan de S/ 80 por 30 días.' using errcode = '22023';
  end if;
  if p_charge_id is null or btrim(p_charge_id) = '' then
    raise exception 'charge_id es obligatorio.' using errcode = '22023';
  end if;
  if p_gateway is distinct from 'culqi' then
    raise exception 'Pasarela desconocida.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.companies where id = p_company) then
    raise exception 'La empresa no existe.' using errcode = 'P0002';
  end if;

  -- Serializa TODO lo de facturación de esta empresa (cubre también el caso de
  -- empresa sin fila en subscriptions, donde un FOR UPDATE no tendría qué bloquear).
  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_company::text, 0));

  -- Fila del libro de pagos
  if p_payment_id is not null then
    select * into v_pay from public.subscription_payments where id = p_payment_id for update;
    if not found or v_pay.company_id <> p_company or v_pay.gateway <> p_gateway then
      raise exception 'El pago no existe o no coincide con la empresa.' using errcode = 'P0002';
    end if;
  else
    insert into public.subscription_payments (company_id, gateway, charge_id, amount_cents, currency_code, status)
    values (p_company, p_gateway, p_charge_id, p_amount_cents, p_currency, 'charged')
    on conflict (gateway, charge_id) where charge_id is not null do nothing;
    select * into v_pay from public.subscription_payments
      where gateway = p_gateway and charge_id = p_charge_id for update;
    if v_pay.company_id <> p_company then
      raise exception 'Ese cobro ya pertenece a otra empresa.' using errcode = '42501';
    end if;
  end if;

  if v_pay.amount_cents is distinct from p_amount_cents or v_pay.currency_code is distinct from p_currency
     or (v_pay.charge_id is not null and v_pay.charge_id <> p_charge_id) then
    raise exception 'El cargo no coincide con el registro del pago.' using errcode='22023';
  end if;
  -- Idempotencia: el mismo cobro nunca extiende dos veces.
  if v_pay.status = 'applied' then
    return jsonb_build_object('paid_until', v_pay.paid_until_after, 'already_applied', true);
  end if;
  if v_pay.status = 'refunded' then
    raise exception 'Ese cobro fue reembolsado y no puede activar la suscripción.' using errcode = '42501';
  end if;

  -- Suma sobre lo que reste (si sigue vigente); si venció, desde ahora.
  select * into v_sub from public.subscriptions where company_id = p_company for update;
  if found and v_sub.status = 'active' and v_sub.paid_until is not null and v_sub.paid_until > v_base then
    v_base := v_sub.paid_until;
  elsif v_sub.status = 'trial' and v_sub.trial_ends_at > v_base then
    v_base := v_sub.trial_ends_at;
  end if;
  v_new := v_base + make_interval(days => p_days);

  insert into public.subscriptions
    (company_id, status, plan, paid_until, last_payment_at, last_charge_id, payment_gateway, currency_code, updated_at)
  values
    (p_company, 'active', 'monthly', v_new, now(), p_charge_id, p_gateway, p_currency, now())
  on conflict (company_id) do update set
    status          = 'active',
    plan            = 'monthly',
    paid_until      = excluded.paid_until,
    last_payment_at = excluded.last_payment_at,
    last_charge_id  = excluded.last_charge_id,
    payment_gateway = excluded.payment_gateway,
    currency_code   = excluded.currency_code,
    updated_at      = now();

  update public.subscription_payments set
    status           = 'applied',
    charge_id        = p_charge_id,
    amount_cents     = coalesce(amount_cents, p_amount_cents),
    currency_code    = coalesce(currency_code, p_currency),
    paid_until_after = v_new,
    error            = null,
    updated_at       = now()
  where id = v_pay.id;

  insert into public.subscription_audit (company_id, action, actor_user_id, details)
  values (p_company, 'payment_applied', null, jsonb_build_object(
    'payment_id', v_pay.id, 'gateway', p_gateway, 'charge_id', p_charge_id,
    'days', p_days, 'paid_until_before', v_sub.paid_until, 'paid_until_after', v_new));

  return jsonb_build_object('paid_until', v_new, 'already_applied', false);
end;
$$;
revoke all on function public.apply_subscription_payment(uuid,text,text,integer,text,integer,uuid) from public,anon,authenticated;
grant execute on function public.apply_subscription_payment(uuid,text,text,integer,text,integer,uuid) to service_role;
notify pgrst,'reload schema';
create or replace function public.vf_password_guard()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.raw_user_meta_data := jsonb_set(coalesce(new.raw_user_meta_data,'{}'::jsonb),
    '{must_change_password}',to_jsonb(new.encrypted_password is not distinct from old.encrypted_password
      or nullif(new.encrypted_password,'') is null),true);
  return new;
end;
$$;
revoke all on function public.vf_password_guard() from public, anon, authenticated;
drop trigger if exists vf_password_guard on auth.users;
create trigger vf_password_guard before update of raw_user_meta_data,encrypted_password on auth.users
for each row when (old.raw_user_meta_data->>'must_change_password'='true')
execute function public.vf_password_guard();

create or replace function public.is_active()
returns boolean language sql security definer stable set search_path = '' as $$
  select exists(select from public.users u join auth.users a on a.id=u.id
    where u.id=auth.uid() and u.active and (a.raw_user_meta_data->>'must_change_password') is distinct from 'true');
$$;
revoke all on function public.is_active() from public, anon;
grant execute on function public.is_active() to authenticated;
notify pgrst,'reload schema';
create index if not exists vf_active_holds_product on public.vf_records(tenant,(data->>'product'))
  where kind='hold' and state='active';

create or replace function public.vf_hold_total(c uuid,p uuid,q numeric)
returns numeric language sql security invoker set search_path=public,pg_temp as $$
  select (public.vf_price(c,jsonb_build_object('cart',jsonb_build_array(jsonb_build_object('id',p,'qty',q))))->>'total')::numeric
$$;
create or replace function public.vf_check_available(c uuid,quote1 jsonb,linked uuid)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if exists(
    select 1 from products p join (
      select (l->>'id')::uuid product,sum((l->>'units')::numeric) units
      from jsonb_array_elements(quote1->'lines') l group by 1
    ) cart on cart.product=p.id where p.company_id=c and cart.units > p.stock - coalesce((
      select sum((h.data->>'qty')::numeric) from vf_records h where h.tenant=c and h.kind='hold'
      and h.state='active' and h.data->>'product'=p.id::text and h.id is distinct from linked
    ),0)
  ) then raise exception 'Stock disponible insuficiente. Revisa las reservas y las cantidades del carrito.'; end if;
end $$;
revoke all on function public.vf_hold_total(uuid,uuid,numeric),public.vf_check_available(uuid,jsonb,uuid) from public,anon,authenticated;
create or replace function public.vf_ops(p_company uuid,p_action text,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 adm boolean:=exists(select 1 from platform_admins where user_id=u);
 sid uuid; movement jsonb; nm text; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','quote','promo','toggle','reserve','deposit','cancel','refund_excess','sale','return')
   then raise exception 'Operación no disponible'; end if;
 if b ?| array['customer','redeem','points','perCustomer','birth'] then raise exception 'Actualiza la aplicación antes de continuar'; end if;
 if a='admin' and adm then
   return jsonb_build_object('companies',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from
    (select co.id,co.name,s.status,s.paid_until,s.trial_ends_at,
       (select count(*) from users where company_id=co.id and active) as users,
       (select count(*) from subscription_payments where company_id=co.id and status in ('unknown','refund_failed','charged')) as review
     from companies co left join subscriptions s on s.company_id=co.id order by co.name) t),
    'incidents',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select source,level,release,count,last_seen from app_errors order by last_seen desc limit 50)t),
    'usage',(select count(*) from products),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t));
 end if;
 if a='read' then

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'canReserve',sell,
    'held',(select coalesce(jsonb_object_agg(h.product,h.units),'{}') from (
      select data->>'product' product,sum((data->>'qty')::numeric) units
      from vf_records where tenant=c and kind='hold' and state='active' group by 1
    ) h),'records',(
    select coalesce(jsonb_agg((to_jsonb(v)-'data')||jsonb_build_object('data',v.data-'customer') order by created desc),'[]') from vf_records v where tenant=c and (
     (kind='promo' and (own or sell) and coalesce(data->>'birth','')<>'yes' and coalesce(data->>'perCustomer','') in ('','0'))
     or (kind='hold' and (own or sell))
    )));
 end if;
 if a='quote' and sell then
    quote1:=vf_price(c,b);
    if b->>'checkout'='true' then perform public.vf_check_available(c,quote1,rid); end if;
    return quote1;
 end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 if a in ('sale','return','deposit','cancel','refund_excess') or (a='reserve' and amt>0) then
    select id into sid from vf_records where tenant=c and kind='turno' and state='active' and actor=u for update;
    if a='sale' and (sid is null or sid::text is distinct from b->>'turno') then raise exception 'Abre un turno para confirmar la venta.'; end if;
 end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    if coalesce(b->>'code','')<>'' or coalesce(b->>'coupon','')<>'' then
      raise exception 'Solo se admiten promociones automáticas';
    end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b-'code'-'coupon');
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a in ('reserve','deposit','cancel','refund_excess') and not sell then
    raise exception 'Tu cuenta necesita el permiso Registrar ventas. Pide al dueño que lo active en Panel → Equipo.';
 elsif a='reserve' and sell then
    txt:=btrim(coalesce(b->>'name',''));
    if length(txt) not between 2 and 80 or txt !~ '[[:alpha:]]' or txt ~ '[[:cntrl:]]' then
      raise exception 'Indica el nombre del cliente';
    end if;
    key1:=regexp_replace(coalesce(b->>'phone',''),'[ ()-]','','g');
    if key1 !~ '^[+]?[0-9]{7,15}$' then raise exception 'Revisa el teléfono del cliente'; end if;
    if amt>0 and sid is null then raise exception 'Abre un turno en Reservas o Movimientos para recibir el adelanto.'; end if;
    qty:=(b->>'qty')::numeric;
    pid:=(b->>'product')::uuid;
    select stock,price into n,val from products where id=pid and company_id=c for update;
    if not found or val is null or val<0 then raise exception 'Prenda no disponible'; end if;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true) then
      raise exception 'Revisa la cantidad disponible y el vencimiento';
    end if;
    if amt>0 and amt>public.vf_hold_total(c,pid,qty) then
       raise exception 'El adelanto supera el total con promociones. Actualiza la reserva.';
    end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'hold',
      jsonb_build_object('reference',txt,'phone',key1,'product',pid,'qty',qty,'due',(b->>'due')::date,'paid',amt))
      returning id into rid;
    outp:=jsonb_build_object('id',rid,'paid',amt);
    if amt>0 then
      movement:=jsonb_build_object('ingreso',amt,'reserva',rid);
    end if;
 elsif a in ('deposit','cancel','refund_excess') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a in ('deposit','refund_excess') then
      pid:=(row1.data->>'product')::uuid;
      perform 1 from products where company_id=c and id=pid for update;
      n:=public.vf_hold_total(c,pid,(row1.data->>'qty')::numeric);
      if a='deposit' then
        if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo con promociones. Actualiza la reserva.'; end if;
      else
        if amt<=0 or amt<>paid-n then raise exception 'El exceso cambió. Actualiza antes de devolver dinero.'; end if;
        amt:=-amt;
      end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
      outp:=jsonb_build_object('paid',paid+amt,'total',n);
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    if method not in ('Efectivo','Transferencia','Yape','Plin','Tarjeta') then raise exception 'Elige un medio de reembolso disponible'; end if;
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Plin','Tarjeta') then
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
    end if;
 elsif a='sale' and sell then
    if nullif(btrim(b->>'voucher'),'') is not null or coalesce(nullif(b->>'voucherBalance','')::numeric,0)<>0 then
      raise exception 'Este medio de pago fue retirado. Actualiza la página y revisa el importe.';
    end if;
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    perform public.vf_check_available(c,quote1,rid);
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:=case when rid is not null and row1.data ? 'phone' then row1.data->>'reference' else 'Venta directa' end;
    if paid>val then raise exception 'Los adelantos superan el total'; end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null::uuid);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        promotion_name=quote1->>'promo',note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 if a='sale' then movement:=split-'Saldo aplicado';
 elsif a='return' then
    movement:=jsonb_build_object(method,-(outp->>'refund')::numeric);
 elsif a in ('deposit','cancel','refund_excess') and amt<>0 then
    movement:=jsonb_build_object(case when a='deposit' then 'ingreso' else 'retiro' end,abs(amt),'reserva',rid);
 end if;
 if movement is not null then
   if sid is null then raise exception 'Abre tu turno en Movimientos para registrar el pago o reembolso.'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',movement||jsonb_build_object('turno',sid,'operacion',a,'solicitud',p_request));
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $$;
revoke all on function public.vf_ops(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.vf_ops(uuid,text,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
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
create or replace function public.vf_capture_cost() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if new.action='sale' then
  insert into public.vf_costs(tx,tenant,actor,unit_cost)
  select t.id,new.tenant,new.actor,case when p.cost>0 then p.cost end
  from public.transactions t left join public.products p on p.id=t.product_id and p.company_id=t.company_id
  where t.company_id=new.tenant and t.type='venta'
    and t.id in (select value::uuid from jsonb_array_elements_text(new.result->'ids'))
  on conflict(tx) do nothing;
 elsif new.action='return' then
  insert into public.vf_costs(tx,tenant,actor,unit_cost)
  select t.id,new.tenant,new.actor,case when (new.payload->>'restock')::boolean is false then 0 else v.unit_cost end
  from public.transactions t left join public.vf_costs v on v.tx=t.ref_transaction_id and v.tenant=t.company_id
  where t.company_id=new.tenant and t.type='devolucion_cliente' and t.id=(new.result->>'transaction_id')::uuid
  on conflict(tx) do nothing;
 end if;
 return new;
end $$;
revoke all on function public.vf_capture_cost() from public,anon,authenticated;
drop trigger if exists vf_cost_on_log on public.vf_log;
create trigger vf_cost_on_log after insert on public.vf_log for each row
 when (new.action in ('sale','return')) execute function public.vf_capture_cost();

create or replace function public.vf_day_profit(c uuid,d date) returns numeric
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if public.has_perm(c,'ver_metricas_financieras') is not true or public.is_subscription_active(c) is not true then return null; end if;
 return (select case when count(*) filter(where vc.unit_cost is null)>0 then null
   else coalesce(round(sum((case when t.type='venta' then 1 else -1 end)*(t.total-t.qty*vc.unit_cost)),2),0) end
   from public.transactions t left join public.vf_costs vc on vc.tx=t.id and vc.tenant=t.company_id
   where t.company_id=c and t.date=d and t.type in ('venta','devolucion_cliente'));
end $$;
revoke all on function public.vf_day_profit(uuid,date) from public,anon;
grant execute on function public.vf_day_profit(uuid,date) to authenticated;

CREATE OR REPLACE FUNCTION public.dashboard_transactions_summary(p_company uuid, p_client_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_date date := coalesce(p_client_date, (now() at time zone 'America/Lima')::date);
  v_result jsonb;
begin
  select jsonb_build_object(
    'profit',public.vf_day_profit(p_company,v_date),
    'salesToday', (
      select jsonb_build_object('gross',coalesce(sum(total) filter(where type='venta'),0),
                                'returns',coalesce(sum(total) filter(where type='devolucion_cliente'),0),
                                'discounts',coalesce(sum(discount_amount) filter(where type='venta'),0),
                                'count', count(distinct coalesce(ticket_id,id)) filter (where type = 'venta'),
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
        select coalesce(nullif(sku,''), product) as key, max(product) as name,
               sum(case when type = 'venta' then qty else -qty end) as qty
        from public.transactions
        where company_id = p_company and type in ('venta', 'devolucion_cliente')
        group by coalesce(nullif(sku,''), product)
      ) a
    )
  ) into v_result;

  return v_result;
end;
$function$;

create or replace function public.caja_operar(p_empresa uuid,p_accion text,p_turno uuid default null,p_monto numeric default null,
 p_motivo text default '',p_solicitud uuid default null,p_pagina integer default 0)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_empresa; u uuid:=auth.uid(); a text:=p_accion; owner_ok boolean:=coalesce(is_owner(c),false);
 t vf_records; prev vf_log; r jsonb; d jsonb; expected numeric; name1 text;
 payload jsonb:=jsonb_build_object('id',p_turno,'amount',p_monto,'reason',p_motivo);
begin
 if u is null or is_same_company(c) is not true or is_subscription_active(c) is not true or has_perm(c,'registrar_ventas') is not true then raise exception 'Sin permiso de caja'; end if;
 if a='estado' then
  select id into p_turno from vf_records where tenant=c and actor=u and kind='turno' and state='active';
  return jsonb_build_object('id',p_turno);
 end if;
 if a in ('historial','abiertos') then
  if not owner_ok then raise exception 'Solo el titular puede consultar otras cajas'; end if;
  select coalesce(jsonb_agg(h.item order by h.fecha desc,h.id),'[]') into r from (
   select data||jsonb_build_object('id',id) item,coalesce((data->>'cierre')::timestamptz,created) fecha,id
   from vf_records where tenant=c and kind='turno' and
    ((a='abiertos' and actor<>u and state='active') or (a='historial' and state='closed'))
   order by fecha desc,id limit 20 offset greatest(0,p_pagina::bigint)*20
  ) h;
  return r;
 end if;
 if p_solicitud is null or a is null or a not in ('abrir','cerrar','ingreso','retiro') or p_monto is null or p_monto not between 0 and 999999999999.99 or p_monto<>round(p_monto,2) then raise exception 'Operación o monto inválido'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_solicitud;
 if found then
  if prev.actor<>u or prev.action<>'caja_'||a or prev.payload<>payload then raise exception 'La solicitud ya se usó con otros datos'; end if;
  return prev.result;
 end if;
 if a='abrir' then
  select name into strict name1 from users where id=u and company_id=c;
  if exists(select 1 from vf_records where tenant=c and actor=u and kind='turno' and state='active') then raise exception 'Ya tienes un turno abierto'; end if;
  insert into vf_records(tenant,kind,actor,data) values(c,'turno',u,jsonb_build_object('nombre',name1,'inicial',p_monto,'apertura',clock_timestamp())) returning id into p_turno;
  r:=jsonb_build_object('id',p_turno);
 else
  select * into t from vf_records where tenant=c and id=p_turno and kind='turno' and state='active' for update;
  if not found or (t.actor<>u and not (a='cerrar' and owner_ok)) then raise exception 'Turno cerrado o no disponible'; end if;
  if a='cerrar' then
   select jsonb_build_object('efectivo',coalesce(sum((data->>'Efectivo')::numeric),0),
    'yape',coalesce(sum((data->>'Yape')::numeric),0),
    'plin',coalesce(sum((data->>'Plin')::numeric),0),
    'anticipos',coalesce(sum((data->>'ingreso')::numeric) filter(where data ? 'reserva'),0),
    'reembolsos',coalesce(sum((data->>'retiro')::numeric) filter(where data ? 'reserva'),0),
    'digital',coalesce(sum((data->>'Yape')::numeric),0)+coalesce(sum((data->>'Plin')::numeric),0),
    'transferencia',coalesce(sum((data->>'Transferencia')::numeric),0),
    'tarjeta',coalesce(sum((data->>'Tarjeta')::numeric),0),
    'ingresos',coalesce(sum((data->>'ingreso')::numeric),0),
    'retiros',coalesce(sum((data->>'retiro')::numeric),0))
   into d from vf_records where tenant=c and kind='cobro' and data->>'turno'=p_turno::text;
   expected:=(t.data->>'inicial')::numeric+(d->>'efectivo')::numeric+(d->>'ingresos')::numeric-(d->>'retiros')::numeric;
   r:=t.data||d||jsonb_build_object('id',p_turno,'cierre',clock_timestamp(),'cerrado_por',u,'declarado',p_monto,'esperado',expected,'diferencia',p_monto-expected);
   update vf_records set state='closed',data=r where id=t.id;
  else
   if p_monto<=0 or length(trim(coalesce(p_motivo,''))) not between 1 and 180 then raise exception 'Indica monto y motivo'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',jsonb_build_object('turno',p_turno,a,p_monto,'motivo',p_motivo));
   r:=jsonb_build_object('id',p_turno);
  end if;
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_solicitud,u,'caja_'||a,payload,r);
 return r;
end $$;
notify pgrst,'reload schema';
alter table public.warehouse_products
  add column if not exists barcode text,
  add column if not exists min_stock integer not null default 0 check (min_stock >= 0);
create unique index if not exists warehouse_barcode_per_company
  on public.warehouse_products(company_id,lower(btrim(barcode)))
  where nullif(btrim(barcode),'') is not null;
notify pgrst,'reload schema';
-- Un periodo se activa por fecha, sin cron. Solo la RPC de pago escribe la programación.
alter table public.subscriptions add column periods jsonb not null default '[]' check(jsonb_typeof(periods)='array');
-- Impedir que un servidor antiguo inicie cobros al precio retirado.
alter table public.subscription_payments add constraint vf_pending_price
 check(status<>'pending' or (amount_cents is not null and amount_cents in (4900,7400,9900,12400,14900))) not valid;
revoke insert,update,delete on public.subscriptions from anon,authenticated;
create function public.vf_tier(c uuid) returns text language sql stable security definer set search_path='' as $$
 select coalesce((select p->>'tier' from public.subscriptions s, lateral jsonb_array_elements(s.periods) with ordinality v(p,n)
 where s.company_id=c and (p->>'at')::timestamptz<=now() order by n desc limit 1),'max')
$$;
create function public.vf_has_sunat(c uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.is_subscription_active(c) and coalesce((select p->>'tier'='max' or (p->>'addon')::boolean
 from public.subscriptions s,lateral jsonb_array_elements(s.periods) with ordinality v(p,n)
 where s.company_id=c and (p->>'at')::timestamptz<=now() order by n desc limit 1),true)
$$;
create function public.vf_seats(c uuid) returns int language sql stable security definer set search_path='' as $$
 select case public.vf_tier(c) when 'start' then 2 when 'pro' then 5 else 10 end
$$;
-- Al bajar de plan se conserva el dueño y se priorizan las cuentas activas más antiguas.
create function public.vf_has_seat(c uuid,who uuid) returns boolean language sql stable security definer set search_path='' as $$
 select who in (select id from public.users where company_id=c and active order by (role='owner') desc,created_at,id limit public.vf_seats(c))
$$;
revoke all on function public.vf_tier(uuid),public.vf_has_sunat(uuid),public.vf_seats(uuid),public.vf_has_seat(uuid,uuid) from public,anon,authenticated;
grant execute on function public.vf_has_sunat(uuid),public.vf_has_seat(uuid,uuid) to service_role;
create or replace function public.is_active() returns boolean language sql security definer stable set search_path='' as $$
 select exists(select from public.users u join auth.users a on a.id=u.id
 where u.id=auth.uid() and u.active and (a.raw_user_meta_data->>'must_change_password') is distinct from 'true'
 and public.vf_has_seat(u.company_id,u.id))
$$;
create or replace function public.has_perm(target_company uuid,perm_key text) returns boolean language sql security definer stable set search_path='' as $$
 select public.is_same_company(target_company) and case
 when public.vf_tier(target_company)='start' and perm_key in ('ver_almacen','gestionar_almacen','ver_proveedores','gestionar_proveedores') then false
 when public.is_owner(target_company) then true
 when public.vf_tier(target_company)='start' and perm_key not in ('ver_inventario','registrar_ventas') then false
 else coalesce((select (permissions->perm_key)::boolean from public.users where id=auth.uid()),false) end
$$;
create function public.vf_advanced(c uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.is_same_company(c) and public.is_subscription_active(c) and public.vf_tier(c) in ('pro','max')
$$;
revoke all on function public.vf_advanced(uuid) from public,anon;
grant execute on function public.vf_advanced(uuid) to authenticated;
create function public.vf_limits() returns trigger language plpgsql security definer set search_path='' as $$
declare c uuid:=new.company_id;
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||c::text,0));
 if tg_table_name='users' then
   if new.active and (tg_op='INSERT' or not old.active or old.company_id<>c)
     and (select count(*) from public.users where company_id=c and active)>=public.vf_seats(c)
     then raise exception 'Alcanzaste el límite de usuarios. Desactiva una cuenta o mejora tu plan.'; end if;
   if new.role<>'owner' and public.vf_tier(c)='start' and (tg_op='INSERT' or old.permissions is distinct from new.permissions)
     and exists(select from jsonb_each(new.permissions) where key not in ('ver_inventario','registrar_ventas') and value<>'false'::jsonb)
     then raise exception 'Start solo admite un vendedor básico. Mejora a Pro para personalizar permisos.'; end if;
 elsif (tg_op='INSERT' or old.company_id<>c) and public.vf_tier(c)='start' and (select count(*) from public.products where company_id=c)>=1000 then
   raise exception 'Llegaste a 1,000 variantes. Mejora a Pro para agregar más.';
 end if;
 return new;
end $$;
revoke all on function public.vf_limits() from public,anon,authenticated;
create trigger vf_user_cap before insert or update of company_id,active,permissions on public.users for each row execute function public.vf_limits();
create trigger vf_catalog_cap before insert or update of company_id on public.products for each row execute function public.vf_limits();
do $$
declare t text;
begin
 foreach t in array array['warehouse_products','warehouse_stock','warehouse_locations','warehouse_movements','suppliers','supplier_sales','assorted_lots','assorted_lot_items'] loop
 execute format('create policy vf_plan on public.%I as restrictive for all to authenticated using(public.vf_advanced(company_id)) with check(public.vf_advanced(company_id))',t);
 end loop;
end $$;
create function public.vf_invoice_access(c uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.is_same_company(c) and public.vf_has_sunat(c)
$$;
revoke all on function public.vf_invoice_access(uuid) from public,anon;
grant execute on function public.vf_invoice_access(uuid) to authenticated;
create policy vf_invoice_plan on public.vf_electronic_documents as restrictive for select to authenticated using(public.vf_invoice_access(company_id));

-- Los procedimientos SECURITY DEFINER también validan el destino antes de tocar existencias.
do $rpc$
declare f record; src text; patched text; restriction text; checked int:=0;
begin
 for f in select oid,proname from pg_proc where pronamespace='public'::regnamespace
 and proname in ('add_warehouse_movement','adjust_warehouse_stock','cancel_assorted_lot',
 'cancel_supplier_sale','classify_assorted_lot','delete_warehouse_product','record_assorted_purchase',
 'record_garment_purchase','record_purchase','record_purchase_by_presentation','record_warehouse_purchase',
 'return_floor_to_supplier','sell_warehouse_to_supplier','send_warehouse_to_inventory')
 and has_function_privilege('authenticated',oid,'execute') loop
  src:=replace(pg_get_functiondef(f.oid),chr(13)||chr(10),chr(10));
  restriction:=case when f.proname in ('record_purchase','record_purchase_by_presentation','record_garment_purchase')
    then $x$(p_supplier_id is not null or nullif(btrim(p_supplier_name),'') is not null$x$ ||
    case when f.proname='record_garment_purchase' then $x$ or p_destination is distinct from 'piso'$x$ else '' end || ')'
    else 'true' end;
  patched:=regexp_replace(src,'(?im)^begin[[:blank:]]*$','begin'||chr(10)||
   '  if '||restriction||$x$ and public.vf_tier(p_company)='start' then raise exception 'Almacén y proveedores requieren Pro o Max.'; end if;$x$);
  if patched=src then raise exception 'Falta revisar %',f.proname; end if;
  execute patched;
  checked:=checked+1;
 end loop;
 if checked<>14 then raise exception 'Revisar firmas de almacén y compras (%).',checked; end if;
end $rpc$;

-- Conservar la lógica de venta, stock y caja existente y comprobar cada punto de inserción.
do $migration$
declare r record; def text;
begin
 for r in select * from (values
 ('create_company(text,text,text,text)','14 days','10 days'),
 ('vf_price(uuid,jsonb)',$f$kind='promo' and state='active'$f$,$f$kind='promo' and state='active' and public.vf_tier(c)<>'start'$f$),
 ('vf_ops(uuid,text,jsonb,uuid)','select name into nm',$f$if public.vf_tier(c)='start' and (a in ('promo','toggle','reserve','deposit','cancel','refund_excess') or (a in ('quote','sale') and rid is not null)) then raise exception 'Esta función requiere Pro o Max.'; end if;
 select name into nm$f$),
 ('vf_ops(uuid,text,jsonb,uuid)','s.status,s.paid_until','s.status,s.periods,s.paid_until'),
 ('vf_ops(uuid,text,jsonb,uuid)',$f$'canReserve',sell$f$,$f$'canReserve',sell and public.vf_tier(c)<>'start'$f$),
 ('vf_ops(uuid,text,jsonb,uuid)','from vf_records v where tenant=c and (',$f$from vf_records v where tenant=c and public.vf_tier(c)<>'start' and ($f$),
 ('caja_operar(uuid,text,uuid,numeric,text,uuid,integer)','owner_ok boolean:=coalesce(is_owner(c),false)',$f$owner_ok boolean:=coalesce(is_owner(c),false) and public.vf_tier(c)<>'start'$f$)
 ) as changes(sig,needle,replacement) loop
 def:=pg_get_functiondef(('public.'||r.sig)::regprocedure);
 if strpos(def,r.needle)=0 then raise exception 'Revisar versión de %',r.sig; end if;
 execute replace(def,r.needle,r.replacement);
 end loop;
end $migration$;
create or replace function public.apply_subscription_payment(
  p_company      uuid,
  p_gateway      text,
  p_charge_id    text,
  p_amount_cents integer,
  p_currency     text,
  p_days         integer,
  p_payment_id   uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_pay  public.subscription_payments;
  v_sub  public.subscriptions;
  v_base timestamptz := now();
  v_new  timestamptz;
  schedule jsonb;
  tier text:=case when p_amount_cents in (4900,7400) then 'start' when p_amount_cents in (9900,12400) then 'pro' else 'max' end;
begin
  if p_days is distinct from 30 or p_amount_cents is null or p_amount_cents not in (4900,7400,9900,12400,14900) or p_currency is distinct from 'PEN' then
    raise exception 'Importe, moneda o duración de plan inválidos.' using errcode = '22023';
  end if;
  if p_charge_id is null or btrim(p_charge_id) = '' then
    raise exception 'charge_id es obligatorio.' using errcode = '22023';
  end if;
  if p_gateway is distinct from 'culqi' then
    raise exception 'Pasarela desconocida.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.companies where id = p_company) then
    raise exception 'La empresa no existe.' using errcode = 'P0002';
  end if;

  -- Serializa TODO lo de facturación de esta empresa (cubre también el caso de
  -- empresa sin fila en subscriptions, donde un FOR UPDATE no tendría qué bloquear).
  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_company::text, 0));

  -- Fila del libro de pagos
  if p_payment_id is not null then
    select * into v_pay from public.subscription_payments where id = p_payment_id for update;
    if not found or v_pay.company_id <> p_company or v_pay.gateway <> p_gateway then
      raise exception 'El pago no existe o no coincide con la empresa.' using errcode = 'P0002';
    end if;
  else
    insert into public.subscription_payments (company_id, gateway, charge_id, amount_cents, currency_code, status)
    values (p_company, p_gateway, p_charge_id, p_amount_cents, p_currency, 'charged')
    on conflict (gateway, charge_id) where charge_id is not null do nothing;
    select * into v_pay from public.subscription_payments
      where gateway = p_gateway and charge_id = p_charge_id for update;
    if v_pay.company_id <> p_company then
      raise exception 'Ese cobro ya pertenece a otra empresa.' using errcode = '42501';
    end if;
  end if;

  if v_pay.amount_cents is distinct from p_amount_cents or v_pay.currency_code is distinct from p_currency
     or (v_pay.charge_id is not null and v_pay.charge_id <> p_charge_id) then
    raise exception 'El cargo no coincide con el registro del pago.' using errcode='22023';
  end if;
  -- Idempotencia: el mismo cobro nunca extiende dos veces.
  if v_pay.status = 'applied' then
    return jsonb_build_object('paid_until', v_pay.paid_until_after, 'already_applied', true);
  end if;
  if v_pay.status = 'refunded' then
    raise exception 'Ese cobro fue reembolsado y no puede activar la suscripción.' using errcode = '42501';
  end if;

  -- Suma sobre lo que reste (si sigue vigente); si venció, desde ahora.
  select * into v_sub from public.subscriptions where company_id = p_company for update;
  if found and v_sub.status = 'active' and v_sub.paid_until is not null and v_sub.paid_until > v_base then
    v_base := v_sub.paid_until;
  elsif v_sub.status = 'trial' and v_sub.trial_ends_at > v_base then
    v_base := v_sub.trial_ends_at;
  end if;
  v_new := v_base + make_interval(days => p_days);

  select coalesce(jsonb_agg(p order by n),'[]'::jsonb) into schedule
    from jsonb_array_elements(v_sub.periods) with ordinality v(p,n) where (p->>'at')::timestamptz<v_base;
  schedule:=schedule||jsonb_build_array(jsonb_build_object('tier',tier,'at',v_base,'addon',p_amount_cents in (7400,12400)));
  insert into public.subscriptions
    (company_id, status, plan, periods, paid_until, last_payment_at, last_charge_id, payment_gateway, currency_code, updated_at)
  values
    (p_company, 'active', 'monthly', schedule, v_new, now(), p_charge_id, p_gateway, p_currency, now())
  on conflict (company_id) do update set
    status          = 'active',
    plan            = 'monthly', periods=excluded.periods,
    paid_until      = excluded.paid_until,
    last_payment_at = excluded.last_payment_at,
    last_charge_id  = excluded.last_charge_id,
    payment_gateway = excluded.payment_gateway,
    currency_code   = excluded.currency_code,
    updated_at      = now();

  update public.subscription_payments set
    status           = 'applied',
    charge_id        = p_charge_id,
    amount_cents     = coalesce(amount_cents, p_amount_cents),
    currency_code    = coalesce(currency_code, p_currency),
    paid_until_after = v_new,
    error            = null,
    updated_at       = now()
  where id = v_pay.id;

  insert into public.subscription_audit (company_id, action, actor_user_id, details)
  values (p_company, 'payment_applied', null, jsonb_build_object(
    'payment_id', v_pay.id, 'gateway', p_gateway, 'charge_id', p_charge_id,
    'days', p_days, 'paid_until_before', v_sub.paid_until, 'paid_until_after', v_new));

  return jsonb_build_object('paid_until', v_new, 'already_applied', false);
end;
$$;
notify pgrst,'reload schema';
-- Solo lectura. El navegador nunca recibe tokens, claves ni certificados.
create function public.vf_billing_read(p_company uuid,p_mode text,p_provider text default null,p_environment text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.vf_einvoice_settings;
begin
 if public.is_same_company(p_company) is not true then
  raise exception 'Empresa no disponible' using errcode='42501';
 end if;
 if p_mode='status' then
  if not (public.has_perm(p_company,'registrar_ventas') or public.has_perm(p_company,'gestionar_proveedores')) then
   raise exception 'Sin permiso de venta' using errcode='42501';
  end if;
  return jsonb_build_object('enabled',public.vf_has_sunat(p_company) and exists(
   select from public.vf_einvoice_settings where company_id=p_company and enabled));
 end if;
 if p_mode is distinct from 'settings' or public.is_owner(p_company) is not true or public.vf_has_sunat(p_company) is not true then
  raise exception 'Sin acceso a facturación' using errcode='42501';
 end if;
 if (p_provider is null)<>(p_environment is null) or p_provider not in ('sunat','apisperu','facturalibre')
  or p_environment not in ('beta','produccion') or (p_provider='facturalibre' and p_environment<>'produccion') then
  raise exception 'Perfil inválido' using errcode='22023';
 end if;
 select * into s from public.vf_einvoice_settings where company_id=p_company
 and (p_provider is null or (provider=p_provider and environment=p_environment))
 order by enabled desc,updated_at desc,provider,environment limit 1;
 return jsonb_build_object('companyId',p_company,'actorId',auth.uid(),'settings',jsonb_build_object(
   'exists',s.company_id is not null,'enabled',coalesce(s.enabled,false),
   'provider',coalesce(s.provider,p_provider,'sunat'),'environment',coalesce(s.environment,p_environment,'beta'),
   'solUser',coalesce(s.sol_user,''),'hasSolPassword',nullif(s.sol_pass_enc,'') is not null,
   'hasCertificate',nullif(s.cert_pfx_enc,'') is not null,'certSubject',coalesce(s.cert_subject,''),
   'certExpiresAt',s.cert_expires_at,'hasToken',nullif(s.api_token,'') is not null,
   'ruc',coalesce(s.ruc,''),'razonSocial',coalesce(s.razon_social,''),'nombreComercial',coalesce(s.nombre_comercial,''),
   'direccion',coalesce(s.direccion,''),'ubigeo',coalesce(s.ubigeo,''),'departamento',coalesce(s.departamento,''),
   'provincia',coalesce(s.provincia,''),'distrito',coalesce(s.distrito,''),
   'serieBoleta',coalesce(s.serie_boleta,'B001'),'serieFactura',coalesce(s.serie_factura,'F001'),'igvIncluded',coalesce(s.igv_included,true)));
end $$;
revoke all on function public.vf_billing_read(uuid,text,text,text) from public,anon;
grant execute on function public.vf_billing_read(uuid,text,text,text) to authenticated;
notify pgrst,'reload schema';

-- 0063_costos.sql
-- Etapa 1A. PostgreSQL 15+. Lectura con RLS del solicitante y campos explícitos.
-- Ejecutar antes de publicar el cliente que consulta vf_read_*.
-- El esquema auxiliar NO debe exponerse en la API ni conceder USAGE al cliente.
create schema vf_costos_internos;
revoke all on schema vf_costos_internos from public,anon,authenticated;

-- Las vistas internas solo proyectan campos protegidos de la empresa autorizada.
-- Las externas conservan el filtrado RLS real sobre cada fila de la tabla base
-- (security_invoker), aun cuando se agreguen nuevas políticas en el futuro.
-- Los importes de venta y devolución de cliente se necesitan para tickets.
-- Las notas operativas se mantienen excepto las que acompañan compras.
create view vf_costos_internos.products with (security_barrier=true) as
 select id,company_id,cost from public.products
 where company_id=(select public.my_company_id())
 and public.has_perm(company_id,'ver_metricas_financieras')
 and (public.has_perm(company_id,'ver_inventario') or public.has_perm(company_id,'crear_productos') or public.has_perm(company_id,'editar_productos'));
create view vf_costos_internos.warehouse_products with (security_barrier=true) as
 select id,company_id,cost from public.warehouse_products
 where company_id=(select public.my_company_id())
 and public.vf_advanced(company_id) and public.has_perm(company_id,'ver_metricas_financieras')
 and (public.has_perm(company_id,'ver_almacen') or public.has_perm(company_id,'gestionar_almacen'));
create view vf_costos_internos.suppliers with (security_barrier=true) as
 select id,company_id,total_spent from public.suppliers
 where company_id=(select public.my_company_id())
 and public.vf_advanced(company_id) and public.has_perm(company_id,'ver_metricas_financieras')
 and (public.has_perm(company_id,'ver_proveedores') or public.has_perm(company_id,'gestionar_proveedores'));
create view vf_costos_internos.supplier_sales with (security_barrier=true) as
 select id,company_id,unit_price,total,note from public.supplier_sales
 where company_id=(select public.my_company_id())
 and public.vf_advanced(company_id) and public.has_perm(company_id,'ver_metricas_financieras')
 and (public.has_perm(company_id,'ver_proveedores') or public.has_perm(company_id,'gestionar_proveedores'));
create view vf_costos_internos.assorted_lots with (security_barrier=true) as
 select id,company_id,unit_cost,total,note from public.assorted_lots
 where company_id=(select public.my_company_id())
 and public.vf_advanced(company_id) and public.has_perm(company_id,'ver_metricas_financieras')
 and (public.has_perm(company_id,'ver_proveedores') or public.has_perm(company_id,'gestionar_proveedores') or public.has_perm(company_id,'registrar_compras'));
create view vf_costos_internos.assorted_lot_items with (security_barrier=true) as
 select id,company_id,unit_cost from public.assorted_lot_items
 where company_id=(select public.my_company_id())
 and public.vf_advanced(company_id) and public.has_perm(company_id,'ver_metricas_financieras')
 and (public.has_perm(company_id,'ver_proveedores') or public.has_perm(company_id,'gestionar_proveedores') or public.has_perm(company_id,'registrar_compras'));
create view vf_costos_internos.product_history with (security_barrier=true) as
 select id,company_id,note from public.product_history
 where company_id=(select public.my_company_id())
 and (public.has_perm(company_id,'ver_inventario') or public.has_perm(company_id,'crear_productos') or public.has_perm(company_id,'editar_productos'))
 and (action not ilike '%compra%' or public.has_perm(company_id,'ver_metricas_financieras'));
create view vf_costos_internos.transactions with (security_barrier=true) as
 select id,company_id,unit_price,total,note,gross_amount,discount_amount,payment_split,
   case when public.has_perm(company_id,'ver_metricas_financieras') then unit_cost end as unit_cost,
   case when public.has_perm(company_id,'ver_metricas_financieras') then extra_cost end as extra_cost
 from public.transactions
 where company_id=(select public.my_company_id())
 and (public.has_perm(company_id,'ver_metricas_financieras') or
      (type in ('venta','devolucion_cliente') and public.has_perm(company_id,'registrar_ventas')));
revoke all on all tables in schema vf_costos_internos from public,anon,authenticated;
grant select on all tables in schema vf_costos_internos to authenticated;

-- La lista de columnas operativas es deliberadamente cerrada. Las nuevas
-- columnas deben ser clasificadas antes de incorporarlas a la vista.
do $migration$
declare r record; operativas text; protegidas text;
begin
 for r in select * from (values
 ('products','id,company_id,name,sku,description,category,price,stock,min_stock,status,created_at,updated_at,barcode,pack_qty,presentations,unit_type,base_unit_label,entry_date,expiry_date,brand,style_id,base_name,size,color,photos','cost'),
 ('warehouse_products','id,company_id,name,sku,description,pack_name,pack_qty,created_at,updated_at,unit_price,packs_per_case,units_per_pack,unit_type,entry_date,expiry_date,category,brand,style_id,base_name,size,color,photos,barcode,min_stock','cost'),
 ('suppliers','id,company_id,name,contact,phone,email,address,notes,total_orders,last_order,created_at,updated_at,ruc,status,products','total_spent'),
 ('supplier_sales','id,company_id,supplier,product,description,sku,qty,pack_name,pack_qty,status,warehouse_product_id,location_id,location_name,date,created_at,updated_at,supplier_id,product_id','unit_price,total,note'),
 ('assorted_lots','id,company_id,description,supplier_id,supplier_name,qty_total,qty_classified,payment_method,status,cancelled_at,cancelled_by,cancel_reason,created_by,date,created_at,updated_at','unit_cost,total,note'),
 ('assorted_lot_items','id,company_id,lot_id,destination,product_id,product_name,location_id,qty,created_by,created_at','unit_cost'),
 ('product_history','id,company_id,product_id,date,action,qty,user_name,created_at','note'),
 ('transactions','id,company_id,type,target,date,time,product,sku,description,qty,supplier,client,created_by,pack_mode,pack_qty,pack_name,base_unit_name,location_id,location_name,created_at,payment_method,supplier_id,lot_id,product_id,returned_qty,ref_transaction_id,extra_cost_type,promotion_name,ticket_id','unit_cost,unit_price,total,note,extra_cost,gross_amount,discount_amount,payment_split')
 ) as lista(tabla,operativas,protegidas) loop
   select string_agg(format('b.%I',campo),',') into operativas from unnest(string_to_array(r.operativas,',')) campo;
   select string_agg(format('f.%I',campo),',') into protegidas from unnest(string_to_array(r.protegidas,',')) campo;
   execute format('create view public.%I with (security_invoker=true,security_barrier=true) as
     select %s,%s from public.%I b left join vf_costos_internos.%I f using (company_id,id)
     where b.company_id=(select public.my_company_id()) and public.is_subscription_active(b.company_id)',
     'vf_read_'||r.tabla,operativas,protegidas,r.tabla,r.tabla);
   execute format('revoke all on public.%I from public,anon,authenticated','vf_read_'||r.tabla);
   execute format('grant select on public.%I to authenticated','vf_read_'||r.tabla);
 end loop;
end $migration$;

-- El resumen de inicio sigue siendo SECURITY INVOKER. La rentabilidad
-- conserva su comprobación interna de permiso, los costos quedan filtrados.
do $migration$
declare src text; patched text; fn regprocedure;
begin
 src:=pg_get_functiondef('public.dashboard_transactions_summary(uuid,date)'::regprocedure);
 patched:=replace(src,'from public.transactions','from public.vf_read_transactions');
 if patched=src then raise exception 'Se requiere el resumen de la versión 0059'; end if;
 execute patched;
 -- Nunca devolver el costo ponderado previo en una compra sin permiso,
 -- incluyendo la repetición de una solicitud guardada antes de este cambio.
 select oid::regprocedure into strict fn from pg_proc where pronamespace='public'::regnamespace
  and proname='record_garment_purchase' and has_function_privilege('authenticated',oid,'execute');
 src:=pg_get_functiondef(fn);
 if position('return v_idem_prev.result;' in src)=0 or position($x$'new_cost', v_new_cost$x$ in src)=0 then
   raise exception 'Firma de compra incompatible';
 end if;
 patched:=replace(src,'return v_idem_prev.result;',
   $x$return case when public.has_perm(p_company,'ver_metricas_financieras') then v_idem_prev.result else v_idem_prev.result-'new_cost' end;$x$);
 patched:=replace(patched,$x$'new_cost', v_new_cost$x$,
   $x$'new_cost', case when public.has_perm(p_company,'ver_metricas_financieras') then v_new_cost end$x$);
 execute patched;
end $migration$;
notify pgrst,'reload schema';

-- 0064_consultas.sql
-- El servidor aporta el actor autenticado. Un DNI/RUC interno no requiere SUNAT.
-- Evaluar perfil, vigencia, cupo y permisos en una misma instantánea.
create or replace function public.vf_can_lookup_document(p_company uuid, p_actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1
    from public.users u
    join auth.users a on a.id=u.id
    where u.id=p_actor and u.company_id=p_company and u.active
      and (a.raw_user_meta_data->>'must_change_password') is distinct from 'true'
      and public.is_subscription_active(p_company)
      and public.vf_has_seat(p_company,p_actor)
      and (
        u.role='owner'
        or u.permissions @> '{"registrar_ventas":true}'::jsonb
        or (public.vf_tier(p_company) in ('pro','max')
          and u.permissions @> '{"gestionar_proveedores":true}'::jsonb)
      )
  );
$$;
revoke all on function public.vf_can_lookup_document(uuid,uuid) from public,anon,authenticated;
grant execute on function public.vf_can_lookup_document(uuid,uuid) to service_role;
notify pgrst,'reload schema';

-- 0065_cierre_costos.sql

-- Etapa 1B. Aplicar al tener publicada la versión que usa vf_read_*.
-- Concesiones por columna, nunca SELECT de tabla completo. Realtime solo
-- invalida datos de la empresa. Los valores se recargan por las vistas.
do $migration$
declare t text; columnas text; todas text;
begin
 foreach t in array array['products','warehouse_products','suppliers','supplier_sales','assorted_lots','assorted_lot_items','transactions','product_history'] loop
   -- El lado izquierdo de la vista determina el conjunto operativo.
   select string_agg(format('%I',a.attname),',') into columnas
   from pg_attribute a where a.attrelid=format('public.%I','vf_read_'||t)::regclass
    and a.attnum>0 and not a.attisdropped and not exists (
      select from pg_attribute k where k.attrelid=format('vf_costos_internos.%I',t)::regclass
      and k.attnum>0 and not k.attisdropped and k.attname=a.attname and k.attname not in ('company_id','id'));
   select string_agg(format('%I',a.attname),',') into todas from pg_attribute a
    where a.attrelid=format('public.%I',t)::regclass and a.attnum>0 and not a.attisdropped;
   execute format('revoke select on public.%I from public,anon,authenticated',t);
   execute format('revoke select (%s) on public.%I from public,anon,authenticated',todas,t);
   execute format('grant select (%s) on public.%I to authenticated',columnas,t);
   execute format('alter table public.%I replica identity default',t);
   if exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
     execute format('alter publication supabase_realtime drop table public.%I',t);
     execute format('alter publication supabase_realtime add table public.%I (id,company_id)',t);
   end if;
 end loop;
end $migration$;

-- La política de escritura existente sigue controlando el rol. Las compras
-- autorizadas calculan el costo dentro de sus RPC SECURITY DEFINER.
create function public.vf_guard_cost_write() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if current_user in ('authenticated','anon') then
   if tg_op='UPDATE' and old.company_id is distinct from new.company_id then
     raise exception 'Empresa inválida' using errcode='42501';
   end if;
   if not public.has_perm(new.company_id,'ver_metricas_financieras') then
    if tg_op='UPDATE' or coalesce(new.cost,0)<>0 then
     raise exception 'Se requiere permiso financiero para editar costos' using errcode='42501';
    end if;
   end if;
 end if;
 return new;
end $$;
revoke all on function public.vf_guard_cost_write() from public,anon,authenticated;
create trigger vf_cost_products before insert or update of cost on public.products
 for each row execute function public.vf_guard_cost_write();
create trigger vf_cost_warehouse before insert or update of cost on public.warehouse_products
 for each row execute function public.vf_guard_cost_write();
-- Si algún privilegio heredado conserva la lectura de datos protegidos,
-- cancelar la operación completa antes de confirmar los cambios.
do $check$
declare r record;
begin
 if has_schema_privilege('authenticated','vf_costos_internos','usage') or
    has_schema_privilege('anon','vf_costos_internos','usage') then
   raise exception 'El esquema financiero debe mantenerse privado';
 end if;
 for r in select table_name, column_name from information_schema.columns
          where table_schema='vf_costos_internos' and column_name not in ('id','company_id') loop
   if has_column_privilege('authenticated','public.'||r.table_name,r.column_name,'select')
      or has_column_privilege('anon','public.'||r.table_name,r.column_name,'select')
      or not has_table_privilege('authenticated','public.vf_read_'||r.table_name,'select')
      or exists(select 1 from pg_publication_tables where pubname='supabase_realtime'
        and schemaname='public' and tablename=r.table_name and not (attnames <@ array['id','company_id']::name[])) then
     raise exception 'Revisar los permisos de %', r.table_name;
   end if;
 end loop;
end $check$;
notify pgrst,'reload schema';


-- 0066_rendimiento.sql
-- Índices para ordenar por empresa y clave de desempate. No se alteran permisos ni filas.
create index if not exists vf_products_page on public.products(company_id,name desc,id);
create index if not exists vf_warehouse_page on public.warehouse_products(company_id,name desc,id);
create index if not exists vf_stock_page on public.warehouse_stock(company_id,updated_at desc,id);
create index if not exists vf_purchase_page on public.transactions(company_id,created_at desc,id) where type='compra';
create index if not exists vf_adjustment_page on public.product_history(company_id,created_at desc,id) where action in ('Ajuste +','Ajuste -');
-- VF7 · Mantener el aislamiento por fila y evaluar permisos estables una vez por consulta.
-- ALTER POLICY preserva los roles, la modalidad y WITH CHECK de escritura.
-- Solo para el esquema de VestiFlow con 0065 aplicada.
do $$ begin
 if to_regprocedure('public.vf_guard_cost_write()') is null then raise exception 'Falta 0065'; end if;
end $$;
alter policy products_select on public.products using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_inventario')) or (select public.has_perm(public.my_company_id(),'crear_productos')) or (select public.has_perm(public.my_company_id(),'editar_productos'))));
alter policy product_history_select on public.product_history using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_inventario')) or (select public.has_perm(public.my_company_id(),'crear_productos')) or (select public.has_perm(public.my_company_id(),'editar_productos'))));
alter policy warehouse_products_select on public.warehouse_products using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_almacen')) or (select public.has_perm(public.my_company_id(),'gestionar_almacen'))));
alter policy vf_plan on public.warehouse_products using (
 company_id=(select public.my_company_id()) and (select public.vf_advanced(public.my_company_id())));
alter policy warehouse_stock_select on public.warehouse_stock using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_almacen')) or (select public.has_perm(public.my_company_id(),'gestionar_almacen'))));
alter policy vf_plan on public.warehouse_stock using (
 company_id=(select public.my_company_id()) and (select public.vf_advanced(public.my_company_id())));
alter policy warehouse_movements_select on public.warehouse_movements using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_almacen')) or (select public.has_perm(public.my_company_id(),'gestionar_almacen'))));
alter policy vf_plan on public.warehouse_movements using (
 company_id=(select public.my_company_id()) and (select public.vf_advanced(public.my_company_id())));
alter policy warehouse_locations_select on public.warehouse_locations using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_almacen')) or (select public.has_perm(public.my_company_id(),'gestionar_almacen'))));
alter policy vf_plan on public.warehouse_locations using (
 company_id=(select public.my_company_id()) and (select public.vf_advanced(public.my_company_id())));
alter policy transactions_select on public.transactions using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_metricas_financieras'))
     or (type in ('venta','devolucion_cliente') and (select public.has_perm(public.my_company_id(),'registrar_ventas')))
     or (type='compra' and (select public.has_perm(public.my_company_id(),'registrar_compras')))));
alter policy assorted_lots_select on public.assorted_lots using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_proveedores')) or (select public.has_perm(public.my_company_id(),'gestionar_proveedores')) or (select public.has_perm(public.my_company_id(),'registrar_compras'))));
alter policy vf_plan on public.assorted_lots using (
 company_id=(select public.my_company_id()) and (select public.vf_advanced(public.my_company_id())));
alter policy assorted_lot_items_select on public.assorted_lot_items using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_proveedores')) or (select public.has_perm(public.my_company_id(),'gestionar_proveedores')) or (select public.has_perm(public.my_company_id(),'registrar_compras'))));
alter policy vf_plan on public.assorted_lot_items using (
 company_id=(select public.my_company_id()) and (select public.vf_advanced(public.my_company_id())));
alter policy supplier_sales_select on public.supplier_sales using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_proveedores')) or (select public.has_perm(public.my_company_id(),'gestionar_proveedores'))));
alter policy vf_plan on public.supplier_sales using (
 company_id=(select public.my_company_id()) and (select public.vf_advanced(public.my_company_id())));
alter policy suppliers_select on public.suppliers using (
 company_id=(select public.my_company_id()) and ((select public.has_perm(public.my_company_id(),'ver_proveedores')) or (select public.has_perm(public.my_company_id(),'gestionar_proveedores'))));
alter policy vf_plan on public.suppliers using (
 company_id=(select public.my_company_id()) and (select public.vf_advanced(public.my_company_id())));

create or replace view vf_costos_internos.products with (security_barrier=true) as
 select id,company_id,cost from public.products
 where company_id=(select public.my_company_id())
 and (select public.has_perm(public.my_company_id(),'ver_metricas_financieras'))
 and ((select public.has_perm(public.my_company_id(),'ver_inventario')) or (select public.has_perm(public.my_company_id(),'crear_productos')) or (select public.has_perm(public.my_company_id(),'editar_productos')));
create or replace view vf_costos_internos.warehouse_products with (security_barrier=true) as
 select id,company_id,cost from public.warehouse_products
 where company_id=(select public.my_company_id())
 and (select public.vf_advanced(public.my_company_id())) and (select public.has_perm(public.my_company_id(),'ver_metricas_financieras'))
 and ((select public.has_perm(public.my_company_id(),'ver_almacen')) or (select public.has_perm(public.my_company_id(),'gestionar_almacen')));
create or replace view vf_costos_internos.suppliers with (security_barrier=true) as
 select id,company_id,total_spent from public.suppliers
 where company_id=(select public.my_company_id())
 and (select public.vf_advanced(public.my_company_id())) and (select public.has_perm(public.my_company_id(),'ver_metricas_financieras'))
 and ((select public.has_perm(public.my_company_id(),'ver_proveedores')) or (select public.has_perm(public.my_company_id(),'gestionar_proveedores')));
create or replace view vf_costos_internos.supplier_sales with (security_barrier=true) as
 select id,company_id,unit_price,total,note from public.supplier_sales
 where company_id=(select public.my_company_id())
 and (select public.vf_advanced(public.my_company_id())) and (select public.has_perm(public.my_company_id(),'ver_metricas_financieras'))
 and ((select public.has_perm(public.my_company_id(),'ver_proveedores')) or (select public.has_perm(public.my_company_id(),'gestionar_proveedores')));
create or replace view vf_costos_internos.assorted_lots with (security_barrier=true) as
 select id,company_id,unit_cost,total,note from public.assorted_lots
 where company_id=(select public.my_company_id())
 and (select public.vf_advanced(public.my_company_id())) and (select public.has_perm(public.my_company_id(),'ver_metricas_financieras'))
 and ((select public.has_perm(public.my_company_id(),'ver_proveedores')) or (select public.has_perm(public.my_company_id(),'gestionar_proveedores')) or (select public.has_perm(public.my_company_id(),'registrar_compras')));
create or replace view vf_costos_internos.assorted_lot_items with (security_barrier=true) as
 select id,company_id,unit_cost from public.assorted_lot_items
 where company_id=(select public.my_company_id())
 and (select public.vf_advanced(public.my_company_id())) and (select public.has_perm(public.my_company_id(),'ver_metricas_financieras'))
 and ((select public.has_perm(public.my_company_id(),'ver_proveedores')) or (select public.has_perm(public.my_company_id(),'gestionar_proveedores')) or (select public.has_perm(public.my_company_id(),'registrar_compras')));
create or replace view vf_costos_internos.product_history with (security_barrier=true) as
 select id,company_id,note from public.product_history
 where company_id=(select public.my_company_id())
 and ((select public.has_perm(public.my_company_id(),'ver_inventario')) or (select public.has_perm(public.my_company_id(),'crear_productos')) or (select public.has_perm(public.my_company_id(),'editar_productos')))
 and (action not ilike '%compra%' or (select public.has_perm(public.my_company_id(),'ver_metricas_financieras')));
create or replace view vf_costos_internos.transactions with (security_barrier=true) as
 select id,company_id,unit_price,total,note,gross_amount,discount_amount,payment_split,
   case when (select public.has_perm(public.my_company_id(),'ver_metricas_financieras')) then unit_cost end as unit_cost,
   case when (select public.has_perm(public.my_company_id(),'ver_metricas_financieras')) then extra_cost end as extra_cost
 from public.transactions
 where company_id=(select public.my_company_id())
 and ((select public.has_perm(public.my_company_id(),'ver_metricas_financieras')) or
      (type in ('venta','devolucion_cliente') and (select public.has_perm(public.my_company_id(),'registrar_ventas'))));
-- La lista de columnas operativas es deliberadamente cerrada. Las nuevas
-- columnas deben ser clasificadas antes de incorporarlas a la vista.
do $migration$
declare r record; operativas text; protegidas text;
begin
 for r in select * from (values
 ('products','id,company_id,name,sku,description,category,price,stock,min_stock,status,created_at,updated_at,barcode,pack_qty,presentations,unit_type,base_unit_label,entry_date,expiry_date,brand,style_id,base_name,size,color,photos','cost'),
 ('warehouse_products','id,company_id,name,sku,description,pack_name,pack_qty,created_at,updated_at,unit_price,packs_per_case,units_per_pack,unit_type,entry_date,expiry_date,category,brand,style_id,base_name,size,color,photos,barcode,min_stock','cost'),
 ('suppliers','id,company_id,name,contact,phone,email,address,notes,total_orders,last_order,created_at,updated_at,ruc,status,products','total_spent'),
 ('supplier_sales','id,company_id,supplier,product,description,sku,qty,pack_name,pack_qty,status,warehouse_product_id,location_id,location_name,date,created_at,updated_at,supplier_id,product_id','unit_price,total,note'),
 ('assorted_lots','id,company_id,description,supplier_id,supplier_name,qty_total,qty_classified,payment_method,status,cancelled_at,cancelled_by,cancel_reason,created_by,date,created_at,updated_at','unit_cost,total,note'),
 ('assorted_lot_items','id,company_id,lot_id,destination,product_id,product_name,location_id,qty,created_by,created_at','unit_cost'),
 ('product_history','id,company_id,product_id,date,action,qty,user_name,created_at','note'),
 ('transactions','id,company_id,type,target,date,time,product,sku,description,qty,supplier,client,created_by,pack_mode,pack_qty,pack_name,base_unit_name,location_id,location_name,created_at,payment_method,supplier_id,lot_id,product_id,returned_qty,ref_transaction_id,extra_cost_type,promotion_name,ticket_id','unit_cost,unit_price,total,note,extra_cost,gross_amount,discount_amount,payment_split')
 ) as lista(tabla,operativas,protegidas) loop
   select string_agg(format('b.%I',campo),',') into operativas from unnest(string_to_array(r.operativas,',')) campo;
   select string_agg(format('f.%I',campo),',') into protegidas from unnest(string_to_array(r.protegidas,',')) campo;
   execute format('create or replace view public.%I with (security_invoker=true,security_barrier=true) as
     select %s,%s from public.%I b left join lateral (select * from vf_costos_internos.%I c where c.company_id=b.company_id and c.id=b.id offset 0) f on true
     where b.company_id=(select public.my_company_id()) and (select public.is_subscription_active(public.my_company_id())) %s',
     'vf_read_'||r.tabla,operativas,protegidas,r.tabla,r.tabla,
     case when r.tabla in ('products','warehouse_products','suppliers') then 'order by b.name desc,b.id'
       when r.tabla in ('transactions','product_history') then 'order by b.created_at desc,b.id'
       else '' end);
   execute format('revoke all on public.%I from public,anon,authenticated','vf_read_'||r.tabla);
   execute format('grant select on public.%I to authenticated','vf_read_'||r.tabla);
 end loop;
end $migration$;

notify pgrst,'reload schema';

CREATE OR REPLACE FUNCTION public.dashboard_transactions_summary(p_company uuid, p_client_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_date date := coalesce(p_client_date, (now() at time zone 'America/Lima')::date);
  v_result jsonb;
begin
  select jsonb_build_object(
    'profit',public.vf_day_profit(p_company,v_date),
    'salesToday', (
      select jsonb_build_object('gross',coalesce(sum(total) filter(where type='venta'),0),
                                'returns',coalesce(sum(total) filter(where type='devolucion_cliente'),0),
                                'discounts',coalesce(sum(discount_amount) filter(where type='venta'),0),
                                'count', count(distinct coalesce(ticket_id,id)) filter (where type = 'venta'),
                                'total', coalesce(sum(case when type = 'venta' then total else -total end), 0))
      from public.vf_read_transactions
      where company_id = p_company and type in ('venta', 'devolucion_cliente') and date = v_date
    ),
    'purchasesToday', (
      select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0))
      from public.vf_read_transactions
      where company_id = p_company and type = 'compra' and date = v_date
    ),
    'recent', (
      select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) from (
        select id, type, date, product, sku, qty, total, client, supplier, created_at
        from public.vf_read_transactions
        where company_id = p_company and type in ('venta', 'compra', 'devolucion_cliente')
        order by created_at desc
        limit 5
      ) r
    ),
    -- Solo cantidades operativas bajo RLS. No se consultan importes para el ranking.
    'topProductsAgg', (
      with grouped as (
        select coalesce(nullif(sku,''), product) as key, max(product) as name,
               sum(case when type='venta' then qty else -qty end) as qty
        from public.transactions
        where company_id=p_company and company_id=(select public.my_company_id())
          and (select public.is_subscription_active(public.my_company_id()))
          and type in ('venta','devolucion_cliente')
        group by coalesce(nullif(sku,''),product)
      ), ranked as (
        select *,row_number() over w as pos,count(*) over () as n
        from grouped where qty>0 window w as (order by qty desc,key)
      )
      select coalesce(jsonb_agg(jsonb_build_object('key',key,'name',name,'qty',qty) order by pos),'[]'::jsonb)
      from ranked where pos<=7 or pos>n-7
    )
  ) into v_result;
  return v_result;
end;
$function$;


-- 0067_resolver_venta.sql
-- Resolver una respuesta perdida sin cobrar de nuevo. Comparte el cerrojo y
-- el registro de idempotencia de vf_ops. Nunca elimina ni revierte una venta.
create or replace function public.vf_resolver_venta(p_company uuid,p_request uuid)
returns text language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare u uuid:=auth.uid(); prev public.vf_log%rowtype;
begin
 if u is null or p_company is null or p_request is null
    or public.is_same_company(p_company) is not true
    or public.is_subscription_active(p_company) is not true
    or public.has_perm(p_company,'registrar_ventas') is not true
 then raise exception 'Sin acceso a esta operación'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||p_company,0));
 select * into prev from public.vf_log where tenant=p_company and request=p_request;
 if found then
   if prev.actor<>u or prev.action not in ('sale','sale_closed') then
     raise exception 'Sin acceso a esta operación';
   end if;
   return case when prev.action='sale' then 'confirmed' else 'closed' end;
 end if;
 -- Si la solicitud original sigue en tránsito, impedir que llegue tarde
 -- después de que el operador haya iniciado un intento nuevo.
 insert into public.vf_log(tenant,request,actor,action,payload,result)
 values(p_company,p_request,u,'sale_closed','{}','{}');
 return 'closed';
end $$;
revoke all on function public.vf_resolver_venta(uuid,uuid) from public,anon,authenticated;
grant execute on function public.vf_resolver_venta(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
-- 2.28.0. Mantiene los permisos y la lógica transaccional de vf_ops.
begin;
set local lock_timeout='5s';
do $migration$
declare
 def text:=pg_get_functiondef('public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure);
 before_patch text;
 patch record;
begin
 if strpos(def,'/* vf0068 */')>0 then return; end if;
 for patch in select * from (values
 ($old$if public.vf_tier(c)='start' and (a in ('promo','toggle','reserve','deposit','cancel','refund_excess') or (a in ('quote','sale') and rid is not null))$old$,
  $new$/* vf0068 */ if public.vf_tier(c)='start' and a in ('promo','toggle','reserve','deposit')$new$),
 ($old$'canReserve',sell and public.vf_tier(c)<>'start'$old$,
  $new$'canReserve',sell and public.vf_tier(c)<>'start','closeOnly',sell and public.vf_tier(c)='start'$new$),
 ($old$from vf_records v where tenant=c and public.vf_tier(c)<>'start' and ($old$,
  $new$from vf_records v where tenant=c and (public.vf_tier(c)<>'start' or (sell and kind='hold' and state='active')) and ($new$),
 ($old$company_id=co.id and status in ('unknown','refund_failed','charged')$old$,
  $new$company_id=co.id and (status in ('unknown','refund_failed','charged') or (status='pending' and created_at<=now()-interval '30 minutes'))$new$),
 ($old$'payments',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t)$old$,
  $new$'reviewPayments',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at,t.id),'[]') from
     (select id,company_id,created_at,amount_cents,currency_code,status,gateway,charge_id
      from subscription_payments where status in ('unknown','refund_failed','charged')
       or (status='pending' and created_at<=now()-interval '30 minutes')
      order by created_at,id limit 100)t),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc),'[]') from
      (select id,company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t)$new$)
 ) patches(src,dst) loop
    before_patch:=def;
    def:=replace(def,patch.src,patch.dst);
    if def=before_patch then raise exception '0068 requiere la versión anterior de vf_ops. Verifica el historial de migraciones.'; end if;
 end loop;
 execute def;
end $migration$;
notify pgrst,'reload schema';
commit;

begin;
-- 0069 · VestiFlow v1. No cambia registros ni pagos.
create or replace function public.vf_seats(c uuid) returns int language sql stable security definer set search_path='' as $$
 select case public.vf_tier(c) when 'start' then 2 when 'pro' then 4 else 10 end
$$;
create or replace function public.vf_limits() returns trigger language plpgsql security definer set search_path='' as $$
declare c uuid:=new.company_id; tier text; used int; new_delta int; old_delta int;
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||c::text,0));
 if tg_table_name='users' then
   if new.active and (tg_op='INSERT' or not old.active or old.company_id<>c)
     and (select count(*) from public.users where company_id=c and active)>=public.vf_seats(c)
     then raise exception 'Alcanzaste el límite de usuarios. Desactiva una cuenta o mejora tu plan.'; end if;
   if new.role<>'owner' and public.vf_tier(c)='start' and (tg_op='INSERT' or old.permissions is distinct from new.permissions)
     and exists(select from jsonb_each(new.permissions) where key not in ('ver_inventario','registrar_ventas') and value<>'false'::jsonb)
     then raise exception 'Start solo admite un vendedor básico. Mejora a Pro para personalizar permisos.'; end if;

 else
   tier:=public.vf_tier(c);
   if tier='start' and tg_table_name='products' and (tg_op='INSERT' or old.company_id<>c) then
     if (select count(*) from public.products where company_id=c)>=200 then
       raise exception 'Start admite hasta 200 variantes. Mejora a Pro para agregar más.';
     end if;
   elsif tier='pro' then
     -- Recuento previo sin la fila editada. Cada par piso/almacén ocupa un solo cupo.
     with rows_by_side as (
       select lower(btrim(sku)) k, true floor_row from public.products
        where company_id=c and (tg_op='INSERT' or tg_table_name<>'products' or id<>old.id)
       union all
       select lower(btrim(sku)),false from public.warehouse_products
        where company_id=c and (tg_op='INSERT' or tg_table_name<>'warehouse_products' or id<>old.id)
     ), counts as (
       select k,count(*) filter(where floor_row) a,count(*) filter(where not floor_row) b
       from rows_by_side group by k
     ), totals as (
       select k,case when coalesce(k,'')='' then a+b else greatest(a,b) end qty,
         case when coalesce(k,'')='' then 1
              when tg_table_name='products' then (a>=b)::int else (b>=a)::int end delta
       from counts
     )
     select coalesce(sum(qty),0),coalesce(max(delta) filter(where k=lower(btrim(new.sku))),1),
       coalesce(max(delta) filter(where k=lower(btrim(old.sku))),1)
       into used,new_delta,old_delta from totals;
     if used>=400 and new_delta=1 and (tg_op='INSERT' or old.company_id<>c or old_delta=0) then
       raise exception 'Pro admite hasta 400 variantes. Mejora a Max para agregar más.';
     end if;
   end if;
 end if;
 return new;
end $$;
drop trigger if exists vf_catalog_cap on public.products;
create trigger vf_catalog_cap before insert or update of company_id,sku on public.products for each row execute function public.vf_limits();
drop trigger if exists vf_warehouse_catalog_cap on public.warehouse_products;
create trigger vf_warehouse_catalog_cap before insert or update of company_id,sku on public.warehouse_products for each row execute function public.vf_limits();
commit;
-- Solo altas nuevas. Conservar las fechas de empresas existentes.
do $trial$
declare body text; signature regprocedure:='public.create_company(text,text,text,text)'::regprocedure;
begin
  body:=pg_get_functiondef(signature);
  if strpos(body,'interval ''10 days''')>0 then
    execute replace(body,'interval ''10 days''','interval ''7 days''');
  elsif strpos(body,'interval ''7 days''')=0 then
    raise exception 'Versión no reconocida de create_company. Revisar antes de cambiar la prueba.';
  end if;
end $trial$;
-- Conservar los tickets y el nombre pactado en cada venta.
do $migration$
declare
 def text:=pg_get_functiondef('public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure);
 olddef text;
 patch record;
begin
 if strpos(def,'/* vf0076 */')>0 then return;end if;
 for patch in select * from (values
 ($a$'promo','toggle','reserve'$a$,$b$'promo','toggle','remove_promo','reserve'$b$),
 ($a$kind='promo' and (own or sell)$a$,$b$kind='promo' and state<>'deleted' and (own or sell)$b$),
 ($a$elsif a='toggle' and own then$a$,$b$elsif a='remove_promo' and own then /* vf0076 */
    update vf_records set state='deleted' where tenant=c and id=rid and kind='promo' and state in ('active','paused');
    if not found then raise exception 'La promoción ya no está disponible.'; end if;
    outp:=jsonb_build_object('removed',true);
 elsif a='toggle' and own then$b$),
 ($a$end where id=rid and tenant=c and kind='promo';$a$,$b$end where id=rid and tenant=c and kind='promo' and state in ('active','paused')
      and ((data->>'end')::date + coalesce(nullif(data->>'endHour','')::time,time '23:59:59.999999')) >= (now() at time zone 'America/Lima');$b$)
 ) v(src,dst) loop
  olddef:=def;
  def:=replace(def,patch.src,patch.dst);
  if olddef=def then raise exception 'Revisar versión de vf_ops antes de instalar 0076';end if;
 end loop;
 execute def;
end $migration$;

-- Solo dos indicadores, sin exponer información del cliente ni el contenido del ticket.
create or replace view vf_costos_internos.ticket_flags with (security_barrier=true) as
 select tenant,id, (data->>'hold' is not null) as is_reservation,
 (data->>'campaign' is not null) as has_promotion
 from public.vf_records
 where kind='ticket' and tenant=(select public.my_company_id())
 and (select public.is_subscription_active(public.my_company_id()))
 and ((select public.has_perm(public.my_company_id(),'registrar_ventas'))
   or (select public.has_perm(public.my_company_id(),'ver_metricas_financieras')));
revoke all on vf_costos_internos.ticket_flags from public,anon,authenticated;
grant select on vf_costos_internos.ticket_flags to authenticated;
do $view$
declare original text;
begin
 if exists(select from pg_attribute where attrelid='public.vf_read_transactions'::regclass and attname='is_reservation' and not attisdropped) then return;end if;
 original:=rtrim(pg_get_viewdef('public.vf_read_transactions'::regclass),E'; \n\t');
 execute format($v$create or replace view public.vf_read_transactions with (security_invoker=true,security_barrier=true) as
 select t.*, flags.is_reservation,flags.has_promotion from (%s) t
 left join lateral (
  select f.is_reservation,f.has_promotion from vf_costos_internos.ticket_flags f
  where t.type='venta' and f.tenant=t.company_id and f.id=t.ticket_id offset 0
 ) flags on true$v$,original);
end $view$;
notify pgrst,'reload schema';
-- Las suscripciones existentes conservan su tarifa incluso al cambiar de nivel.
alter table public.subscriptions add column if not exists legacy_pricing boolean not null default true;
alter table public.subscriptions alter column legacy_pricing set default false;
alter table public.subscription_payments drop constraint vf_pending_price;
alter table public.subscription_payments add constraint vf_pending_price check
(status<>'pending' or (amount_cents is not null and amount_cents in
(4900,7400,9900,12400,14900,5990,8980,11990,14980,18990))) not valid;

-- Evita nuevos cobros de una versión anterior con una tarifa incompatible.
create or replace function public.vf_check_price() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='pending' and (new.amount_cents in (4900,7400,9900,12400,14900))
   is distinct from (select legacy_pricing from public.subscriptions where company_id=new.company_id)
 then raise exception 'Tarifa desactualizada. Actualiza la página antes de pagar.' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function public.vf_check_price() from public,anon,authenticated;
drop trigger if exists vf_check_price on public.subscription_payments;
create trigger vf_check_price before insert on public.subscription_payments for each row execute function public.vf_check_price();

do $patch$
declare
 f text:=pg_get_functiondef('public.apply_subscription_payment(uuid,text,text,integer,text,integer,uuid)'::regprocedure);
 a text:=pg_get_functiondef('public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure);
begin
 if strpos(f,'18990')=0 then
 f:=replace(f,'4900,7400,9900,12400,14900','4900,7400,9900,12400,14900,5990,8980,11990,14980,18990');
 f:=replace(replace(replace(f,'(4900,7400)','(4900,7400,5990,8980)'),'(9900,12400)','(9900,12400,11990,14980)'),'(7400,12400)','(7400,12400,8980,14980)');
 if strpos(f,'18990')=0 or strpos(f,'7400,12400,8980')=0 or strpos(f,'7400,5990')=0 or strpos(f,'12400,11990')=0 then raise exception 'Revisar versión de pagos'; end if;
 execute f;
 end if;
 if strpos(a,'s.legacy_pricing')=0 then
 a:=replace(a,'s.status,s.periods,s.paid_until','s.status,s.periods,s.legacy_pricing,s.paid_until');
 if strpos(a,'s.legacy_pricing')=0 then raise exception 'Revisar versión de administración'; end if;
 execute a;
 end if;
end $patch$;
notify pgrst,'reload schema';
-- La cuota limita variantes. En el límite exacto aún se permite reponer.
create or replace function vf_costos_internos.exceso_catalogo(c uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare tier text:=public.vf_tier(c);
begin
 if tier='max' then return false; end if;
 if tier='start' then
  return exists(select 1 from public.products where company_id=c offset 200 limit 1);
 end if;
 -- La mayoría de tiendas no requiere agrupar SKU. Acotar los escaneos por lado.
 if exists(select 1 from public.products where company_id=c offset 400 limit 1)
 or exists(select 1 from public.warehouse_products where company_id=c offset 400 limit 1)
 then return true; end if;
 return (with items as (
   select nullif(lower(btrim(sku)),'') k,true piso from public.products where company_id=c
   union all
   select nullif(lower(btrim(sku)),''),false from public.warehouse_products where company_id=c
 ), grupos as (
   select case when k is null then count(*) else greatest(count(*) filter(where piso),count(*) filter(where not piso)) end n
   from items group by k
 ) select coalesce(sum(n),0)>400 from grupos);
end $$;
revoke all on function vf_costos_internos.exceso_catalogo(uuid) from public,anon,authenticated;

-- Autorización privada de un solo uso. Se crea y consume dentro de la misma
-- transacción de devolución. No se aceptan banderas enviadas por el navegador.
create table if not exists vf_costos_internos.retorno_stock(
 operacion xid8 primary key, empresa uuid not null, producto uuid not null, cantidad numeric not null check(cantidad>0)
);
revoke all on vf_costos_internos.retorno_stock from public,anon,authenticated;
alter table vf_costos_internos.retorno_stock enable row level security;

create or replace function vf_costos_internos.validar_reposicion()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not vf_costos_internos.exceso_catalogo(new.company_id) then return new; end if;
 if tg_table_name='products' and tg_op='UPDATE' then
  delete from vf_costos_internos.retorno_stock where operacion=pg_current_xact_id()
   and empresa=new.company_id and producto=new.id and cantidad=new.stock-old.stock;
  if found then return new; end if;
 end if;
 raise exception 'Superaste el límite de variantes. Puedes vender y registrar devoluciones. Para reponer, reduce el catálogo o mejora tu plan.';
end $$;
revoke all on function vf_costos_internos.validar_reposicion() from public,anon,authenticated;
drop trigger if exists vf_reponer on public.products;
create trigger vf_reponer after update on public.products for each row
 when(new.stock>coalesce(old.stock,0)) execute function vf_costos_internos.validar_reposicion();
-- AFTER evita tratar la rama UPDATE de un UPSERT como una entrada.
drop trigger if exists vf_reponer on public.warehouse_stock;
create trigger vf_reponer after update on public.warehouse_stock for each row
 when(new.qty>coalesce(old.qty,0)) execute function vf_costos_internos.validar_reposicion();
drop trigger if exists vf_entrada on public.warehouse_stock;
create trigger vf_entrada after insert on public.warehouse_stock for each row
 when(new.qty>0) execute function vf_costos_internos.validar_reposicion();

do $patch$
declare
 f text:=pg_get_functiondef('public.record_customer_return(uuid,uuid,numeric,boolean,text,text,text,date,text,uuid)'::regprocedure);
 cap text:=pg_get_functiondef('public.vf_limits()'::regprocedure);
begin
 if strpos(f,'/* vf0078 */')=0 then
 f:=replace(f,'v_new := v_stock + p_qty;', $return$
    v_new := v_stock + p_qty;
    /* vf0078 */
    if vf_costos_internos.exceso_catalogo(p_company) then
      insert into vf_costos_internos.retorno_stock values(pg_current_xact_id(),p_company,v_product_id,p_qty);
    end if;$return$);
 if strpos(f,'/* vf0078 */')=0 then raise exception 'Revisar versión de devoluciones'; end if;
 execute f;
 end if;
 if strpos(cap,'/* vf0078 */')=0 then
 cap:=replace(cap,'if used>=400 and new_delta=1', $cap$
     /* vf0078 */ if used>400 and (tg_op='INSERT' or old.company_id<>c) then
       raise exception 'Superaste las 400 variantes de Pro. Reduce tu catálogo o mejora a Max.';
     end if;
     if used>=400 and new_delta=1$cap$);
 if strpos(cap,'/* vf0078 */')=0 then raise exception 'Revisar versión del catálogo'; end if;
 execute cap;
 end if;
end $patch$;

-- Los lotes sin clasificar ya representan una compra, aunque aún no tengan SKU.
drop trigger if exists vf_entrada_lote on public.assorted_lots;
create trigger vf_entrada_lote after insert on public.assorted_lots for each row
 execute function vf_costos_internos.validar_reposicion();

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
-- Conservar las reglas de venta, caja e idempotencia de la instalación activa.
do $migration$
declare
 v text:=pg_get_functiondef('public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure);
 r text:=pg_get_functiondef('public.record_customer_return(uuid,uuid,numeric,boolean,text,text,text,date,text,uuid)'::regprocedure);
begin
 if strpos(v,'/* vf0080 */')=0 then
   v:=replace(v,$old$promotion_name=quote1->>'promo',$old$,
    $new$/* vf0080 */ promotion_name=case when (line->>'discount')::numeric>0 then nullif(quote1->>'promo','') end,$new$);
   if strpos(v,'/* vf0080 */')=0 then raise exception 'Revisa la versión de vf_ops antes de aplicar 0080'; end if;
   execute v;
 end if;
 if strpos(r,'/* vf0080 */')=0 then
   r:=replace(r,'coalesce(p_client_date, current_date)', $new$coalesce(p_client_date,(now() at time zone 'America/Lima')::date)$new$);
   r:=replace(r,$old$coalesce(p_client_time, to_char(now(),'HH24:MI'))$old$,
     $new$/* vf0080 */ coalesce(nullif(btrim(p_client_time),''),to_char(now() at time zone 'America/Lima','HH24:MI'))$new$);
   if strpos(r,'/* vf0080 */')=0 or strpos(r,$date$(now() at time zone 'America/Lima')::date$date$)=0 then
     raise exception 'Revisa la versión de record_customer_return antes de aplicar 0080';
   end if;
   execute r;
 end if;
end $migration$;

-- La promoción pertenece a las líneas bonificadas. Una reserva sigue vinculada al ticket.
create or replace view public.vf_read_transactions with (security_invoker=true,security_barrier=true) as
 select b.id,b.company_id,b.type,b.target,b.date,b.time,b.product,b.sku,b.description,b.qty,b.supplier,b.client,
 b.created_by,b.pack_mode,b.pack_qty,b.pack_name,b.base_unit_name,b.location_id,b.location_name,b.created_at,
 b.payment_method,b.supplier_id,b.lot_id,b.product_id,b.returned_qty,b.ref_transaction_id,b.extra_cost_type,
 case when f.discount_amount>0 then b.promotion_name end as promotion_name,b.ticket_id,
 f.unit_cost,f.unit_price,f.total,f.note,f.extra_cost,f.gross_amount,f.discount_amount,f.payment_split,
 flags.is_reservation,coalesce(f.discount_amount>0 and flags.has_promotion,false) as has_promotion
 from public.transactions b
 left join lateral (select * from vf_costos_internos.transactions c
  where c.company_id=b.company_id and c.id=b.id offset 0) f on true
 left join lateral (select x.is_reservation,x.has_promotion from vf_costos_internos.ticket_flags x
  where b.type='venta' and x.tenant=b.company_id and x.id=b.ticket_id offset 0) flags on true
 where b.company_id=(select public.my_company_id()) and (select public.is_subscription_active(public.my_company_id()))
 order by b.created_at desc,b.id;
notify pgrst,'reload schema';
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

-- 0083. Precios por bloques, combos repetibles e historial bajo demanda.
create index if not exists vf_ticket_campaign on public.vf_records(tenant,(data->>'campaign')) where kind='ticket';
CREATE OR REPLACE FUNCTION public.vf_price(c uuid, b jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare item jsonb; prod products%rowtype; pres jsonb; q numeric; price numeric; mult numeric;
 lines jsonb:='[]'; gross numeric:=0; best numeric:=0; campaign uuid; disc numeric; title text:=''; rule record; r jsonb;
 eligible numeric; n numeric; block_size integer; pairs numeric; hint text; val numeric; line jsonb; picked jsonb:='[]'; ids jsonb;
 remaining numeric; net numeric; share numeric; result jsonb:='[]'; localtimepe timestamp:=now() at time zone 'America/Lima';
begin
 if jsonb_typeof(b->'cart') is distinct from 'array' or jsonb_array_length(b->'cart') not between 1 and 200 then raise exception 'Carrito inválido'; end if;
 for item in select * from jsonb_array_elements(b->'cart') loop
   select * into strict prod from products where company_id=c and id=(item->>'id')::uuid;
   q:=(item->>'qty')::numeric;
   if prod.unit_type='peso' and round(q,3)<>q then raise exception 'Usa hasta tres decimales'; end if;
   if q is null or q<=0 or q>1000000 or round(q,3)<>q or (prod.unit_type is distinct from 'peso' and q<>trunc(q)) then raise exception 'Cantidad inválida'; end if;
   select x into pres from jsonb_array_elements(coalesce(prod.presentations,'[]')) x where x->>'id'=item->>'presentationId' limit 1;
   mult:=case when item->>'presentationId'='legacy_pack' then greatest(prod.pack_qty,1) else coalesce((pres->>'multiplier')::numeric,1) end;
   price:=case when item->>'presentationId'='legacy_pack' then prod.price*mult else coalesce((pres->>'price')::numeric,prod.price) end;
   if price<=0 or mult<=0 then raise exception 'Revisa presentación y precio'; end if;
   gross:=gross+round(price*q,2);
   lines:=lines||jsonb_build_array(jsonb_build_object('id',prod.id,'name',prod.name,'sku',prod.sku,'qty',q,'presentationId',item->>'presentationId','units',q*mult,
    'price',price,'gross',round(price*q,2),'category',prod.category,'brand',prod.brand,'size',prod.size,'color',prod.color,'idx',jsonb_array_length(lines)));
 end loop;
 if gross<=0 then raise exception 'Total inválido'; end if;
 for rule in select * from vf_records where tenant=c and kind='promo' and state='active' and (select public.vf_tier(c))<>'start'
   and (data->>'start')::date<=localtimepe::date and (data->>'end')::date>=localtimepe::date order by created,id loop
   r:=rule.data;
   if r->>'birth'='yes' or coalesce(r->>'perCustomer','') not in ('','0') then continue; end if;
   if nullif(r->>'startHour','') is not null and localtimepe::time < (r->>'startHour')::time then continue; end if;
   if nullif(r->>'endHour','') is not null and localtimepe >= localtimepe::date + (r->>'endHour')::time + interval '1 minute' then continue; end if;
   if coalesce(nullif(r->>'limit','')::int,0)>0 and
     (select count(*) from vf_records where tenant=c and kind='ticket' and data->>'campaign'=rule.id::text)>=(r->>'limit')::int then hint:='Se agotaron los usos de una campaña.';continue; end if;
   if localtimepe::date not between (r->>'start')::date and (r->>'end')::date or gross<(r->>'minimum')::numeric
     then continue; end if;
   select sum((x->>'gross')::numeric),sum((x->>'qty')::numeric),jsonb_agg(x->'idx')
    into eligible,n,ids from jsonb_array_elements(lines) x
    where (coalesce(r->>'product','')='' or x->>'id' in (r->>'product',r->>'second'))
    and (coalesce(r->>'category','')='' or x->>'category'=r->>'category')
    and (coalesce(r->>'brand','')='' or x->>'brand'=r->>'brand')
    and (coalesce(r->>'size','')='' or x->>'size'=r->>'size')
    and (coalesce(r->>'color','')='' or x->>'color'=r->>'color')
    and (nullif(r->>'idle','') is null or (
      exists(select 1 from products where company_id=c and id=(x->>'id')::uuid and created_at::date<=localtimepe::date-(r->>'idle')::int)
      and not exists(select 1 from transactions where company_id=c and product_id=(x->>'id')::uuid and type='venta' and date>localtimepe::date-(r->>'idle')::int)
    ));
   if n is null or eligible<=0 or n<(r->>'qty')::numeric then hint:=coalesce(hint,'Revisa las variantes elegibles y la cantidad mínima.');continue; end if;
   val:=(r->>'value')::numeric;
   if r->>'mode' in ('2x1','3x2','second') then
     block_size:=case when r->>'mode'='3x2' then 3 else 2 end;
     -- Cada posición múltiplo del tamaño de bloque corresponde al artículo más barato de ese grupo.
     -- Sumar por líneas evita generar una fila por unidad.
     select coalesce(sum((floor(running/block_size)-floor((running-amount)/block_size))*unit_price),0)
     into disc from (
       select (z->>'qty')::numeric amount, (z->>'price')::numeric unit_price,
         sum((z->>'qty')::numeric) over(order by (z->>'price')::numeric desc,(z->>'idx')::int rows unbounded preceding) running
       from jsonb_array_elements(lines) z where ids @> jsonb_build_array(z->'idx')
     ) ranked;
     if r->>'mode'='second' then disc:=disc*val/100; end if;
   elsif r->>'mode'='combo' then
     select least(coalesce(sum((z->>'qty')::numeric) filter(where z->>'id'=r->>'product'),0),
                  coalesce(sum((z->>'qty')::numeric) filter(where z->>'id'=r->>'second'),0))
       into pairs from jsonb_array_elements(lines) z where ids @> jsonb_build_array(z->'idx');
     select coalesce(sum(greatest(0,least(amount,floor(pairs)-before_qty))*unit_price),0)-floor(pairs)*val
       into disc from (
         select (z->>'qty')::numeric amount,(z->>'price')::numeric unit_price,
           sum((z->>'qty')::numeric) over(partition by z->>'id' order by (z->>'price')::numeric desc,(z->>'idx')::int rows unbounded preceding)-(z->>'qty')::numeric before_qty
         from jsonb_array_elements(lines) z where ids @> jsonb_build_array(z->'idx')
       ) ranked;
     if pairs<1 then hint:='Selecciona al menos una unidad de cada variante del combo.'; end if;
   else
   disc:=case r->>'mode'
    when 'percent' then eligible*val/100 when 'fixed' then val


    when 'wholesale' then eligible-val*n
    when 'bundle' then case when n=(r->>'qty')::numeric then eligible-val else 0 end

    else 0 end;
   end if;
   disc:=round(disc,2);
   if disc>=eligible then
     hint:='El descuento debe ser menor que el subtotal de las prendas elegibles. Agrega más unidades o reduce el importe.';
     continue;
   end if;
   if nullif(r->>'margin','') is not null and exists(
      select 1 from jsonb_array_elements(lines) z join products pr on pr.id=(z->>'id')::uuid
      where pr.company_id=c and ids @> jsonb_build_array(z->'idx')
      and (pr.cost<=0 or (z->>'units')::numeric*pr.cost >
        trunc((z->>'gross')::numeric*(1-disc/eligible),2)*(1-(r->>'margin')::numeric/100))
    ) then hint:='El descuento no alcanza el margen mínimo o falta el costo de una prenda.';continue; end if;
   if disc>best and disc<eligible and not exists(select 1 from jsonb_array_elements(lines) z where ids @> jsonb_build_array(z->'idx') and (z->>'gross')::numeric*(1-disc/eligible)<0.005) then best:=disc; title:=r->>'name'; picked:=ids;campaign:=rule.id; end if;
 end loop;
 val:=coalesce((b->>'manual')::numeric,0);
 if val<0 or val>90 or (val>0 and not is_owner(c)) then raise exception 'Descuento superior a tu límite autorizado'; end if;
 if round(gross*val/100,2)>best then
   best:=round(gross*val/100,2);title:='Manual';campaign:=null;select jsonb_agg(x->'idx') into picked from jsonb_array_elements(lines) x;
 end if;
 select sum((x->>'gross')::numeric) into remaining from jsonb_array_elements(lines) x where picked @> jsonb_build_array(x->'idx');
 disc:=best;
 for line in select * from jsonb_array_elements(lines) loop
   net:=(line->>'gross')::numeric;share:=0;
   if picked @> jsonb_build_array(line->'idx') then
     share:=round(disc*net/remaining,2);disc:=disc-share;remaining:=remaining-net;
   end if;
   if net-share<=0 then raise exception 'El precio neto debe ser positivo'; end if;
   result:=result||jsonb_build_array(line||jsonb_build_object('total',net-share,'discount',share));
 end loop;
 return jsonb_build_object('lines',result,'gross',gross,'discount',best,'total',gross-best,'promo',title,'campaign',campaign)||case when best=0 and hint is not null and (b->>'simulate'='true' or (b->>'explain'='true' and hint like 'El descuento debe%')) then jsonb_build_object('hint',hint) else '{}'::jsonb end;
end $function$;

CREATE OR REPLACE FUNCTION public.vf_ops(p_company uuid, p_action text, p_data jsonb DEFAULT '{}'::jsonb, p_request uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 adm boolean:=exists(select 1 from platform_admins where user_id=u);
 sid uuid; movement jsonb; nm text; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 /* vf0068 */ if public.vf_tier(c)='start' and a in ('promo','toggle','remove_promo','reserve','deposit') then raise exception 'Esta función requiere Pro o Max.'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','quote','promo','toggle','remove_promo','reserve','deposit','cancel','refund_excess','sale','return')
   then raise exception 'Operación no disponible'; end if;
 if b ?| array['customer','redeem','points','perCustomer','birth'] then raise exception 'Actualiza la aplicación antes de continuar'; end if;
 if a='admin' and adm then
   return jsonb_build_object('companies',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from
    (select co.id,co.name,s.status,s.periods,s.legacy_pricing,s.paid_until,s.trial_ends_at,
       (select count(*) from users where company_id=co.id and active) as users,
       (select count(*) from subscription_payments where company_id=co.id and (status in ('unknown','refund_failed','charged') or (status='pending' and created_at<=now()-interval '30 minutes'))) as review
     from companies co left join subscriptions s on s.company_id=co.id order by co.name) t),
    'incidents',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select source,level,release,count,last_seen from app_errors order by last_seen desc limit 50)t),
    'usage',(select count(*) from products),
    'reviewPayments',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at,t.id),'[]') from
     (select id,company_id,created_at,amount_cents,currency_code,status,gateway,charge_id
      from subscription_payments where status in ('unknown','refund_failed','charged')
       or (status='pending' and created_at<=now()-interval '30 minutes')
      order by created_at,id limit 100)t),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc),'[]') from
      (select id,company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t));
 end if;
 if a='read' and b->>'scope'='past_promos' then
   if not own or public.vf_tier(c)='start' then raise exception 'No autorizado'; end if;
   return jsonb_build_object('records',(select coalesce(jsonb_agg(to_jsonb(hist) order by created desc,id),'[]') from (
     select id,'expired'::text as state,data-'customer' as data,created,kind from vf_records
     where tenant=c and kind='promo' and state<>'deleted' and coalesce(data->>'birth','')<>'yes'
       and coalesce(data->>'perCustomer','') in ('','0') and ((data->>'end')::date + coalesce(nullif(data->>'endHour','')::time,time '23:59')) + interval '1 minute' <= (now() at time zone 'America/Lima')
     order by created desc,id limit 26 offset greatest(coalesce((b->>'page')::integer,0),0)::bigint*25
   ) hist));
 end if;
 if a='read' then

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'canReserve',sell and public.vf_tier(c)<>'start','closeOnly',sell and public.vf_tier(c)='start',
    'held',(select coalesce(jsonb_object_agg(h.product,h.units),'{}') from (
      select data->>'product' product,sum((data->>'qty')::numeric) units
      from vf_records where tenant=c and kind='hold' and state='active' group by 1
    ) h),'records',(
    select coalesce(jsonb_agg((to_jsonb(v)-'data')||jsonb_build_object('data',v.data-'customer','used',case when v.kind='promo' and nullif(v.data->>'limit','')::int>0 then (select count(*) from vf_records t where t.tenant=c and t.kind='ticket' and t.data->>'campaign'=v.id::text) end) order by created desc),'[]') from vf_records v where tenant=c and (public.vf_tier(c)<>'start' or (sell and kind='hold' and state='active')) and (
     (kind='promo' and state<>'deleted' and ((data->>'end')::date + coalesce(nullif(data->>'endHour','')::time,time '23:59')) + interval '1 minute' > (now() at time zone 'America/Lima') and (own or sell) and coalesce(data->>'birth','')<>'yes' and coalesce(data->>'perCustomer','') in ('','0'))
     or (kind='hold' and (own or sell))
    )));
 end if;
 if a='quote' and sell then
    quote1:=vf_price(c,b);
    if b->>'checkout'='true' then perform public.vf_check_available(c,quote1,rid); end if;
    return quote1;
 end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 if a in ('sale','return','deposit','cancel','refund_excess') or (a='reserve' and amt>0) then
    select id into sid from vf_records where tenant=c and kind='turno' and state='active' and actor=u for update;
    if a='sale' and (sid is null or sid::text is distinct from b->>'turno') then raise exception 'Abre un turno para confirmar la venta.'; end if;
 end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    if coalesce(b->>'code','')<>'' or coalesce(b->>'coupon','')<>'' then
      raise exception 'Solo se admiten promociones automáticas';
    end if;
    if (b->>'value')::numeric<>round((b->>'value')::numeric,2) then raise exception 'Usa hasta dos decimales.'; end if;
    if b->>'mode'='percent' and (b->>'value')::numeric>=100 then raise exception 'El porcentaje debe ser menor al 100 %% para conservar un precio positivo.'; end if;
    if nullif(b->>'limit','')::int=0 then raise exception 'Usa al menos un ticket o deja el límite en blanco.'; end if;
    if nullif(b->>'product','') is not null and not exists(select 1 from products where company_id=c and id=(b->>'product')::uuid) then
      raise exception 'Selecciona una variante disponible en esta tienda.';
    end if;
    if b->>'mode'='combo' then
      if not exists(select 1 from products where company_id=c and id=(b->>'second')::uuid and id<>(b->>'product')::uuid) then
        raise exception 'Selecciona dos variantes distintas de esta tienda.';
      end if;
      if (b->>'value')::numeric >= (select sum(price) from products where company_id=c and id in ((b->>'product')::uuid,(b->>'second')::uuid)) then
        raise exception 'El combo debe costar menos que las dos prendas por separado.';
      end if;
    end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,case when b->>'mode'='combo' then b-'code'-'coupon' else b-'code'-'coupon'-'second' end);
 elsif a='remove_promo' and own then /* vf0076 */
    update vf_records set state='deleted' where tenant=c and id=rid and kind='promo' and state in ('active','paused');
    if not found then raise exception 'La promoción ya no está disponible.'; end if;
    outp:=jsonb_build_object('removed',true);
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo' and state in ('active','paused')
      and ((data->>'end')::date + coalesce(nullif(data->>'endHour','')::time,time '23:59')) + interval '1 minute' > (now() at time zone 'America/Lima');
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a in ('reserve','deposit','cancel','refund_excess') and not sell then
    raise exception 'Tu cuenta necesita el permiso Registrar ventas. Pide al dueño que lo active en Panel → Equipo.';
 elsif a='reserve' and sell then
    txt:=btrim(coalesce(b->>'name',''));
    if length(txt) not between 2 and 80 or txt !~ '[[:alpha:]]' or txt ~ '[[:cntrl:]]' then
      raise exception 'Indica el nombre del cliente';
    end if;
    key1:=regexp_replace(coalesce(b->>'phone',''),'[ ()-]','','g');
    if key1 !~ '^[+]?[0-9]{7,15}$' then raise exception 'Revisa el teléfono del cliente'; end if;
    if amt>0 and sid is null then raise exception 'Abre un turno en Reservas o Movimientos para recibir el adelanto.'; end if;
    qty:=(b->>'qty')::numeric;
    pid:=(b->>'product')::uuid;
    select stock,price into n,val from products where id=pid and company_id=c for update;
    if not found or val is null or val<0 then raise exception 'Prenda no disponible'; end if;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true) then
      raise exception 'Revisa la cantidad disponible y el vencimiento';
    end if;
    if amt>0 and amt>public.vf_hold_total(c,pid,qty) then
       raise exception 'El adelanto supera el total con promociones. Actualiza la reserva.';
    end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'hold',
      jsonb_build_object('reference',txt,'phone',key1,'product',pid,'qty',qty,'due',(b->>'due')::date,'paid',amt))
      returning id into rid;
    outp:=jsonb_build_object('id',rid,'paid',amt);
    if amt>0 then
      movement:=jsonb_build_object('ingreso',amt,'reserva',rid);
    end if;
 elsif a in ('deposit','cancel','refund_excess') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a in ('deposit','refund_excess') then
      pid:=(row1.data->>'product')::uuid;
      perform 1 from products where company_id=c and id=pid for update;
      n:=public.vf_hold_total(c,pid,(row1.data->>'qty')::numeric);
      if a='deposit' then
        if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo con promociones. Actualiza la reserva.'; end if;
      else
        if amt<=0 or amt<>paid-n then raise exception 'El exceso cambió. Actualiza antes de devolver dinero.'; end if;
        amt:=-amt;
      end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
      outp:=jsonb_build_object('paid',paid+amt,'total',n);
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    if method not in ('Efectivo','Transferencia','Yape','Plin','Tarjeta') then raise exception 'Elige un medio de reembolso disponible'; end if;
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Plin','Tarjeta') then
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
    end if;
 elsif a='sale' and sell then
    if nullif(btrim(b->>'voucher'),'') is not null or coalesce(nullif(b->>'voucherBalance','')::numeric,0)<>0 then
      raise exception 'Este medio de pago fue retirado. Actualiza la página y revisa el importe.';
    end if;
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    perform public.vf_check_available(c,quote1,rid);
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:=case when rid is not null and row1.data ? 'phone' then row1.data->>'reference' else 'Venta directa' end;
    if paid>val then raise exception 'Los adelantos superan el total'; end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null::uuid);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        /* vf0080 */ promotion_name=case when (line->>'discount')::numeric>0 then nullif(quote1->>'promo','') end,note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 if a='sale' then movement:=split-'Saldo aplicado';
 elsif a='return' then
    movement:=jsonb_build_object(method,-(outp->>'refund')::numeric);
 elsif a in ('deposit','cancel','refund_excess') and amt<>0 then
    movement:=jsonb_build_object(case when a='deposit' then 'ingreso' else 'retiro' end,abs(amt),'reserva',rid);
 end if;
 if movement is not null then
   if sid is null then raise exception 'Abre tu turno en Movimientos para registrar el pago o reembolso.'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',movement||jsonb_build_object('turno',sid,'operacion',a,'solicitud',p_request));
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $function$;
notify pgrst,'reload schema';

-- 0084. Usar la primera presentación unitaria igual que Movimientos.
create or replace function public.vf_hold_total(c uuid,p uuid,q numeric)
returns numeric language plpgsql security invoker set search_path=public,pg_temp as $$
declare units jsonb; unit_id text; unit_price numeric;
begin
 select presentations,price into units,unit_price from products where company_id=c and id=p;
 if jsonb_array_length(units)>0 then
   select elem->>'id',(elem->>'price')::numeric into unit_id,unit_price
   from jsonb_array_elements(units) with ordinality as t(elem,ord)
   where (elem->>'multiplier')::numeric=1 order by ord limit 1;
   if coalesce(unit_id,'') in ('','legacy_pack') then raise exception 'Falta una presentación unitaria'; end if;
 else
   unit_id:='legacy_unidad';
 end if;
 if coalesce(unit_price,0)<=0 then raise exception 'Revisa el precio de venta unitario'; end if;
 return (public.vf_price(c,jsonb_build_object('cart',jsonb_build_array(
   jsonb_build_object('id',p,'qty',q,'presentationId',unit_id))))->>'total')::numeric;
end $$;

CREATE OR REPLACE FUNCTION public.vf_ops(p_company uuid, p_action text, p_data jsonb DEFAULT '{}'::jsonb, p_request uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 adm boolean:=exists(select 1 from platform_admins where user_id=u);
 sid uuid; movement jsonb; nm text; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 /* vf0068 */ if public.vf_tier(c)='start' and a in ('promo','toggle','remove_promo','reserve','deposit') then raise exception 'Esta función requiere Pro o Max.'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','quote','promo','toggle','remove_promo','reserve','deposit','cancel','refund_excess','sale','return')
   then raise exception 'Operación no disponible'; end if;
 if b ?| array['customer','redeem','points','perCustomer','birth'] then raise exception 'Actualiza la aplicación antes de continuar'; end if;
 if a='admin' and adm then
   return jsonb_build_object('companies',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from
    (select co.id,co.name,s.status,s.periods,s.legacy_pricing,s.paid_until,s.trial_ends_at,
       (select count(*) from users where company_id=co.id and active) as users,
       (select count(*) from subscription_payments where company_id=co.id and (status in ('unknown','refund_failed','charged') or (status='pending' and created_at<=now()-interval '30 minutes'))) as review
     from companies co left join subscriptions s on s.company_id=co.id order by co.name) t),
    'incidents',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select source,level,release,count,last_seen from app_errors order by last_seen desc limit 50)t),
    'usage',(select count(*) from products),
    'reviewPayments',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at,t.id),'[]') from
     (select id,company_id,created_at,amount_cents,currency_code,status,gateway,charge_id
      from subscription_payments where status in ('unknown','refund_failed','charged')
       or (status='pending' and created_at<=now()-interval '30 minutes')
      order by created_at,id limit 100)t),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc),'[]') from
      (select id,company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t));
 end if;
 if a='read' and b->>'scope'='hold_totals' then
   if not (own or sell) then raise exception 'No autorizado'; end if;
   -- Cotizar cada combinación una vez y aislar las prendas sin precio válido.
   for row1 in
     select distinct on (data->>'product',data->>'qty') * from vf_records
     where tenant=c and kind='hold' and state='active'
   loop
     begin
       val:=public.vf_hold_total(c,(row1.data->>'product')::uuid,(row1.data->>'qty')::numeric);
     exception when raise_exception or data_exception or no_data_found then val:=null;
     end;
     outp:=outp||jsonb_build_object((row1.data->>'product')||':'||(row1.data->>'qty'),val);
   end loop;
   return jsonb_build_object('totals',outp);
 end if;
 if a='read' and b->>'scope'='past_promos' then
   if not own or public.vf_tier(c)='start' then raise exception 'No autorizado'; end if;
   return jsonb_build_object('records',(select coalesce(jsonb_agg(to_jsonb(hist) order by created desc,id),'[]') from (
     select id,'expired'::text as state,data-'customer' as data,created,kind from vf_records
     where tenant=c and kind='promo' and state<>'deleted' and coalesce(data->>'birth','')<>'yes'
       and coalesce(data->>'perCustomer','') in ('','0') and ((data->>'end')::date + coalesce(nullif(data->>'endHour','')::time,time '23:59')) + interval '1 minute' <= (now() at time zone 'America/Lima')
     order by created desc,id limit 26 offset greatest(coalesce((b->>'page')::integer,0),0)::bigint*25
   ) hist));
 end if;
 if a='read' then

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'canReserve',sell and public.vf_tier(c)<>'start','closeOnly',sell and public.vf_tier(c)='start',
    'held',(select coalesce(jsonb_object_agg(h.product,h.units),'{}') from (
      select data->>'product' product,sum((data->>'qty')::numeric) units
      from vf_records where tenant=c and kind='hold' and state='active' group by 1
    ) h),'records',(
    select coalesce(jsonb_agg((to_jsonb(v)-'data')||jsonb_build_object('data',v.data-'customer','used',case when v.kind='promo' and nullif(v.data->>'limit','')::int>0 then (select count(*) from vf_records t where t.tenant=c and t.kind='ticket' and t.data->>'campaign'=v.id::text) end) order by created desc),'[]') from vf_records v where tenant=c and (public.vf_tier(c)<>'start' or (sell and kind='hold' and state='active')) and (
     (kind='promo' and state<>'deleted' and ((data->>'end')::date + coalesce(nullif(data->>'endHour','')::time,time '23:59')) + interval '1 minute' > (now() at time zone 'America/Lima') and (own or sell) and coalesce(data->>'birth','')<>'yes' and coalesce(data->>'perCustomer','') in ('','0'))
     or (kind='hold' and state='active' and (own or sell))
    )));
 end if;
 if a='quote' and sell then
    quote1:=vf_price(c,b);
    if b->>'checkout'='true' then perform public.vf_check_available(c,quote1,rid); end if;
    return quote1;
 end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 if a in ('sale','return','deposit','cancel','refund_excess') or (a='reserve' and amt>0) then
    select id into sid from vf_records where tenant=c and kind='turno' and state='active' and actor=u for update;
    if a='sale' and (sid is null or sid::text is distinct from b->>'turno') then raise exception 'Abre un turno para confirmar la venta.'; end if;
 end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    if coalesce(b->>'code','')<>'' or coalesce(b->>'coupon','')<>'' then
      raise exception 'Solo se admiten promociones automáticas';
    end if;
    if (b->>'value')::numeric<>round((b->>'value')::numeric,2) then raise exception 'Usa hasta dos decimales.'; end if;
    if b->>'mode'='percent' and (b->>'value')::numeric>=100 then raise exception 'El porcentaje debe ser menor al 100 %% para conservar un precio positivo.'; end if;
    if nullif(b->>'limit','')::int=0 then raise exception 'Usa al menos un ticket o deja el límite en blanco.'; end if;
    if nullif(b->>'product','') is not null and not exists(select 1 from products where company_id=c and id=(b->>'product')::uuid) then
      raise exception 'Selecciona una variante disponible en esta tienda.';
    end if;
    if b->>'mode'='combo' then
      if not exists(select 1 from products where company_id=c and id=(b->>'second')::uuid and id<>(b->>'product')::uuid) then
        raise exception 'Selecciona dos variantes distintas de esta tienda.';
      end if;
      if (b->>'value')::numeric >= (select sum(price) from products where company_id=c and id in ((b->>'product')::uuid,(b->>'second')::uuid)) then
        raise exception 'El combo debe costar menos que las dos prendas por separado.';
      end if;
    end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,case when b->>'mode'='combo' then b-'code'-'coupon' else b-'code'-'coupon'-'second' end);
 elsif a='remove_promo' and own then /* vf0076 */
    update vf_records set state='deleted' where tenant=c and id=rid and kind='promo' and state in ('active','paused');
    if not found then raise exception 'La promoción ya no está disponible.'; end if;
    outp:=jsonb_build_object('removed',true);
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo' and state in ('active','paused')
      and ((data->>'end')::date + coalesce(nullif(data->>'endHour','')::time,time '23:59')) + interval '1 minute' > (now() at time zone 'America/Lima');
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a in ('reserve','deposit','cancel','refund_excess') and not sell then
    raise exception 'Tu cuenta necesita el permiso Registrar ventas. Pide al dueño que lo active en Panel → Equipo.';
 elsif a='reserve' and sell then
    txt:=btrim(coalesce(b->>'name',''));
    if length(txt) not between 2 and 80 or txt !~ '[[:alpha:]]' or txt ~ '[[:cntrl:]]' then
      raise exception 'Indica el nombre del cliente';
    end if;
    key1:=regexp_replace(coalesce(b->>'phone',''),'[ ()-]','','g');
    if key1 !~ '^[+]?[0-9]{7,15}$' then raise exception 'Revisa el teléfono del cliente'; end if;
    if amt>0 and sid is null then raise exception 'Abre un turno en Reservas o Movimientos para recibir el adelanto.'; end if;
    qty:=(b->>'qty')::numeric;
    pid:=(b->>'product')::uuid;
    select stock,price into n,val from products where id=pid and company_id=c for update;
    if not found or val is null or val<0 then raise exception 'Prenda no disponible'; end if;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true) then
      raise exception 'Revisa la cantidad disponible y el vencimiento';
    end if;
    val:=public.vf_hold_total(c,pid,qty);
    if amt>val then
       raise exception 'El adelanto supera el total con promociones. Actualiza la reserva.';
    end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'hold',
      jsonb_build_object('reference',txt,'phone',key1,'product',pid,'qty',qty,'due',(b->>'due')::date,'paid',amt))
      returning id into rid;
    outp:=jsonb_build_object('id',rid,'paid',amt);
    if amt>0 then
      movement:=jsonb_build_object('ingreso',amt,'reserva',rid);
    end if;
 elsif a in ('deposit','cancel','refund_excess') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a in ('deposit','refund_excess') then
      pid:=(row1.data->>'product')::uuid;
      perform 1 from products where company_id=c and id=pid for update;
      n:=public.vf_hold_total(c,pid,(row1.data->>'qty')::numeric);
      if a='deposit' then
        if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo con promociones. Actualiza la reserva.'; end if;
      else
        if amt<=0 or amt<>paid-n then raise exception 'El exceso cambió. Actualiza antes de devolver dinero.'; end if;
        amt:=-amt;
      end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
      outp:=jsonb_build_object('paid',paid+amt,'total',n);
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    if method not in ('Efectivo','Transferencia','Yape','Plin','Tarjeta') then raise exception 'Elige un medio de reembolso disponible'; end if;
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Plin','Tarjeta') then
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
    end if;
 elsif a='sale' and sell then
    if nullif(btrim(b->>'voucher'),'') is not null or coalesce(nullif(b->>'voucherBalance','')::numeric,0)<>0 then
      raise exception 'Este medio de pago fue retirado. Actualiza la página y revisa el importe.';
    end if;
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    perform public.vf_check_available(c,quote1,rid);
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:=case when rid is not null and row1.data ? 'phone' then row1.data->>'reference' else 'Venta directa' end;
    if paid>val then raise exception 'Los adelantos superan el total'; end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null::uuid);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        /* vf0080 */ promotion_name=case when (line->>'discount')::numeric>0 then nullif(quote1->>'promo','') end,note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 if a='sale' then movement:=split-'Saldo aplicado';
 elsif a='return' then
    movement:=jsonb_build_object(method,-(outp->>'refund')::numeric);
 elsif a in ('deposit','cancel','refund_excess') and amt<>0 then
    movement:=jsonb_build_object(case when a='deposit' then 'ingreso' else 'retiro' end,abs(amt),'reserva',rid);
 end if;
 if movement is not null then
   if sid is null then raise exception 'Abre tu turno en Movimientos para registrar el pago o reembolso.'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',movement||jsonb_build_object('turno',sid,'operacion',a,'solicitud',p_request));
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $function$;
notify pgrst,'reload schema';
