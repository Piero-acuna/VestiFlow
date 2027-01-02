begin;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
set local role authenticated;
do $$
declare c uuid:=auth.uid();s uuid; p uuid; w uuid; l uuid:='10c10c10-0000-0000-0000-000000000001'; k uuid:=gen_random_uuid(); sale uuid; lot uuid; res jsonb; n text:='Vestido';
begin
insert into suppliers(company_id,name) values(c,'Textil') returning id into s;
insert into products(company_id,name,sku,price,cost,stock,min_stock) values(c,n,'VESTEST',100,0,0,1) returning id into p;
insert into warehouse_products(company_id,name,sku,pack_qty,pack_name) values(c,n,'VESTEST',1,'Prenda') returning id into w;
for i in 1..2 loop
perform record_garment_purchase(c,s,'Textil','piso',p,null,5,20,'Efectivo','','Ana',p_request_id=>k);
end loop;
assert (select stock=5 from products where id=p);
perform record_garment_purchase(c,s,'Textil','almacen',w,l,5,20,'Efectivo','','Ana',p_request_id=>gen_random_uuid());
assert (select qty=5 from warehouse_stock where product_id=w);
raise notice 'Compras reales en prueba %, importe %',(select total_orders from suppliers where id=s),(select total_spent from vf_read_suppliers where id=s);
k:=gen_random_uuid();
for i in 1..2 loop
sale:=return_floor_to_supplier(c,p,5,20,s,'Textil','','Ana','Pendiente',current_date,k);
end loop;
raise notice 'Piso pendiente %',(select stock from products where id=p);
begin delete from products where id=p;assert false,'No se bloqueó la operación';exception when raise_exception then assert sqlerrm like '%pendiente%',sqlerrm;end;
update supplier_sales set status='Entregado' where id=sale;
raise notice 'Estado %',(select status from supplier_sales where id=sale);
perform cancel_supplier_sale(c,sale,'Ana');
perform cancel_supplier_sale(c,sale,'Ana');
assert (select stock=5 from products where id=p);
raise notice 'Piso tras cancelar dos veces %',(select stock from products where id=p);
sale:=sell_warehouse_to_supplier(c,w,n,'VESTEST','','10c10c10-0000-0000-0000-000000000001','Estante A',5,'Prenda',1,20,'Textil','','Ana','Pendiente',current_date,'10:20',s,gen_random_uuid());
assert (select qty=0 from warehouse_stock where product_id=w);
begin delete from warehouse_locations where id=l;assert false,'No se bloqueó la operación';exception when raise_exception then assert sqlerrm like '%pendiente%',sqlerrm;end;
begin perform delete_warehouse_product(c,w);assert false,'No se bloqueó la operación';exception when raise_exception then assert sqlerrm like '%pendiente%',sqlerrm;end;

perform cancel_supplier_sale(c,sale,'Ana');
assert (select qty=5 from warehouse_stock where product_id=w);
raise notice 'almacén OK';
res:=record_assorted_purchase(c,s,'Textil','Surtido',10,20,'Efectivo','','Ana',p_request_id=>gen_random_uuid());
lot:=(res->>'lot_id')::uuid;
k:=gen_random_uuid();
for i in 1..2 loop
res:=vf_classify_lot(c,lot,jsonb_build_array(jsonb_build_object('destination','piso','productId',p,'qty',2)),'Ana',current_date,'10:05',k,0);assert res->>'remaining'='8';
raise notice 'clasificación % quedan %',i,res->>'remaining';
end loop;
assert (select stock=7 from products where id=p);
assert (select qty_classified=2 from assorted_lots where id=lot);
begin perform vf_classify_lot(c,lot,jsonb_build_array(jsonb_build_object('destination','piso','productId',p,'qty',2)),'Ana',current_date,'10:05',gen_random_uuid(),0);assert false,'No se bloqueó la operación';exception when raise_exception then assert sqlerrm like '%cambió%',sqlerrm;end;
begin delete from suppliers where id=s;assert false,'No se bloqueó la operación';exception when raise_exception then assert sqlerrm like '%historial%',sqlerrm;end;
update suppliers set status='Inactivo' where id=s;
begin perform record_garment_purchase(c,s,'Textil','piso',p,null,1,20,'Efectivo','','Ana',p_request_id=>gen_random_uuid());assert false,'No se bloqueó la operación';exception when raise_exception then assert sqlerrm like '%activo%',sqlerrm;end;
assert (select stock=7 from products where id=p);
assert (select count(*)=3 from transactions where supplier_id=s);
insert into suppliers(company_id,name) values(c,'Sin operaciones') returning id into s;
delete from suppliers where id=s;
assert not exists(select 1 from suppliers where id=s);
end $$;
rollback;
