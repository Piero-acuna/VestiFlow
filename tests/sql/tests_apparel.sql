-- Pruebas de 0035_apparel_variants_and_assorted_lots.sql (Postgres local con stubs de Supabase).
-- Uso: ver tests/sql/run_apparel.sh
\set ON_ERROR_STOP off
\pset tuples_only on
create or replace function t_try(uid uuid, stmt text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid::text, true);
  set local role authenticated;
  begin execute stmt; reset role; return 'OK';
  exception when others then reset role; return 'RECHAZADO: '||sqlerrm; end;
end $$;
create or replace function t_val(uid uuid, q text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', uid::text, true);
  set local role authenticated;
  begin execute q into v; reset role; return v;
  exception when others then reset role; return 'ERR: '||sqlerrm; end;
end $$;

insert into auth.users(id,email) values
 ('aaaaaaaa-0000-0000-0000-000000000001','owner@a.com'),
 ('eeeeeeee-0000-0000-0000-000000000002','cajero@a.com'),
 ('bbbbbbbb-0000-0000-0000-000000000003','owner@b.com');
select t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.create_company('Tienda A','PE','Dueño A','owner@a.com')::text$$) is not null as "empresa A creada";
select t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select public.create_company('Tienda B','PE','Dueño B','owner@b.com')::text$$) is not null as "empresa B creada";
insert into public.users(id,company_id,name,email,role,active,permissions) values
 ('eeeeeeee-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','Cajero','cajero@a.com','empleado',true,
  '{"ver_inventario":true,"registrar_ventas":true}'::jsonb);

insert into public.suppliers(id,company_id,name) values ('5a5a5a5a-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Textiles Gamarra');
insert into public.warehouse_locations(id,company_id,name) values ('10c10c10-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Estante A');
insert into public.warehouse_locations(id,company_id,name) values ('10c10c10-0000-0000-0000-00000000000b','bbbbbbbb-0000-0000-0000-000000000003','Estante B');

-- variantes (las crea el cliente como dueño, vía RLS)
select 'crear variante M/Negro' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.products(id,company_id,name,sku,base_name,size,color,style_id,price,cost,stock,min_stock) values ('a1000000-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Polo · M · Negro','002-M-NEG','Polo','M','Negro','57000000-0000-0000-0000-000000000001',50,0,0,2)$$) as resultado;
select 'variante duplicada (misma talla+color) debe rechazarse' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.products(company_id,name,sku,base_name,size,color,style_id,price) values ('aaaaaaaa-0000-0000-0000-000000000001','Polo · m · negro','002-M-NEG2','Polo','m','negro','57000000-0000-0000-0000-000000000001',50)$$) as resultado;
insert into public.warehouse_products(id,company_id,name,sku,base_name,size,color,style_id,pack_name,pack_qty) values
 ('a2000000-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Polo · M · Negro','002-M-NEG','Polo','M','Negro','57000000-0000-0000-0000-000000000001','Prenda',1);

-- compra a Piso: 10 a S/20 (stock 0 → costo 20), luego 10 a S/30 (promedio 25)
select 'compra piso #1' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001','5a5a5a5a-0000-0000-0000-000000000001','Textiles Gamarra','piso','a1000000-0000-0000-0000-000000000001',null,10,20,'Yape','',   'Dueño')::text$$) as resultado;
select 'compra piso #2 (costo promedio esperado 25.00)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001','5a5a5a5a-0000-0000-0000-000000000001','Textiles Gamarra','piso','a1000000-0000-0000-0000-000000000001',null,10,30,'Efectivo','nota','Dueño')->>'new_cost')$$) as resultado;
select 'stock=20 cost=25 status' as caso, stock||' / '||cost||' / '||status as resultado from public.products where id='a1000000-0000-0000-0000-000000000001';
select 'transacciones compra (esperado 2, con payment_method)' as caso, count(*)||' · '||string_agg(payment_method,',' order by created_at) as resultado from public.transactions where type='compra' and target is null;
select 'proveedor total_orders=2 total_spent=500' as caso, total_orders||' / '||total_spent as resultado from public.suppliers where id='5a5a5a5a-0000-0000-0000-000000000001';

-- compra a Almacén
select 'compra almacén 6 a S/22' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001','5a5a5a5a-0000-0000-0000-000000000001','Textiles Gamarra','almacen','a2000000-0000-0000-0000-000000000001','10c10c10-0000-0000-0000-000000000001',6,22,'Transferencia','','Dueño')->>'total')$$) as resultado;
select 'warehouse_stock = 6' as caso, qty::text as resultado from public.warehouse_stock where product_id='a2000000-0000-0000-0000-000000000001';

-- validaciones
select 'cantidad decimal rechazada' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','piso','a1000000-0000-0000-0000-000000000001',null,1.5,20,'Efectivo','','D')::text$$) as resultado;
select 'método de pago inválido rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','piso','a1000000-0000-0000-0000-000000000001',null,1,20,'Bitcoin','','D')::text$$) as resultado;
select 'cajero sin registrar_compras rechazado' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','piso','a1000000-0000-0000-0000-000000000001',null,1,20,'Efectivo','','D')::text$$) as resultado;
select 'dueño B no puede comprar sobre empresa A' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','piso','a1000000-0000-0000-0000-000000000001',null,1,20,'Efectivo','','D')::text$$) as resultado;
select 'ubicación de otra empresa rechazada' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','almacen','a2000000-0000-0000-0000-000000000001','10c10c10-0000-0000-0000-00000000000b',1,20,'Efectivo','','D')::text$$) as resultado;

