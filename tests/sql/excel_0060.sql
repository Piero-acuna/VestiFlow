begin;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
set local role authenticated;
do $$
declare p uuid; c uuid:=auth.uid(); loc uuid:='10c10c10-0000-0000-0000-000000000001';
begin
 insert into warehouse_products(company_id,name,sku,barcode,min_stock,pack_name,pack_qty,unit_price,cost)
 values(c,'Camisa M','M-219','000123',3,'Prenda',1,59.9,25) returning id into p;
 perform add_warehouse_movement(c,'entrada',p,'Camisa M','M-219',4,null,null,loc,'Estante A','Stock inicial','Dueño','Prenda',1);
 assert (select qty from warehouse_stock where product_id=p and location_id=loc)=4;
 assert (select barcode='000123' and min_stock=3 from warehouse_products where id=p);
 begin
  insert into warehouse_products(company_id,name,sku,barcode,pack_name,pack_qty)
  values(c,'Otra','M-220','000123','Prenda',1);
  assert false;
 exception when unique_violation then null; end;
 assert not exists(select from products where sku='M-219');
 raise notice 'OK almacén, ubicación, códigos e independencia de tienda';
end $$;
rollback;
