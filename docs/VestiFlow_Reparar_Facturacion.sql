-- Ejecutar en VestiFlow con la base al día hasta 0047 o 0048. Incluye 0049.
begin;
do $vfguard$
begin
 if to_regprocedure('public.vf_ops(uuid,text,jsonb,uuid)') is null
 or to_regprocedure('public.caja_operar(uuid,text,uuid,numeric,text,uuid,integer)') is null
 or to_regprocedure('public.apply_subscription_payment(uuid,text,text,integer,text,integer,uuid)') is null then
   raise exception 'Comprueba el proyecto VestiFlow y las migraciones hasta 0047 antes de continuar.';
 end if;
end $vfguard$;

do $install$
begin
 if to_regclass('public.vf_einvoice_settings') is null and to_regclass('public.vf_electronic_documents') is null and to_regclass('public.vf_einvoice_counters') is null then
 execute $vfinit$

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

$vfinit$;
 elsif to_regprocedure('public.vf_create_einvoice_document(uuid,text,jsonb)') is null
 or to_regclass('public.vf_einvoice_settings') is null or to_regclass('public.vf_electronic_documents') is null or to_regclass('public.vf_einvoice_counters') is null then
 raise exception 'La instalación de 0048 está incompleta. Revisa la estructura antes de continuar.';
 end if;
end $install$;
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
commit;

select has_function_privilege('service_role','public.rate_limit_hit(text,integer,integer)','execute') as contador,
has_table_privilege('service_role','public.vf_einvoice_settings','select') as configuracion,
has_column_privilege('authenticated','public.vf_electronic_documents','id','select') as historial;
