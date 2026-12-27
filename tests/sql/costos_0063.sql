-- Ensayo local después de vf.sql y de las dos fases de protección financiera.
begin;
reset role;
do $$
declare t text;
begin
 assert not has_schema_privilege('authenticated','vf_costos_internos','usage');
 foreach t in array array['products','warehouse_products','transactions','supplier_sales','suppliers','assorted_lots','assorted_lot_items','product_history'] loop
   assert not has_table_privilege('authenticated','public.'||t,'select'),t;
   assert has_column_privilege('authenticated','public.'||t,'id','select'),t;
   assert not has_table_privilege('anon','public.vf_read_'||t,'select'),t;
   assert not has_table_privilege('authenticated','public.vf_read_'||t,'update'),t;
   assert not exists(select 1 from pg_publication_tables where tablename=t and pubname='supabase_realtime'
     and schemaname='public' and not (attnames <@ array['id','company_id']::name[])),t;
 end loop;
 assert not has_column_privilege('authenticated','public.transactions','unit_cost','select');
 assert not has_column_privilege('authenticated','public.transactions','total','select');
 assert not has_column_privilege('authenticated','public.products','cost','select');
 assert not has_column_privilege('authenticated','public.warehouse_products','cost','select');
end $$;
set local role authenticated;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); p uuid:='a1000000-0000-0000-0000-000000000001';
begin
 update public.products set cost=28 where company_id=c and id=p;
 assert (select cost=28 from vf_read_products where id=p);
 insert into warehouse_products(company_id,name,sku,pack_name,pack_qty,unit_price,cost)
 values(c,'Prenda de prueba','M-COST','Prenda',1,65,27);
 assert (select cost=27 from vf_read_warehouse_products where sku='M-COST');
 assert exists(select from vf_read_transactions where type='venta' and total>0);
 assert dashboard_transactions_summary(c)->>'profit' is not null;
end $$;

-- El vendedor básico recibe stock y datos operativos de venta, jamás costos.
set local request.jwt.claim.sub='eeeeeeee-0000-0000-0000-000000000002';
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001';
begin
 assert exists(select from vf_read_products where sku='P01' and cost is null and price>0);
 assert not exists(select from vf_read_warehouse_products);
 assert exists(select from vf_read_transactions where type='venta' and total>0 and unit_cost is null and extra_cost is null);
 assert dashboard_transactions_summary(c)->>'profit' is null;
 begin perform cost from products; assert false; exception when insufficient_privilege then null; end;
 begin perform total from transactions; assert false; exception when insufficient_privilege then null; end;
 begin perform cost from vf_costos_internos.products; assert false; exception when insufficient_privilege then null; end;
end $$;
reset role;
update users set permissions=permissions||'{"ver_almacen":true,"registrar_compras":true,"ver_proveedores":true,"editar_productos":true,"crear_productos":true}'::jsonb
 where id='eeeeeeee-0000-0000-0000-000000000002';
set local role authenticated;
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001'; p uuid:='a1000000-0000-0000-0000-000000000001';
 a jsonb; b jsonb; k uuid:=gen_random_uuid(); x uuid;
begin
 assert exists(select from vf_read_warehouse_products where sku='M-COST' and cost is null and unit_price=65);
 assert exists(select from vf_read_suppliers where total_spent is null);
 insert into products(company_id,name,sku,price,cost) values(c,'Variante de prueba','VF-0063',35,0) returning id into x;
 update products set description='Producto operativo' where id=x;
 assert exists(select from vf_read_products where id=x and description='Producto operativo' and cost is null);
 begin update products set cost=91 where id=p; assert false; exception when insufficient_privilege then null; end;
 a:=record_garment_purchase(c,null,null,'piso',p,null,1,42,'Efectivo','Nota de costo','Prueba',p_request_id=>k);
 b:=record_garment_purchase(c,null,null,'piso',p,null,1,42,'Efectivo','Nota de costo','Prueba',p_request_id=>k);
 assert a->>'new_cost' is null and b->>'new_cost' is null;
 assert a->>'transaction_id'=b->>'transaction_id';
 assert exists(select from vf_read_transactions where id=(a->>'transaction_id')::uuid and type='compra' and unit_cost is null and extra_cost is null and total is null and note is null);
 assert not exists(select from vf_read_product_history where note='Nota de costo');
 assert not exists(select from jsonb_array_elements(dashboard_transactions_summary(c)->'recent') r where r->>'type'='compra' and r->>'total' is not null);
end $$;
reset role;
update users set permissions=permissions||'{"ver_metricas_financieras":true}'::jsonb where id='eeeeeeee-0000-0000-0000-000000000002';
set local role authenticated;
do $$
begin
 assert exists(select from vf_read_products where sku='P01' and cost>0);
 assert exists(select from vf_read_transactions where type='compra' and unit_cost=42 and total=42);
end $$;
set local request.jwt.claim.sub='bbbbbbbb-0000-0000-0000-000000000003';
do $$
begin
 assert not exists(select from vf_read_products where company_id<>'bbbbbbbb-0000-0000-0000-000000000003');
 assert not exists(select from vf_read_transactions where company_id<>'bbbbbbbb-0000-0000-0000-000000000003');
 assert not exists(select from vf_read_warehouse_products where company_id<>'bbbbbbbb-0000-0000-0000-000000000003');
 raise notice 'OK costos, edición, permisos, compra, reintento, inicio, tiempo real y aislamiento';
end $$;
rollback;