-- lote surtido: 30 unidades a S/12
select 'registrar lote' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_assorted_purchase('aaaaaaaa-0000-0000-0000-000000000001','5a5a5a5a-0000-0000-0000-000000000001','Textiles Gamarra','Fardo de polos surtido',30,12,'Efectivo','guía 123','Dueño')::text$$) as resultado;
select 'egreso del lote en transactions (target=lote, total 360)' as caso, target||' / '||total as resultado from public.transactions where target='lote';
select 'clasificar 12 al piso + 8 al almacén' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001',
  format($$select public.classify_assorted_lot('aaaaaaaa-0000-0000-0000-000000000001','%s','[{"destination":"piso","productId":"a1000000-0000-0000-0000-000000000001","qty":12},{"destination":"almacen","productId":"a2000000-0000-0000-0000-000000000001","locationId":"10c10c10-0000-0000-0000-000000000001","qty":8}]'::jsonb,'Dueño')::text$$, (select id from public.assorted_lots limit 1))) as resultado;
select 'lote: classified=20 status=pendiente' as caso, qty_classified||' / '||status as resultado from public.assorted_lots;
select 'piso stock 32 (20+12), costo promedio (20*25+12*12)/32=20.13' as caso, stock||' / '||cost as resultado from public.products where id='a1000000-0000-0000-0000-000000000001';
select 'sobreclasificar (quedan 10, intento 11) rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001',
  format($$select public.classify_assorted_lot('aaaaaaaa-0000-0000-0000-000000000001','%s','[{"destination":"piso","productId":"a1000000-0000-0000-0000-000000000001","qty":11}]'::jsonb,'Dueño')::text$$, (select id from public.assorted_lots limit 1))) as resultado;
select 'clasificar el resto (10) → status clasificado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001',
  format($$select public.classify_assorted_lot('aaaaaaaa-0000-0000-0000-000000000001','%s','[{"destination":"piso","productId":"a1000000-0000-0000-0000-000000000001","qty":10}]'::jsonb,'Dueño')::text$$, (select id from public.assorted_lots limit 1))) as resultado;
select 'lote cerrado' as caso, qty_classified||' / '||status as resultado from public.assorted_lots;
select 'clasificar lote ya cerrado rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001',
  format($$select public.classify_assorted_lot('aaaaaaaa-0000-0000-0000-000000000001','%s','[{"destination":"piso","productId":"a1000000-0000-0000-0000-000000000001","qty":1}]'::jsonb,'Dueño')::text$$, (select id from public.assorted_lots limit 1))) as resultado;
select 'dueño B no puede clasificar lote de A' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003',
  format($$select public.classify_assorted_lot('bbbbbbbb-0000-0000-0000-000000000003','%s','[{"destination":"piso","productId":"a1000000-0000-0000-0000-000000000001","qty":1}]'::jsonb,'x')::text$$, (select id from public.assorted_lots limit 1))) as resultado;

-- RLS / escritura directa
select 'INSERT directo a assorted_lots rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.assorted_lots(company_id,description,qty_total,unit_cost,total) values ('aaaaaaaa-0000-0000-0000-000000000001','x',1,1,1)$$) as resultado;
select 'UPDATE directo a assorted_lots rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$update public.assorted_lots set qty_classified=0$$) as resultado;
select 'cajero NO ve lotes (esperado 0)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select count(*)::text from public.assorted_lots$$) as resultado;
select 'dueño B NO ve lotes de A (esperado 0)' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select count(*)::text from public.assorted_lots$$) as resultado;
select 'dueño A ve su lote (esperado 1)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select count(*)::text from public.assorted_lots$$) as resultado;
select 'EXECUTE como anon rechazado' as caso, (select case when has_function_privilege('anon','public.record_garment_purchase(uuid,uuid,text,text,uuid,uuid,numeric,numeric,text,text,text,date,text,uuid)','execute') then 'ANON PUEDE EJECUTAR' else 'OK sin permiso' end) as resultado;

-- anular lote
select 'registrar lote #2 (para anular)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_assorted_purchase('aaaaaaaa-0000-0000-0000-000000000001','5a5a5a5a-0000-0000-0000-000000000001','Textiles Gamarra','Lote equivocado',5,10,'Yape','','Dueño')::text$$) is not null as resultado;
select 'cajero no puede anular' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', format($$select public.cancel_assorted_lot('aaaaaaaa-0000-0000-0000-000000000001','%s','x','Cajero')::text$$, (select id from public.assorted_lots where description='Lote equivocado'))) as resultado;
select 'proveedor antes (esperado 5 / 1042.00)' as caso, total_orders||' / '||total_spent as resultado from public.suppliers where id='5a5a5a5a-0000-0000-0000-000000000001';
select 'dueño anula lote #2' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.cancel_assorted_lot('aaaaaaaa-0000-0000-0000-000000000001','%s','se registró mal','Dueño')$$, (select id from public.assorted_lots where description='Lote equivocado'))) as resultado;
select 'lote #2 anulado y su egreso borrado (esperado anulado / 0)' as caso, l.status||' / '||(select count(*) from public.transactions where lot_id=l.id) as resultado from public.assorted_lots l where description='Lote equivocado';
select 'proveedor después (esperado 4 / 992.00)' as caso, total_orders||' / '||total_spent as resultado from public.suppliers where id='5a5a5a5a-0000-0000-0000-000000000001';
select 'no se puede anular lote ya clasificado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.cancel_assorted_lot('aaaaaaaa-0000-0000-0000-000000000001','%s','x','Dueño')$$, (select id from public.assorted_lots where description='Fardo de polos surtido'))) as resultado;
select 'clasificar lote anulado rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.classify_assorted_lot('aaaaaaaa-0000-0000-0000-000000000001','%s','[{"destination":"piso","productId":"a1000000-0000-0000-0000-000000000001","qty":1}]'::jsonb,'Dueño')::text$$, (select id from public.assorted_lots where description='Lote equivocado'))) as resultado;

