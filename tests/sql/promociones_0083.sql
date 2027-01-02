begin;
reset role;
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001';p uuid:='a1000000-0000-0000-0000-000000000001';p2 uuid; rule jsonb; b jsonb; q jsonb; k uuid; m text; item jsonb; otheritem jsonb; sid uuid; r jsonb; req uuid:=gen_random_uuid();
begin
perform set_config('request.jwt.claim.sub',c::text,true);
insert into products(company_id,name,sku,price,cost,stock,min_stock) values(c,'Blusa','BLUSA-TEST',10,3,50,1) returning id into p2;
rule:='{"name":"Prueba","mode":"percent","qty":1,"value":20,"minimum":0,"start":"2020-01-01","end":"2099-12-31"}';
item:=jsonb_build_object('id',p,'qty',1);
otheritem:=jsonb_build_object('id',p2,'qty',1);
update vf_records set state='paused' where tenant=c and kind='promo';

foreach m in array array['2x1','3x2','second','combo'] loop
 b:=rule||jsonb_build_object('mode',m,'qty',case when m='3x2' then 3 else 2 end);
 if m='combo' then b:=b||jsonb_build_object('product',p,'second',p2);end if;
 perform vf_ops(c,'promo',b,gen_random_uuid());
 b:=jsonb_build_object('cart',jsonb_build_array(otheritem,item||jsonb_build_object('qty',case when m='3x2' then 5 else 3 end)));
 q:=vf_ops(c,'quote',b);
 raise notice '% mixed gross % discount % total %',m,q->>'gross',q->>'discount',q->>'total';
 assert (q->>'total')::numeric= (case m when '2x1' then 100 when '3x2' then 200 when 'second' then 148 else 120 end);
 if m='combo' then
   q:=vf_ops(c,'quote',jsonb_build_object('cart',jsonb_build_array(item||'{"qty":2}',otheritem||'{"qty":2}')));
   assert (q->>'total')::numeric=40;
 end if;
 update vf_records set state='paused' where tenant=c and kind='promo';
end loop;

begin
 perform vf_ops(c,'promo',rule||'{"value":100}',gen_random_uuid());assert false;
exception when raise_exception then assert sqlerrm like '%menor%';end;
begin
 perform vf_ops(c,'promo',rule||jsonb_build_object('mode','combo','product',p,'second',gen_random_uuid()),gen_random_uuid());assert false;
exception when raise_exception then assert sqlerrm like '%variantes%';end;
perform vf_ops(c,'promo',rule||'{"mode":"fixed","value":50}',gen_random_uuid());
b:=jsonb_build_object('cart',jsonb_build_array(item),'explain',true);
assert (vf_ops(c,'quote',b)->>'hint') like '%subtotal%';
update vf_records set state='paused' where tenant=c and kind='promo';
perform vf_ops(c,'promo',rule||'{"start":"2010-01-01","end":"2010-01-02"}',gen_random_uuid());
assert not exists(select from jsonb_array_elements(vf_ops(c,'read')->'records') x where x->'data'->>'end'='2010-01-02');
assert exists(select from jsonb_array_elements(vf_ops(c,'read','{"scope":"past_promos"}')->'records') x where x->'data'->>'end'='2010-01-02' and x->>'state'='expired');
perform vf_ops(c,'promo',rule||'{"limit":1}',gen_random_uuid());
sid:=(caja_operar(c,'abrir',null,100,'',gen_random_uuid())->>'id')::uuid;
b:=jsonb_build_object('turno',sid,'cart',jsonb_build_array(item));
q:=vf_ops(c,'quote',b);
assert (q->>'total')::numeric=40;
r:=vf_ops(c,'sale',b||jsonb_build_object('quote',q,'split','{"Efectivo":40}'::jsonb),req);
assert exists(select 1 from jsonb_array_elements(vf_ops(c,'read')->'records') x where x->>'id'=q->>'campaign' and x->>'used'='1');
assert (vf_ops(c,'quote',b||'{"simulate":true}')->>'total')::numeric=50;
assert exists(select from vf_read_transactions where ticket_id=req and total=40 and promotion_name='Prueba' and has_promotion);
end $$;rollback;
