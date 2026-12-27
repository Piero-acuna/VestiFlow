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

