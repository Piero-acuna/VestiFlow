begin;
insert into public.warehouse_products(id,company_id,name,sku,base_name,size,color,style_id,pack_name,pack_qty) values
 ('a2000000-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Polo · M · Negro','002-M-NEG','Polo','M','Negro','57000000-0000-0000-0000-000000000001','Prenda',1);
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
insert into suppliers(company_id,name) values(auth.uid(),'Prueba');
insert into warehouse_stock(id,company_id,product_id,location_id,qty) select p.id::text||'__'||l.id::text,auth.uid(),p.id,l.id,4 from warehouse_products p,warehouse_locations l where p.sku='002-M-NEG' and l.id='10c10c10-0000-0000-0000-000000000001';
set local role authenticated;
do $$
declare s uuid; k uuid:=gen_random_uuid();
begin
select id into strict s from suppliers where name='Prueba';
for i in 1..2 loop
perform public.sell_warehouse_to_supplier(auth.uid(),'a2000000-0000-0000-0000-000000000001','Polo · M · Negro','002-M-NEG','','10c10c10-0000-0000-0000-000000000001','Estante A',1,'Prenda',1,50,'Prueba','','Dueño','Entregado',current_date,('10:2'||i),s,k);
end loop;
assert (select qty from warehouse_stock where product_id='a2000000-0000-0000-0000-000000000001')=3;
assert (select count(*) from supplier_sales where supplier='Prueba')=1;
raise notice 'OK salida a proveedor repetida, stock 4 a 3';
end $$;
rollback;
