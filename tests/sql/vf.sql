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
\set ON_ERROR_STOP on
insert into products(id,company_id,name,sku,price,cost,stock,min_stock) values
 ('a1000000-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','Polo','P01',50,20,10,1);
set role authenticated;
set request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); k uuid:=gen_random_uuid(); p uuid:='a1000000-0000-0000-0000-000000000001';
 b jsonb; r jsonb; q jsonb; cid uuid; h uuid; v uuid; fail boolean:=false;
begin
 begin perform vf_ops('bbbbbbbb-0000-0000-0000-000000000003','read'); exception when others then fail:=true; end;
 assert fail;
 perform vf_ops(c,'open','{"amount":100}',gen_random_uuid());
 perform vf_ops(c,'promo','{"name":"Oferta","mode":"2x1","qty":2,"value":1,"minimum":0,"start":"2020-01-01","end":"2099-01-01"}',gen_random_uuid());
 perform vf_ops(c,'customer','{"name":"Ana","doc":"12345678"}',gen_random_uuid());
 select (x->>'id')::uuid into cid from jsonb_array_elements(vf_ops(c,'read')->'records') x where x->>'kind'='customer';
 perform vf_ops(c,'hold',jsonb_build_object('customer',cid,'product',p,'qty',2,'due',current_date+5),gen_random_uuid());
 select (x->>'id')::uuid into h from jsonb_array_elements(vf_ops(c,'read')->'records') x where x->>'kind'='hold';
 perform vf_ops(c,'deposit',jsonb_build_object('id',h,'amount',10),gen_random_uuid());
 b:=jsonb_build_object('id',h,'customer',cid,'cart',jsonb_build_array(jsonb_build_object('id',p,'qty',2)));
 q:=vf_ops(c,'quote',b);
 assert (q->>'total')::numeric=50;
 b:=b||jsonb_build_object('quote',q,'split','{"Yape":25,"Efectivo":15}'::jsonb);
 r:=vf_ops(c,'sale',b,k);
 assert r=vf_ops(c,'sale',b,k);
 assert (select stock from products where id=p)=8;
 assert (select total from transactions where id=(r->'ids'->>0)::uuid)=50;
 r:=vf_ops(c,'return',jsonb_build_object('id',r->'ids'->>0,'qty',1,'method','Vale','restock',true),gen_random_uuid());
 assert (r->>'refund')::numeric=25;
 v:=(r->>'voucher')::uuid;
 b:=jsonb_build_object('voucher',v,'voucherBalance',25,'cart',jsonb_build_array(jsonb_build_object('id',p,'qty',1)));
 q:=vf_ops(c,'quote',b);
 perform vf_ops(c,'sale',b||jsonb_build_object('quote',q,'split','{"Efectivo":25}'::jsonb),gen_random_uuid());
 perform vf_ops(c,'flow','{"type":"Gasto","amount":10,"note":"Luz"}',gen_random_uuid());
 perform vf_ops(c,'batch',jsonb_build_object('supplier','5a5a5a5a-0000-0000-0000-000000000001','items',jsonb_build_array(jsonb_build_object('id',p,'qty',3,'cost',20)),'method','Transferencia'),gen_random_uuid());
 assert (select stock from products where id=p)=11;
 assert jsonb_array_length(vf_ops(c,'report',jsonb_build_object('from',current_date-1,'to',current_date+1))->'lines')=4;
 perform vf_ops(c,'close','{"amount":140}',gen_random_uuid());
 raise notice 'OK empresa, turno, descuento, reserva, mixto, reintento, vale, lote, reporte, arqueo';
end $$;
reset role;
set role authenticated;
set request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); p uuid:='a1000000-0000-0000-0000-000000000001'; k uuid; q jsonb;b jsonb;bad boolean:=false;
begin
 perform vf_ops(c,'open','{"amount":10}',gen_random_uuid());
 perform vf_ops(c,'account','{"note":"Cliente prueba","amount":50,"direction":"Cobrar","due":"2028-01-01"}',gen_random_uuid());
 select (x->>'id')::uuid into k from jsonb_array_elements(vf_ops(c,'read')->'records') x where x->>'kind'='account';
 perform vf_ops(c,'settle',jsonb_build_object('id',k,'amount',20),gen_random_uuid());
 begin perform vf_ops(c,'settle',jsonb_build_object('id',k,'amount',35),gen_random_uuid()); exception when others then bad:=true; end;
 assert bad;
 perform vf_ops(c,'goal',jsonb_build_object('amount',1000,'rate',3,'manualMax',10,'seller','eeeeeeee-0000-0000-0000-000000000002'),gen_random_uuid());
 perform vf_ops(c,'promo','{"name":"Código","mode":"percent","qty":1,"value":20,"minimum":0,"start":"2020-01-01","end":"2099-01-01","code":"CLUB","limit":1}',gen_random_uuid());
 b:=jsonb_build_object('cart',jsonb_build_array(jsonb_build_object('id',p,'qty',1)),'coupon','club');
 q:=vf_ops(c,'quote',b);
 assert (q->>'total')::numeric=40;
 bad:=false;
 begin perform vf_ops(c,'sale',b||jsonb_build_object('quote',q,'split','{"Efectivo":39}'::jsonb),gen_random_uuid());exception when others then bad:=true; end;
 assert bad;
 perform vf_ops(c,'sale',b||jsonb_build_object('quote',q,'split','{"Efectivo":40}'::jsonb),gen_random_uuid());
 assert (vf_ops(c,'quote',b)->>'total')::numeric=50;
 perform vf_ops(c,'close','{"amount":70}',gen_random_uuid());
 raise notice 'OK límites de uso, saldos y reversión del pago incorrecto';
end $$;
set request.jwt.claim.sub='eeeeeeee-0000-0000-0000-000000000002';
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001'; b jsonb:='{"cart":[{"id":"a1000000-0000-0000-0000-000000000001","qty":1}],"manual":10}'; bad boolean:=false;
begin
 assert (vf_ops(c,'quote',b)->>'total')::numeric=45;
 begin perform vf_ops(c,'quote',b||'{"manual":11}');exception when others then bad:=true; end; assert bad;
 bad:=false;
 begin perform vf_ops(c,'admin');exception when others then bad:=true; end;assert bad;
 raise notice 'OK permisos de cajero y descuento delegado';
end $$;
reset role;
