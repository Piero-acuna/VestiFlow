begin;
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

commit;
