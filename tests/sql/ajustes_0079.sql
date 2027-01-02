begin;
reset role;
set request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); p uuid:=gen_random_uuid(); w uuid:=gen_random_uuid();
 l uuid:='10c10c10-0000-0000-0000-000000000001'; q numeric; r jsonb;
begin
 insert into products(id,company_id,name,sku,price,cost,stock,min_stock) values(p,c,'Prueba','AJ-79',10,1,8,1);
 foreach q in array array[15,0,-1,0.5,0.0001,null]::numeric[] loop
  begin perform adjust_product_stock(c,p,'remove',q,'Prueba'); assert false;
  exception when raise_exception then assert sqlerrm like 'Stock insuficiente%' or sqlerrm like '%cantidad%'; end;
 end loop;
 begin perform adjust_product_stock(c,p,'add',0.5,'Prueba'); assert false;
 exception when raise_exception then assert sqlerrm like '%entera%'; end;
 begin perform adjust_product_stock(c,p,'otro',1,'Prueba'); assert false;
 exception when raise_exception then assert sqlerrm like 'Elige%'; end;
 begin perform record_stocktake(c,jsonb_build_array(jsonb_build_object('productId',p,'counted',4.5,'expected',8)),'Prueba'); assert false;
 exception when raise_exception then assert sqlerrm like 'Conteo inválido%'; end;
 assert (select stock=8 from products where id=p);
 assert not exists(select from product_history where product_id=p);
 assert adjust_product_stock(c,p,'remove',8,'Prueba')=0;
 assert exists(select from vf_read_product_history where product_id=p and qty=8 and stock_before=8 and stock_after=0);
 r:=record_stocktake(c,jsonb_build_array(jsonb_build_object('productId',p,'counted',3,'expected',8)),'Prueba');
 assert jsonb_array_length(r->'conflicts')=1;
 perform record_stocktake(c,jsonb_build_array(jsonb_build_object('productId',p,'counted',3,'expected',0)),'Prueba');
 assert exists(select from vf_read_product_history where product_id=p and qty=3 and stock_before=0 and stock_after=3);
 insert into warehouse_products(id,company_id,name,sku) values(w,c,'Almacén','AJ-79');
 assert adjust_warehouse_stock(c,w,'Almacén','AJ-79',l,'A',8)=8;
 foreach q in array array[-15,1.5]::numeric[] loop
  begin perform adjust_warehouse_stock(c,w,'Almacén','AJ-79',l,'A',q); assert false;
  exception when raise_exception then assert sqlerrm like 'Stock insuficiente%' or sqlerrm like '%entera%'; end;
 end loop;
 assert (select qty=8 from warehouse_stock where product_id=w);
 update products set unit_type='peso' where id=p;
 assert adjust_product_stock(c,p,'add',0.125,'Prueba')=3.125;
 raise notice 'OK ajustes 0079';
end $$;
rollback;
