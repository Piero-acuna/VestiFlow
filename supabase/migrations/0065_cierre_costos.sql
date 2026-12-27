begin;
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
commit;
