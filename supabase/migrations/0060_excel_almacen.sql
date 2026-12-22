-- Identificación de variantes importadas al almacén.
begin;
alter table public.warehouse_products
  add column if not exists barcode text,
  add column if not exists min_stock integer not null default 0 check (min_stock >= 0);
create unique index if not exists warehouse_barcode_per_company
  on public.warehouse_products(company_id,lower(btrim(barcode)))
  where nullif(btrim(barcode),'') is not null;
notify pgrst,'reload schema';
commit;
