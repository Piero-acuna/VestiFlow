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