-- devolución desde el piso de venta (stock actual de la variante piso = 32+10 = 42)
select 'stock piso antes de devolver' as caso, stock::text as resultado from public.products where id='a1000000-0000-0000-0000-000000000001';
select 'devolver 5 desde piso' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.return_floor_to_supplier('aaaaaaaa-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001',5,18,'5a5a5a5a-0000-0000-0000-000000000001','Textiles Gamarra','defectuosas','Dueño')::text$$) is not null as resultado;
select 'stock piso = 37' as caso, stock::text as resultado from public.products where id='a1000000-0000-0000-0000-000000000001';
select 'supplier_sales: product_id, total 90' as caso, (product_id is not null)||' / '||total||' / '||status as resultado from public.supplier_sales where note='defectuosas';
select 'devolver más de lo que hay rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.return_floor_to_supplier('aaaaaaaa-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001',999,18,null,'x','','Dueño')::text$$) as resultado;
select 'cantidad decimal rechazada' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.return_floor_to_supplier('aaaaaaaa-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001',1.5,18,null,'x','','Dueño')::text$$) as resultado;
select 'cajero no puede devolver' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select public.return_floor_to_supplier('aaaaaaaa-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001',1,18,null,'x','','C')::text$$) as resultado;
select 'dueño B no puede devolver prenda de A' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select public.return_floor_to_supplier('aaaaaaaa-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001',1,18,null,'x','','B')::text$$) as resultado;
select 'UPDATE directo de product_id rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$update public.supplier_sales set product_id=null where note='defectuosas'$$) as resultado;
select 'cancelar la devolución repone stock (esperado 42)' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.cancel_supplier_sale('aaaaaaaa-0000-0000-0000-000000000001','%s','Dueño')$$, (select id from public.supplier_sales where note='defectuosas'))) as resultado;
select 'stock piso = 42' as caso, stock::text as resultado from public.products where id='a1000000-0000-0000-0000-000000000001';
select 'cancelar dos veces no repone doble (42)' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.cancel_supplier_sale('aaaaaaaa-0000-0000-0000-000000000001','%s','Dueño')$$, (select id from public.supplier_sales where note='defectuosas'))) as resultado;
select 'stock piso sigue 42' as caso, stock::text as resultado from public.products where id='a1000000-0000-0000-0000-000000000001';

-- Storage: bucket product-photos
select 'bucket creado, público, límite 2 MB, solo imágenes' as caso, public||' / '||file_size_limit||' / '||array_to_string(allowed_mime_types,',') as resultado from storage.buckets where id='product-photos';
select 'dueño A sube a SU carpeta' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into storage.objects(bucket_id,name) values ('product-photos','aaaaaaaa-0000-0000-0000-000000000001/57000000/foto1.jpg')$$) as resultado;
select 'dueño A NO sube a la carpeta de B' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into storage.objects(bucket_id,name) values ('product-photos','bbbbbbbb-0000-0000-0000-000000000003/57000000/foto2.jpg')$$) as resultado;
select 'cajero (sin crear/editar productos) NO sube' as caso, t_try('eeeeeeee-0000-0000-0000-000000000002', $$insert into storage.objects(bucket_id,name) values ('product-photos','aaaaaaaa-0000-0000-0000-000000000001/57000000/foto3.jpg')$$) as resultado;
select 'dueño A borra su foto (esperado 1 fila borrada)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$with d as (delete from storage.objects where bucket_id='product-photos' returning 1) select count(*)::text from d$$) as resultado;
select 'cajero NO borra fotos (esperado 0)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$with d as (delete from storage.objects where bucket_id='product-photos' returning 1) select count(*)::text from d$$) as resultado;

-- Inserts EXACTOS del frontend (createGarment) con presentations/barcode, como usuario autenticado
select 'insert products como createGarment (presentations Unidad×1)' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.products(company_id,style_id,base_name,name,sku,size,color,description,category,brand,photos,price,cost,stock,min_stock,status,barcode,unit_type,presentations) values ('aaaaaaaa-0000-0000-0000-000000000001','57000000-0000-0000-0000-000000000009','Casaca','Casaca · M · Gris','009-M-GRI','M','Gris','','Casacas','X','{}',90,0,0,2,'Agotado','7750000000001','unidad','[{"id":"pres_abc","name":"Unidad","multiplier":1,"price":90,"barcode":"7750000000001"}]'::jsonb)$$) as resultado;
select 'barcode duplicado entre variantes rechazado o permitido?' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.products(company_id,style_id,base_name,name,sku,size,color,price,barcode,unit_type,presentations) values ('aaaaaaaa-0000-0000-0000-000000000001','57000000-0000-0000-0000-000000000009','Casaca','Casaca · L · Gris','009-L-GRI','L','Gris',90,'7750000000001','unidad','[{"id":"pres_def","name":"Unidad","multiplier":1,"price":90,"barcode":"7750000000001"}]'::jsonb)$$) as resultado;
select 'insert warehouse_products como createGarment' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.warehouse_products(company_id,style_id,base_name,name,sku,size,color,description,category,brand,photos,pack_name,pack_qty,packs_per_case,units_per_pack,unit_price,cost,unit_type) values ('aaaaaaaa-0000-0000-0000-000000000001','57000000-0000-0000-0000-00000000000a','Jean','Jean · 32 · Azul','010-32-AZU','32','Azul','','Jeans',null,'{}','Prenda',1,1,1,99,45,'unidad')$$) as resultado;
select 'presentations con precio 0 (clon sin precio) permitido?' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.products(company_id,name,sku,price,unit_type,presentations) values ('aaaaaaaa-0000-0000-0000-000000000001','Clon','011',0,'unidad','[{"id":"p1","name":"Unidad","multiplier":1,"price":0,"barcode":"7750000000002"}]'::jsonb)$$) as resultado;

