begin;
reset role;
set request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
set local role authenticated;
do $$
declare rid uuid:=gen_random_uuid(); dest uuid; blocked boolean; c uuid:=auth.uid(); w uuid; p uuid; l uuid:='10c10c10-0000-0000-0000-000000000001'; st uuid:=gen_random_uuid(); n text:='Vestido Canalé · M · Negro'; k text:='VES-M-NEG';
begin
insert into warehouse_products(company_id,name,sku,style_id,size,color,barcode,pack_qty,unit_price,cost) values(c,n,k,st,'M','Negro','12345',1,95,27) returning id into w;
for i in 1..2 loop perform vf_movimiento_almacen(c,rid,'entrada',w,null,l,7,'Inicial','Ana'); end loop;
rid:=gen_random_uuid();
insert into products(company_id,name,sku,price,cost,stock,min_stock,style_id,size,color,barcode) values(c,n,k,95,27,0,2,st,'M','Negro','12345') returning id into p;
assert (select stock=0 from products where id=p);

insert into warehouse_locations(company_id,name) values(c,'Zona C') returning id into dest;
blocked:=false;begin delete from warehouse_locations where id=l;exception when raise_exception then blocked:=true;end;assert blocked;
blocked:=false;begin delete from warehouse_products where id=w;exception when raise_exception then blocked:=true;end;assert blocked;
blocked:=false;begin perform delete_warehouse_product(c,w);exception when raise_exception then blocked:=true;end;assert blocked;
blocked:=false;begin delete from warehouse_stock where product_id=w;exception when raise_exception then blocked:=true;end;assert blocked;
blocked:=false;begin perform add_warehouse_movement(c,'traslado',w,n,k,2,l,'Zona B',l,'Zona B');exception when raise_exception then blocked:=true;end;assert blocked;
blocked:=false;begin perform add_warehouse_movement(c,'salida',w,n,k,2,l,'Zona B');exception when raise_exception then blocked:=true;end;assert blocked;
blocked:=false;begin perform add_warehouse_movement(c,'salida',w,n,k,-2,l,'Zona B',null,null,'Baja');exception when raise_exception then blocked:=true;end;assert blocked;
blocked:=false;begin update products set name='Otra' where id=p;perform send_warehouse_to_inventory(c,w,n,k,l,'Zona B',2,'Prenda',2,p,n,'Test','Ana');exception when raise_exception then blocked:=true;end;assert blocked;
blocked:=false;begin update products set barcode='999' where id=p;perform send_warehouse_to_inventory(c,w,n,k,l,'Zona B',2,'Prenda',2,p,n,'Test','Ana');exception when raise_exception then blocked:=true;end;assert blocked;

assert (select qty=7 from warehouse_stock where product_id=w);
for i in 1..2 loop
 perform vf_movimiento_almacen(c,rid,'envio_inventario',w,l,p,2,'Reposición','Ana');
end loop;
assert (select stock=2 from products where id=p);
rid:=gen_random_uuid();
for i in 1..2 loop
 perform vf_movimiento_almacen(c,rid,'traslado',w,l,dest,5,'Mover','Ana');
end loop;
delete from warehouse_locations where id=l;
assert not exists(select 1 from warehouse_locations where id=l);
perform vf_movimiento_almacen(c,gen_random_uuid(),'salida',w,dest,null,5,'Dañadas','Ana');
assert (select qty=0 from warehouse_stock where product_id=w);
perform delete_warehouse_product(c,w);
assert not exists(select 1 from warehouse_products where id=w);
assert (select count(*)=4 from warehouse_movements where product_id=w);
end $$;
rollback;
