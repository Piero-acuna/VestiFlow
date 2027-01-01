-- Sólo en el clúster desechable tras vf.sql. Simula el paso del tiempo.
begin;
reset role;
do $$
declare
 c uuid:='aaaaaaaa-0000-0000-0000-000000000001'; p uuid:='a1000000-0000-0000-0000-000000000001';
 h uuid; k uuid; sid uuid; b jsonb; r jsonb; q jsonb; amount int; units int;
 delta interval; pay uuid;
begin
 perform set_config('request.jwt.claim.sub',c::text,true);
 sid:=(caja_operar(c,'abrir',null,0,'',gen_random_uuid())->>'id')::uuid;
 foreach amount in array array[0,9900,14900] loop
   update subscriptions set periods='[]',status='trial',paid_until=null,
      trial_ends_at=now()+case when amount=0 then interval '10 days' else interval '-1 day' end where company_id=c;
   if amount>0 then perform apply_subscription_payment(c,'culqi','before_'||amount,amount,'PEN',30); end if;
   select stock into units from products where id=p;
   b:=jsonb_build_object('product',p,'name','Prueba','phone','987654321','due',current_date+3,'qty',1,'amount',10);
   h:=(vf_ops(c,'reserve',b,gen_random_uuid())->>'id')::uuid;
   perform apply_subscription_payment(c,'culqi','after_'||amount,4900,'PEN',30);
   assert vf_tier(c)=case when amount=9900 then 'pro' else 'max' end;
   delta:=(case when amount=0 then interval '10 days' else interval '30 days' end)+interval '1 second';
   update subscriptions s set periods=(select jsonb_agg(v||jsonb_build_object('at',(v->>'at')::timestamptz-delta) order by n)
      from jsonb_array_elements(s.periods) with ordinality z(v,n)),paid_until=paid_until-delta,trial_ends_at=trial_ends_at-delta where company_id=c;
   assert vf_tier(c)='start';
   set local role authenticated;
   r:=vf_ops(c,'read');
   assert (r->>'closeOnly')::boolean and not (r->>'canReserve')::boolean;
   assert jsonb_array_length(r->'records')=1 and r->'records'->0->>'id'=h::text;
   assert (r->'held'->>p::text)::int=1;
   begin perform vf_ops(c,'reserve',b,gen_random_uuid());assert false;
   exception when raise_exception then assert sqlerrm like '%Pro o Max%'; end;
   b:=jsonb_build_object('id',h);
   begin perform vf_ops(c,'deposit',b||'{"amount":1}'::jsonb,gen_random_uuid());assert false;
   exception when raise_exception then assert sqlerrm like '%Pro o Max%'; end;
   k:=gen_random_uuid();
   if amount=9900 then
     r:=vf_ops(c,'cancel',b,k);
     assert r is not distinct from vf_ops(c,'cancel',b,k);
   else
     b:=b||jsonb_build_object('turno',sid,'checkout',true,'cart',jsonb_build_array(jsonb_build_object('id',p,'qty',1)));
     q:=vf_ops(c,'quote',b);
     b:=b||jsonb_build_object('quote',q,'split',jsonb_build_object('Efectivo',(q->>'total')::numeric-10));
     r:=vf_ops(c,'sale',b,k);
     assert r=vf_ops(c,'sale',b,k) and (r->'split'->>'Saldo aplicado')::numeric=10;
     units:=units-1;
   end if;
   assert jsonb_array_length(vf_ops(c,'read')->'records')=0;
   reset role;
   assert (select stock from products where id=p)=units;
   assert (select count(*) from vf_records where tenant=c and kind='cobro' and data->>'solicitud'=k::text)=1;
 end loop;
 insert into platform_admins(user_id) values(c) on conflict do nothing;
 insert into subscription_payments(company_id,gateway,amount_cents,currency_code,status,created_at)
 values(c,'culqi',5990,'PEN','pending',now()-interval '30 minutes') returning id into pay;
 insert into subscription_payments(company_id,gateway,amount_cents,currency_code,status,created_at)
 select c,'culqi',5990,'PEN','pending',now()-interval '1 minute' from generate_series(1,101);
 r:=vf_ops(c,'admin');
 assert (select (x->>'review')::int from jsonb_array_elements(r->'companies') x where x->>'id'=c::text)=1;
 assert r->'reviewPayments'->0->>'id'=pay::text and jsonb_array_length(r->'reviewPayments')=1;
 update subscription_payments set status='failed' where id=pay;
 assert jsonb_array_length(vf_ops(c,'admin')->'reviewPayments')=0;
 raise notice '0068 OK. Cierre en Start, reintentos, stock y pagos pendientes';
end $$;
rollback;