-- Auditoría: stock fantasma y estadísticas del proveedor
insert into auth.users(id,email) values ('cccccccc-0000-0000-0000-000000000009','creador@a.com') on conflict do nothing;
insert into public.users(id,company_id,name,email,role,active,permissions) values ('cccccccc-0000-0000-0000-000000000009','aaaaaaaa-0000-0000-0000-000000000001','Creador','creador@a.com','empleado',true,'{"ver_inventario":true,"crear_productos":true}'::jsonb) on conflict do nothing;
select 'empleado con crear_productos inserta stock=5000 → queda en 0' as caso, t_try('cccccccc-0000-0000-0000-000000000009', $$insert into public.products(company_id,name,sku,price,stock,cost) values ('aaaaaaaa-0000-0000-0000-000000000001','stock fantasma','fx',10,5000,0)$$) as resultado;
select 'stock real de esa fila (esperado 0)' as caso, stock::text||' / '||status as resultado from public.products where name='stock fantasma';
select 'las funciones SÍ pueden cargar stock (esperado 12)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select (public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','piso','%s',null,12,5,'Efectivo','','D')->>'total')$$, (select id from public.products where name='stock fantasma'))) as resultado;
select 'stock tras compra legítima (esperado 12)' as caso, stock::text as resultado from public.products where name='stock fantasma';
select 'dueño edita total_spent del proveedor → rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$update public.suppliers set total_spent=0$$) as resultado;
select 'dueño edita nombre del proveedor → permitido' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$update public.suppliers set name='Textiles Gamarra SAC'$$) as resultado;
select 'proveedor nuevo con total_spent=999 → queda en 0' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.suppliers(id,company_id,name,total_spent,total_orders) values ('5a5a5a5a-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','Otro',999,9)$$) as resultado;
select 'stats del proveedor nuevo (esperado 0 / 0)' as caso, total_orders||' / '||total_spent as resultado from public.suppliers where id='5a5a5a5a-0000-0000-0000-000000000002';

-- Auditoría: proveedor de otra empresa
insert into public.suppliers(id,company_id,name) values ('5a5a5a5a-0000-0000-0000-0000000000bb','bbbbbbbb-0000-0000-0000-000000000003','Proveedor de B') on conflict do nothing;
select 'compra con proveedor de OTRA empresa rechazada' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001','5a5a5a5a-0000-0000-0000-0000000000bb','x','piso','a1000000-0000-0000-0000-000000000001',null,1,5,'Efectivo','','D')::text$$) as resultado;
select 'lote con proveedor de OTRA empresa rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_assorted_purchase('aaaaaaaa-0000-0000-0000-000000000001','5a5a5a5a-0000-0000-0000-0000000000bb','x','Lote',5,10,'Yape','','D')::text$$) as resultado;
select 'devolución con proveedor de OTRA empresa rechazada' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.return_floor_to_supplier('aaaaaaaa-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001',1,5,'5a5a5a5a-0000-0000-0000-0000000000bb','x','','D')::text$$) as resultado;
select 'proveedor propio sigue funcionando' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001','5a5a5a5a-0000-0000-0000-000000000001','x','piso','a1000000-0000-0000-0000-000000000001',null,1,5,'Efectivo','','D')->>'total')$$) as resultado;
select 'el helper no es ejecutable por usuarios' as caso, case when has_function_privilege('authenticated','public._assert_supplier_in_company(uuid,uuid)','execute') then 'EJECUTABLE (mal)' else 'OK sin permiso' end as resultado;

-- ═══ 0036: devolución de cliente ═══
update public.products set price = 33.33, stock = 50 where id = 'a1000000-0000-0000-0000-000000000001';
select 'venta de 3 prendas (record_sale)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select jsonb_array_length(public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"a1000000-0000-0000-0000-000000000001","name":"Polo","sku":"002-M-NEG","qty":3}]'::jsonb,'Dueño','Ana','Yape'))::text$$) as resultado;
select 'la venta guardó product_id y total 99.99' as caso, (product_id='a1000000-0000-0000-0000-000000000001')||' / '||total||' / devuelto '||returned_qty as resultado from public.transactions where type='venta' and client='Ana';
select 'stock tras vender (esperado 47)' as caso, stock::text as resultado from public.products where id='a1000000-0000-0000-0000-000000000001';
select 'cajero NO puede devolver' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',1,true,'Efectivo','x','Cajero')::text$$, (select id from public.transactions where type='venta' and client='Ana'))) as resultado;
select 'dueño B NO puede devolver una venta de A' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',1,true,'Efectivo','x','B')::text$$, (select id from public.transactions where type='venta' and client='Ana'))) as resultado;
select 'devolver 1 con reposición' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',1,true,'Efectivo','Talla no le quedó','Dueño')::text$$, (select id from public.transactions where type='venta' and client='Ana'))) as resultado;
select 'stock +1 (esperado 48), devuelto 1' as caso, (select stock::text from public.products where id='a1000000-0000-0000-0000-000000000001')||' / '||(select returned_qty::text from public.transactions where type='venta' and client='Ana') as resultado;
select 'devolver más de lo que queda (quedan 2, pido 3) rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',3,true,'Efectivo','x','Dueño')::text$$, (select id from public.transactions where type='venta' and client='Ana'))) as resultado;
select 'cantidad decimal rechazada' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',0.5,true,'Efectivo','x','Dueño')::text$$, (select id from public.transactions where type='venta' and client='Ana'))) as resultado;
select 'método de reembolso inválido rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',1,true,'Bitcoin','x','Dueño')::text$$, (select id from public.transactions where type='venta' and client='Ana'))) as resultado;
select 'devolver 2 SIN reponer (defectuosas)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',2,false,'Yape','Defecto de fábrica','Dueño')::text$$, (select id from public.transactions where type='venta' and client='Ana'))) as resultado;
select 'stock sigue 48 (no repuso) y venta totalmente devuelta' as caso, (select stock::text from public.products where id='a1000000-0000-0000-0000-000000000001')||' / devuelto '||(select returned_qty::text from public.transactions where type='venta' and client='Ana') as resultado;
select 'suma de reembolsos = total de la venta (99.99)' as caso, sum(total)::text as resultado from public.transactions where type='devolucion_cliente' and ref_transaction_id=(select id from public.transactions where type='venta' and client='Ana');
select 'devolución sin reponer deja la nota' as caso, note as resultado from public.transactions where type='devolucion_cliente' and payment_method='Yape' and note like '%sin reponer%';
select 'ya no se puede devolver nada más' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',1,true,'Efectivo','x','Dueño')::text$$, (select id from public.transactions where type='venta' and client='Ana'))) as resultado;
select 'solo se devuelven VENTAS (no compras)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',1,false,'Efectivo','x','Dueño')::text$$, (select id from public.transactions where type='compra' limit 1))) as resultado;
select 'historial de la prenda registra la devolución repuesta' as caso, count(*)::text as resultado from public.product_history where action='Devolución de cliente' and qty=1;
select 'resumen del panel: ventas de hoy NETAS (esperado total 0.00 con 1 venta de Ana)' as caso, (t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.dashboard_transactions_summary('aaaaaaaa-0000-0000-0000-000000000001')->'salesToday')::text$$)) as resultado;
select 'cajero (registrar_ventas) VE las devoluciones' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select count(*)::text from public.transactions where type='devolucion_cliente'$$) as resultado;
-- venta antigua SIN product_id: se resuelve por SKU único
insert into public.transactions(company_id,type,date,product,sku,qty,unit_price,total,client,payment_method) values ('aaaaaaaa-0000-0000-0000-000000000001','venta',current_date,'Polo viejo','002-M-NEG',2,10,20,'Luis','Efectivo');
select 'venta antigua: repone por SKU único' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',1,true,'Efectivo','x','Dueño')::text$$, (select id from public.transactions where client='Luis'))) as resultado;
insert into public.products(id,company_id,name,sku,price) values ('d1d1d1d1-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Dup 1','DUP',5),('d1d1d1d1-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','Dup 2','DUP',5);
insert into public.transactions(company_id,type,date,product,sku,qty,unit_price,total,client,payment_method) values ('aaaaaaaa-0000-0000-0000-000000000001','venta',current_date,'Dup','DUP',1,5,5,'Eva','Efectivo');
select 'venta antigua con SKU repetido: NO adivina, rechaza la reposición' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',1,true,'Efectivo','x','Dueño')::text$$, (select id from public.transactions where client='Eva'))) as resultado;
select 'esa misma venta SÍ se puede devolver sin reponer' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',1,false,'Efectivo','x','Dueño')::text$$, (select id from public.transactions where client='Eva'))) as resultado;
select 'UPDATE directo de returned_qty por el dueño: no cambia nada' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$update public.transactions set returned_qty = 0$$) as resultado;
select 'returned_qty de la venta de Ana sigue en 3' as caso, returned_qty::text as resultado from public.transactions where type='venta' and client='Ana';

