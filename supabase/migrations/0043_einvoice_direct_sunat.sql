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
