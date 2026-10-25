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
select 'EXECUTE como anon rechazado' as caso, (select case when has_function_privilege('anon','public.record_garment_purchase(uuid,uuid,text,text,uuid,uuid,numeric,numeric,text,text,text,date,text)','execute') then 'ANON PUEDE EJECUTAR' else 'OK sin permiso' end) as resultado;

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