-- ═══ Regresión de record_sale (redefinida en 0036 para guardar product_id) ═══
insert into public.products(id,company_id,name,sku,price,cost,stock,min_stock,presentations) values
 ('e1e1e1e1-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Medias','MED-1',10,4,20,2,'[{"id":"pk6","name":"Pack x6","multiplier":6,"price":50,"barcode":"7750000009991"}]'::jsonb),
 ('e1e1e1e1-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','Gorro','GOR-1',20,8,1,1,'[]'::jsonb);
select 'cajero (registrar_ventas) puede vender' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select jsonb_array_length(public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"e1e1e1e1-0000-0000-0000-000000000001","name":"Medias","sku":"MED-1","qty":1}]'::jsonb,'Cajero','Pedro','Efectivo'))::text$$) as resultado;
select 'stock insuficiente rechazado' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"e1e1e1e1-0000-0000-0000-000000000002","name":"Gorro","sku":"GOR-1","qty":2}]'::jsonb,'Cajero','x','Efectivo')::text$$) as resultado;
select 'carrito de 2 líneas con la 2ª sin stock: TODO se revierte (Medias sigue en 19)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"e1e1e1e1-0000-0000-0000-000000000001","name":"Medias","sku":"MED-1","qty":5},{"id":"e1e1e1e1-0000-0000-0000-000000000002","name":"Gorro","sku":"GOR-1","qty":9}]'::jsonb,'Cajero','x','Efectivo')::text$$) as resultado;
select 'stock de Medias tras el rechazo (esperado 19)' as caso, stock::text as resultado from public.products where id='e1e1e1e1-0000-0000-0000-000000000001';
select 'precio manipulado en el carrito (price 0.01): el servidor usa el suyo' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select jsonb_array_length(public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"e1e1e1e1-0000-0000-0000-000000000001","name":"Medias","sku":"MED-1","qty":2,"price":0.01,"unitPrice":0.01,"total":0.02,"presentationId":"pk6"}]'::jsonb,'Cajero','Rosa','Yape'))::text$$) as resultado;
select '2 packs x6 a precio del servidor: total 100 y stock 19-12=7' as caso, (select total::text||' / qty '||qty::text from public.transactions where client='Rosa')||' / stock '||(select stock::text from public.products where id='e1e1e1e1-0000-0000-0000-000000000001') as resultado;
select 'el cajero NO puede devolver ni siquiera su propia venta' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', format($$select public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001','%s',1,true,'Efectivo','x','Cajero')::text$$, (select id from public.transactions where client='Rosa'))) as resultado;

-- ═══ 0037: conteo físico ═══
insert into public.products(id,company_id,name,sku,price,cost,stock,min_stock) values
 ('c0c0c0c0-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Conteo A','CNT-A',10,5,10,2),
 ('c0c0c0c0-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','Conteo B','CNT-B',10,5,4,2),
 ('c0c0c0c0-0000-0000-0000-000000000003','aaaaaaaa-0000-0000-0000-000000000001','Conteo C','CNT-C',10,5,7,2);
