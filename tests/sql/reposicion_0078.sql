begin;
reset role;
set request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); w uuid:=gen_random_uuid(); l uuid:='10c10c10-0000-0000-0000-000000000001';
 p uuid; tier text; n int; b jsonb; r jsonb; sid uuid; sale_id text; x text;
begin
 select count(*) into n from products where company_id=c;
 insert into products(company_id,name,sku,price,cost,stock,min_stock)
 select c,'Variante '||i,'SKU-'||i,10,2,0,0 from generate_series(1,800-n) i;
 insert into warehouse_products(id,company_id,name,sku) values(w,c,'Variante 3','SKU-3');
 perform public.adjust_warehouse_stock(c,w,'Variante 3','SKU-3',l,'Estante A',10);
 select id into p from products where company_id=c and sku='SKU-3';
 sid:=(caja_operar(c,'abrir',null,100,'',gen_random_uuid())->>'id')::uuid;
 foreach tier in array array['start','pro'] loop
  update subscriptions set periods=jsonb_build_array(jsonb_build_object('tier',tier,'at',now()-interval '1 day')) where company_id=c;
  assert vf_costos_internos.exceso_catalogo(c);
  assert t_try(c,format('select public.adjust_product_stock(%L,%L,''add'',5,''Dueño'')',c,p)) like '%Superaste%';
  assert t_try(c,format('select public.record_purchase(%L,null,null,%L,''Prenda'',''SKU'',null,3,2,6,null,''Dueño'')',c,p)) like '%Superaste%';
  x:=t_try(c,format('select public.send_warehouse_to_inventory(%L,%L,''Variante 3'',''SKU-3'',%L,''Estante A'',2,''unidad'',2,%L,''Variante 3'',''traslado'',''Dueño'')',c,w,l,p));
  assert x like 'RECHAZADO%',x;
  assert (select stock=0 from products where id=p);
  assert (select qty=10 from warehouse_stock where product_id=w);
  if tier='pro' then
   begin
    perform public.adjust_warehouse_stock(c,w,'Variante 3','SKU-3',l,'Estante A',1);
    assert false;
   exception when raise_exception then assert sqlerrm like '%Superaste%'; end;
   perform public.adjust_warehouse_stock(c,w,'Variante 3','SKU-3',l,'Estante A',-1);
  end if;
  b:=jsonb_build_object('turno',sid,'cart',jsonb_build_array(jsonb_build_object('id','a1000000-0000-0000-0000-000000000001','qty',1)));
  r:=vf_ops(c,'sale',b||jsonb_build_object('quote',vf_ops(c,'quote',b),'split','{"Efectivo":50}'::jsonb),gen_random_uuid());
  sale_id:=r->'ids'->>0;
  r:=vf_ops(c,'return',jsonb_build_object('id',sale_id,'qty',1,'method','Efectivo','restock',true),gen_random_uuid());
  assert (r->>'restocked')::boolean;
  assert not exists(select from vf_costos_internos.retorno_stock);
  assert t_try(c,format('select public.adjust_product_stock(%L,%L,''add'',1,''Dueño'')',c,'a1000000-0000-0000-0000-000000000001')) like '%Superaste%';
 end loop;
 delete from products where id in (select id from products where company_id=c and sku like 'SKU-%' and id<>p order by sku limit 400);
 assert not vf_costos_internos.exceso_catalogo(c);
 assert t_try(c,format('select public.adjust_product_stock(%L,%L,''add'',1,''Dueño'')',c,p))='OK';
 update subscriptions set periods='[]' where company_id=c;
 assert vf_tier(c)='max' and not vf_costos_internos.exceso_catalogo(c);
 raise notice 'OK 800 variantes, ventas, devoluciones y reposición al regularizar';
end $$;
rollback;
