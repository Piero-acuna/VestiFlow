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