select 'conteo: A 10→8 (-2), B 4→6 (+2), C 7→7 (igual)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_stocktake('aaaaaaaa-0000-0000-0000-000000000001','[{"productId":"c0c0c0c0-0000-0000-0000-000000000001","expected":10,"counted":8},{"productId":"c0c0c0c0-0000-0000-0000-000000000002","expected":4,"counted":6},{"productId":"c0c0c0c0-0000-0000-0000-000000000003","expected":7,"counted":7}]'::jsonb,'Dueño','sección polos')::text$$) as resultado;
select 'stocks tras el conteo (8 / 6 / 7)' as caso, string_agg(stock::text, ' / ' order by sku) as resultado from public.products where sku like 'CNT-%';
select 'historial: 2 ajustes con nota Conteo físico' as caso, count(*)::text||' · '||string_agg(action||' '||qty::text, ', ' order by qty) as resultado from public.product_history where note like 'Conteo físico%';
select 'si una prenda cambió mientras se contaba → conflicto, NO se pisa' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_stocktake('aaaaaaaa-0000-0000-0000-000000000001','[{"productId":"c0c0c0c0-0000-0000-0000-000000000001","expected":10,"counted":3}]'::jsonb,'Dueño')->'conflicts')::text$$) as resultado;
select 'esa prenda sigue en 8' as caso, stock::text as resultado from public.products where sku='CNT-A';
select 'cajero NO puede hacer conteos' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select public.record_stocktake('aaaaaaaa-0000-0000-0000-000000000001','[{"productId":"c0c0c0c0-0000-0000-0000-000000000001","expected":8,"counted":0}]'::jsonb,'C')::text$$) as resultado;
select 'dueño de B NO puede contar prendas de A' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select public.record_stocktake('bbbbbbbb-0000-0000-0000-000000000003','[{"productId":"c0c0c0c0-0000-0000-0000-000000000001","expected":8,"counted":0}]'::jsonb,'B')::text$$) as resultado;
select 'cantidad negativa rechazada' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_stocktake('aaaaaaaa-0000-0000-0000-000000000001','[{"productId":"c0c0c0c0-0000-0000-0000-000000000001","expected":8,"counted":-1}]'::jsonb,'D')::text$$) as resultado;
select 'prendas repetidas rechazadas' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_stocktake('aaaaaaaa-0000-0000-0000-000000000001','[{"productId":"c0c0c0c0-0000-0000-0000-000000000001","expected":8,"counted":1},{"productId":"c0c0c0c0-0000-0000-0000-000000000001","expected":8,"counted":2}]'::jsonb,'D')::text$$) as resultado;
select 'lista vacía rechazada' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_stocktake('aaaaaaaa-0000-0000-0000-000000000001','[]'::jsonb,'D')::text$$) as resultado;
select 'conteo a 0: se restan las 6 unidades' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_stocktake('aaaaaaaa-0000-0000-0000-000000000001','[{"productId":"c0c0c0c0-0000-0000-0000-000000000002","expected":6,"counted":0}]'::jsonb,'D')->>'units_minus')$$) as resultado;
select 'y la prenda queda Agotada' as caso, stock::text||' / '||status as resultado from public.products where sku='CNT-B';

-- ═══ 0038: número de comprobante guardado (B-6) ═══
select 'venta de 3 líneas (3 filas en transactions)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select jsonb_array_length(public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"e1e1e1e1-0000-0000-0000-000000000001","name":"Medias","sku":"MED-1","qty":1},{"id":"c0c0c0c0-0000-0000-0000-000000000001","name":"Conteo A","sku":"CNT-A","qty":1},{"id":"c0c0c0c0-0000-0000-0000-000000000003","name":"Conteo C","sku":"CNT-C","qty":1}]'::jsonb,'Dueño','Marta','Efectivo'))::text$$) as resultado;
create temp table _c as select array_agg(id order by id) ids, (array_agg(id order by id))[1] first_id from public.transactions where client='Marta' and type='venta';
grant select on _c to authenticated;
select 'asignar número al recibo completo (3 líneas)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',(select ids from _c),'Dueño'))::text$$) as resultado;
select 'las 3 líneas comparten UN número' as caso, count(*)||' filas / '||count(distinct r.number)||' número(s)' as resultado from public.receipt_numbers r, _c where r.source_id = any(_c.ids);
select 'REIMPRESIÓN desde UNA línea: mismo número, is_copy=true y devuelve las 3 líneas' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (r->>'number')||' / copia='||(r->>'is_copy')||' / líneas='||jsonb_array_length(r->'source_ids') from (select public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',array[(select first_id from _c)],'Dueño') r) x$$) as resultado;
select 'reimprimir 5 veces NO consume números (contador no avanza)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (select value from public.invoice_counters where company_id='aaaaaaaa-0000-0000-0000-000000000001')||' → '||(select string_agg((public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',array[(select first_id from _c)],'D')->>'number'),',') from generate_series(1,5))||' → '||(select value from public.invoice_counters where company_id='aaaaaaaa-0000-0000-0000-000000000001')$$) as resultado;
create temp table _d as select id from public.transactions where client='Rosa' limit 1;
grant select on _d to authenticated;
select 'la SIGUIENTE venta recibe el número consecutivo (sin saltos)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',array[(select id from _d)],'D')->>'number')$$) as resultado, (select number::text from public.receipt_numbers where source_id=(select first_id from _c)) as numero_anterior;
select 'cajero (registrar_ventas) numera una VENTA' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',array[(select first_id from _c)],'Cajero')->>'is_copy')$$) as resultado;
create temp table _p as select id from public.transactions where type='compra' and target is null limit 1;
grant select on _p to authenticated;
select 'cajero NO numera una COMPRA (No autorizado)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',array[(select id from _p)],'Cajero')->>'number')$$) as resultado;
select 'dueño numera una COMPRA' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',array[(select id from _p)],'D')->>'is_copy')$$) as resultado;
select 'dueño de B NO numera movimientos de A' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select (public.assign_receipt_number('bbbbbbbb-0000-0000-0000-000000000003','transaction',array[(select first_id from _c)],'B')->>'number')$$) as resultado;
select 'usar la empresa A siendo de B: No autorizado' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',array[(select first_id from _c)],'B')->>'number')$$) as resultado;
select 'id inexistente rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',array['99999999-0000-0000-0000-000000000009'::uuid],'D')->>'number')$$) as resultado;
select 'lista vacía rechazada' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',array[]::uuid[],'D')->>'number')$$) as resultado;
select 'tipo inválido rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','factura',array[(select first_id from _c)],'D')->>'number')$$) as resultado;
select 'mezclar líneas de recibos distintos rechazado' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','transaction',array[(select first_id from _c),(select id from _d)],'D')->>'number')$$) as resultado;
select 'INSERT directo en receipt_numbers rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.receipt_numbers(company_id,source_type,source_id,number) values ('aaaaaaaa-0000-0000-0000-000000000001','transaction',gen_random_uuid(),999)$$) as resultado;
select 'UPDATE directo (cambiar el número) rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$update public.receipt_numbers set number = 1$$) as resultado;
select 'el número no cambió tras el UPDATE directo' as caso, (select number::text from public.receipt_numbers where source_id=(select first_id from _c)) as resultado;
select 'cajero ve los números de las ventas (RLS, > 0)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select (count(*) > 0)::text from public.receipt_numbers$$) as resultado;
select 'dueño de B NO ve los números de A (esperado 0)' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select count(*)::text from public.receipt_numbers$$) as resultado;
insert into public.supplier_sales(id,company_id,supplier,product,qty,unit_price,total,status,date) values ('55555555-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Textiles','Polo',1,5,5,'Entregado',current_date);
select 'numerar una devolución a proveedor (supplier_sale)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','supplier_sale',array['55555555-0000-0000-0000-000000000001'::uuid],'D')->>'number')$$) as resultado;
select 'cajero sin permiso de proveedores NO numera supplier_sale' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select (public.assign_receipt_number('aaaaaaaa-0000-0000-0000-000000000001','supplier_sale',array['55555555-0000-0000-0000-000000000001'::uuid],'C')->>'number')$$) as resultado;
select 'el lote ahora devuelve el id de su egreso' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_assorted_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','Lote para numerar',2,3,'Efectivo','','D')->>'transaction_id') is not null$$) as resultado;

