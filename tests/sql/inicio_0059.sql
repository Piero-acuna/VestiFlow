begin;
set local timezone = 'America/Lima';
set local role authenticated;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); r jsonb;
begin
 r:=dashboard_transactions_summary(c,current_date);
 assert (r->>'profit')::numeric=35,r::text;
 assert (r#>>'{salesToday,count}')::int=2;
 assert (r#>>'{salesToday,total}')::numeric=75;
 assert vf_day_profit('bbbbbbbb-0000-0000-0000-000000000003',current_date) is null;
end $$;
set local request.jwt.claim.sub='eeeeeeee-0000-0000-0000-000000000002';
do $$ begin
 assert vf_day_profit('aaaaaaaa-0000-0000-0000-000000000001',current_date) is null;
end $$;
rollback;

begin;
set local timezone = 'America/Lima';
update vf_records set state='paused' where kind='promo';
insert into products(id,company_id,name,sku,price,cost,stock,min_stock)
 values ('a1000000-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','Blusa','P02',30,10,4,1);
set local role authenticated;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); sid uuid; b jsonb; r jsonb; q jsonb;
begin
 sid:=(caja_operar(c,'abrir',null,20,'',gen_random_uuid())->>'id')::uuid;
 b:=jsonb_build_object('turno',sid,'cart','[{"id":"a1000000-0000-0000-0000-000000000001","qty":1},{"id":"a1000000-0000-0000-0000-000000000002","qty":1}]'::jsonb);
 q:=vf_ops(c,'quote',b);
 r:=vf_ops(c,'sale',b||jsonb_build_object('quote',q,'split','{"Yape":30,"Plin":50}'::jsonb),gen_random_uuid());
 r:=dashboard_transactions_summary(c);
 assert (r#>>'{salesToday,count}')::int=3,r::text;
 assert (r->>'profit')::numeric=85,r::text;
 r:=caja_operar(c,'cerrar',sid,20,'',gen_random_uuid());
 assert (r->>'yape')::numeric=30 and (r->>'plin')::numeric=50 and (r->>'diferencia')::numeric=0;
end $$;
reset role;
update products set cost=99;
do $$ begin assert vf_day_profit(auth.uid(),current_date)=85;end $$;
delete from vf_costs;
set local role authenticated;
do $$ begin assert vf_day_profit(auth.uid(),current_date) is null;end $$;
rollback;
