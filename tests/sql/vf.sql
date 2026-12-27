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
 b jsonb; r jsonb; q jsonb; sid uuid; h uuid; v uuid; fail boolean:=false;
begin
 begin perform vf_ops('bbbbbbbb-0000-0000-0000-000000000003','read'); exception when others then fail:=true; end;
 assert fail;
 perform vf_ops(c,'promo','{"name":"Oferta","mode":"2x1","qty":2,"value":1,"minimum":0,"start":"2020-01-01","end":"2099-01-01"}',gen_random_uuid());
 fail:=false;
 begin
   perform vf_ops(c,'promo','{"name":"Privada","code":"TEST","mode":"2x1","qty":2,"value":1,"minimum":0,"start":"2020-01-01","end":"2099-01-01"}',gen_random_uuid());
 exception when others then fail:=sqlerrm='Solo se admiten promociones automáticas'; end;
 assert fail, 'Una campaña privada no debe convertirse en promoción automática';
 perform vf_ops(c,'reserve',jsonb_build_object('name','Ana','phone','987654321','product',p,'qty',2,'due',current_date+5),gen_random_uuid());
 select (x->>'id')::uuid into h from jsonb_array_elements(vf_ops(c,'read')->'records') x where x->>'kind'='hold';
 fail:=false;
 begin perform vf_ops(c,'sale','{}',gen_random_uuid()); exception when others then fail:=sqlerrm like 'Abre un turno%'; end;
 assert fail;
 sid:=(caja_operar(c,'abrir',null,100,'',gen_random_uuid())->>'id')::uuid;
 perform caja_operar(c,'ingreso',sid,5,'Cambio',gen_random_uuid());
 perform caja_operar(c,'retiro',sid,3,'Movilidad',gen_random_uuid());
 perform vf_ops(c,'deposit',jsonb_build_object('id',h,'amount',10),gen_random_uuid());
 b:=jsonb_build_object('id',h,'turno',sid,'cart',jsonb_build_array(jsonb_build_object('id',p,'qty',2)));
 q:=vf_ops(c,'quote',b);
 assert (q->>'total')::numeric=50;
 b:=b||jsonb_build_object('quote',q,'split','{"Yape":25,"Efectivo":15}'::jsonb);
 r:=vf_ops(c,'sale',b,k);
 assert r=vf_ops(c,'sale',b,k);
 assert (select stock from products where id=p)=8;
 assert (select total from vf_read_transactions where id=(r->'ids'->>0)::uuid)=50;
 fail:=false;
 begin perform vf_ops(c,'return',jsonb_build_object('id',r->'ids'->>0,'qty',1,'method','Vale','restock',true),gen_random_uuid());
 exception when others then fail:=sqlerrm like 'Elige un medio%'; end;
 assert fail;
 r:=vf_ops(c,'return',jsonb_build_object('id',r->'ids'->>0,'qty',1,'method','Efectivo','restock',true),gen_random_uuid());
 assert (r->>'refund')::numeric=25;
 b:=jsonb_build_object('turno',sid,'cart',jsonb_build_array(jsonb_build_object('id',p,'qty',1)));
 fail:=false;
 begin perform vf_ops(c,'sale',b||jsonb_build_object('voucher',gen_random_uuid()),gen_random_uuid());
 exception when others then fail:=sqlerrm like 'Este medio%'; end;
 assert fail;
 q:=vf_ops(c,'quote',b);
 perform vf_ops(c,'sale',b||jsonb_build_object('quote',q,'split','{"Efectivo":50}'::jsonb),gen_random_uuid());

 r:=caja_operar(c,'cerrar',sid,152,'',gen_random_uuid());
 assert (r->>'diferencia')::numeric=0 and (r->>'digital')::numeric=25 and (r->>'efectivo')::numeric=40,r::text;
 assert jsonb_array_length(caja_operar(c,'historial'))=1;
end $$;
do $$
declare a text; denied boolean;
begin
 foreach a in array array['voucher','open','flow','close','goal','report','batch','account','settle','adjustment','resolved','customer'] loop
 denied:=false;
 begin perform vf_ops(auth.uid(),a,'{}',gen_random_uuid()); exception when others then denied:=sqlerrm='Operación no disponible'; end;
 assert denied,a;
 end loop;
 raise notice 'OK bloqueo sin turno, arqueo mixto, reserva, reembolso en efectivo y módulos retirados';
end $$;
reset role;

set role authenticated;
set request.jwt.claim.sub='eeeeeeee-0000-0000-0000-000000000002';
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001'; denied boolean:=false;
begin
 perform caja_operar(c,'abrir',null,30,'',gen_random_uuid());
 begin perform caja_operar(c,'historial'); exception when others then denied:=true; end;
 assert denied;
end $$;
set request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); s uuid;
begin
 s:=(caja_operar(c,'abiertos')->0->>'id')::uuid;
 assert s is not null;
 assert (caja_operar(c,'cerrar',s,28,'',gen_random_uuid())->>'diferencia')::numeric=-2;
 assert jsonb_array_length(caja_operar(c,'abiertos'))=0;
 raise notice 'OK permisos y cierre de empleado';
end $$;
reset role;