-- ═══ 0039: A-10 / A-12 / A-13 ═══
insert into public.products(id,company_id,name,sku,price,cost,stock,min_stock) values
 ('1d1d1d1d-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Idem A','IDM-A',10,4,50,2),
 ('1d1d1d1d-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','Idem B','IDM-B',10,4,1,1);
-- A-10
select 'A-10: el dueño de A pregunta por SU suscripción (true)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.is_subscription_active('aaaaaaaa-0000-0000-0000-000000000001')::text$$) as resultado;
select 'A-10: el dueño de B pregunta por la de A → false (no se revela)' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select public.is_subscription_active('aaaaaaaa-0000-0000-0000-000000000001')::text$$) as resultado;
select 'A-10: sin rol de API (funciones internas) sigue respondiendo (true)' as caso, public.is_subscription_active('aaaaaaaa-0000-0000-0000-000000000001')::text as resultado;
select 'A-10: la escritura normal del dueño sigue permitida (trigger de suscripción)' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$update public.products set description='ok' where id='1d1d1d1d-0000-0000-0000-000000000001'$$) as resultado;
-- A-13: venta idempotente
select 'A-13 venta con request_id (1ª vez)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"1d1d1d1d-0000-0000-0000-000000000001","name":"Idem A","sku":"IDM-A","qty":2}]'::jsonb,'D','Ida','Efectivo',null,'11111111-0000-0000-0000-000000000001')::text$$) as resultado;
select 'A-13 mismo request_id (2ª vez, reintento): devuelve LO MISMO' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"1d1d1d1d-0000-0000-0000-000000000001","name":"Idem A","sku":"IDM-A","qty":2}]'::jsonb,'D','Ida','Efectivo',null,'11111111-0000-0000-0000-000000000001')::text$$) as resultado;
select 'A-13 una sola venta registrada y stock 48 (no 46)' as caso, (select count(*) from public.transactions where client='Ida')||' venta(s) / stock '||(select stock::text from public.products where id='1d1d1d1d-0000-0000-0000-000000000001') as resultado;
select 'A-13 misma clave con OTROS datos → rechazada' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"1d1d1d1d-0000-0000-0000-000000000001","name":"Idem A","sku":"IDM-A","qty":9}]'::jsonb,'D','Ida','Efectivo',null,'11111111-0000-0000-0000-000000000001')::text$$) as resultado;
select 'A-13 sin request_id funciona como siempre (2 ventas)' as caso, (t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select jsonb_array_length(public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"1d1d1d1d-0000-0000-0000-000000000001","name":"Idem A","sku":"IDM-A","qty":1}]'::jsonb,'D','Idb','Efectivo'))::text$$)) as primera, (t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select jsonb_array_length(public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"1d1d1d1d-0000-0000-0000-000000000001","name":"Idem A","sku":"IDM-A","qty":1}]'::jsonb,'D','Idb','Efectivo'))::text$$)) as segunda;
select 'A-13 stock tras 2 ventas sin clave (esperado 46)' as caso, stock::text as resultado from public.products where id='1d1d1d1d-0000-0000-0000-000000000001';
select 'A-13 venta que falla (sin stock) con clave' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"1d1d1d1d-0000-0000-0000-000000000002","name":"Idem B","sku":"IDM-B","qty":5}]'::jsonb,'D','Idc','Efectivo',null,'22222222-0000-0000-0000-000000000002')::text$$) as resultado;
update public.products set stock = 10 where id='1d1d1d1d-0000-0000-0000-000000000002';
select 'A-13 la MISMA clave ahora sí funciona (no quedó guardada la falla)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select jsonb_array_length(public.record_sale('aaaaaaaa-0000-0000-0000-000000000001','[{"id":"1d1d1d1d-0000-0000-0000-000000000002","name":"Idem B","sku":"IDM-B","qty":5}]'::jsonb,'D','Idc','Efectivo',null,'22222222-0000-0000-0000-000000000002'))::text$$) as resultado;
insert into public.products(id,company_id,name,sku,price,stock,min_stock) values ('1d1d1d1d-0000-0000-0000-0000000000bb','bbbbbbbb-0000-0000-0000-000000000003','Idem de B','IDM-BB',10,5,1);
select 'A-13 otra empresa con la MISMA clave no choca (independientes)' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select jsonb_array_length(public.record_sale('bbbbbbbb-0000-0000-0000-000000000003','[{"id":"1d1d1d1d-0000-0000-0000-0000000000bb","name":"Idem de B","sku":"IDM-BB","qty":1}]'::jsonb,'B','cb','Efectivo',null,'11111111-0000-0000-0000-000000000001'))::text$$) as resultado;
select 'A-13 compra de prenda (1ª)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','piso','1d1d1d1d-0000-0000-0000-000000000001',null,5,3,'Efectivo','','D',null,null,'33333333-0000-0000-0000-000000000003')->>'transaction_id')$$) as resultado;
select 'A-13 compra de prenda (reintento): MISMA transacción' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_garment_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','piso','1d1d1d1d-0000-0000-0000-000000000001',null,5,3,'Efectivo','','D',null,null,'33333333-0000-0000-0000-000000000003')->>'transaction_id')$$) as resultado;
select 'A-13 stock +5 una sola vez (46→51)' as caso, stock::text as resultado from public.products where id='1d1d1d1d-0000-0000-0000-000000000001';
select 'A-13 lote (1ª y reintento) → un solo lote' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_assorted_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','Lote idem',3,2,'Efectivo','','D',null,null,'44444444-0000-0000-0000-000000000004')->>'lot_id')$$) as primera, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_assorted_purchase('aaaaaaaa-0000-0000-0000-000000000001',null,'x','Lote idem',3,2,'Efectivo','','D',null,null,'44444444-0000-0000-0000-000000000004')->>'lot_id')$$) as reintento;
select 'A-13 lotes "Lote idem" en la base (esperado 1)' as caso, count(*)::text as resultado from public.assorted_lots where description='Lote idem';
create temp table _i as select id from public.transactions where client='Ida' and type='venta' limit 1;
grant select on _i to authenticated;
select 'A-13 devolución de cliente (1ª)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001',(select id from _i),1,true,'Efectivo','x','D',null,null,'55555555-0000-0000-0000-000000000005')->>'refund')$$) as resultado;
select 'A-13 devolución de cliente (reintento) → mismo reembolso, 1 sola devolución' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (public.record_customer_return('aaaaaaaa-0000-0000-0000-000000000001',(select id from _i),1,true,'Efectivo','x','D',null,null,'55555555-0000-0000-0000-000000000005')->>'refund')$$) as resultado, (select returned_qty::text from public.transactions where id=(select id from _i)) as devuelto;
select 'A-13 devolución a proveedor desde el piso (1ª y reintento)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.return_floor_to_supplier('aaaaaaaa-0000-0000-0000-000000000001','1d1d1d1d-0000-0000-0000-000000000001',2,5,null,'x','idem','D','Entregado',null,'66666666-0000-0000-0000-000000000006')::text$$) as primera, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.return_floor_to_supplier('aaaaaaaa-0000-0000-0000-000000000001','1d1d1d1d-0000-0000-0000-000000000001',2,5,null,'x','idem','D','Entregado',null,'66666666-0000-0000-0000-000000000006')::text$$) as reintento;
select 'A-13 una sola devolución a proveedor "idem"' as caso, count(*)::text as resultado from public.supplier_sales where note='idem';
select 'A-13 las claves no se pueden leer ni escribir desde la API' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$select * from public.idempotency_keys$$) as lectura, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.idempotency_keys(company_id,request_id,fn,fingerprint,result) values ('aaaaaaaa-0000-0000-0000-000000000001',gen_random_uuid(),'x','x','{}')$$) as escritura;
insert into public.assorted_lots(id,company_id,description,qty_total,unit_cost,total,payment_method,created_by) values ('77777777-0000-0000-0000-000000000007','aaaaaaaa-0000-0000-0000-000000000001','Lote a anular (A-12)',4,5,20,'Yape','D');
insert into public.transactions(company_id,type,target,date,product,qty,unit_cost,total,lot_id,payment_method) values ('aaaaaaaa-0000-0000-0000-000000000001','compra','lote',current_date,'Lote surtido: A-12',4,5,20,'77777777-0000-0000-0000-000000000007','Yape');
select 'A-12 anular el lote' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$select public.cancel_assorted_lot('aaaaaaaa-0000-0000-0000-000000000001','77777777-0000-0000-0000-000000000007','error de digitación','Dueño')$$) as resultado;
select 'A-12 queda la constancia con la fila original completa' as caso, (original->>'total')||' / '||(original->>'payment_method')||' / motivo: '||reason||' / por '||voided_by as resultado from public.voided_transactions where lot_id='77777777-0000-0000-0000-000000000007';
select 'A-12 el egreso ya no cuenta en transactions' as caso, count(*)::text as resultado from public.transactions where lot_id='77777777-0000-0000-0000-000000000007';
select 'A-12 el dueño (ver_metricas) ve la constancia (>0)' as caso, t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select (count(*) > 0)::text from public.voided_transactions$$) as resultado;
select 'A-12 el cajero NO la ve (0)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select count(*)::text from public.voided_transactions$$) as resultado;
select 'A-12 dueño de B NO la ve (0)' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select count(*)::text from public.voided_transactions$$) as resultado;
select 'A-12 no se puede borrar la constancia' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$delete from public.voided_transactions$$) as resultado;
