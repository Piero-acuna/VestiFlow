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
