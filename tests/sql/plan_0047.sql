-- Solo en base desechable tras tests/sql/vf.sql
begin;
do $$
declare
 c uuid:='aaaaaaaa-0000-0000-0000-000000000001';
 r jsonb; k text:=gen_random_uuid()::text;
begin
 update subscriptions set status='trial',trial_ends_at=now()+interval '6 days' where company_id=c;
 r:=apply_subscription_payment(c,'culqi',k,8000,'PEN',30);
 assert (r->>'paid_until')::timestamptz=now()+interval '36 days',r::text;
 r:=apply_subscription_payment(c,'culqi',k,8000,'PEN',30);
 assert (r->>'already_applied')::boolean and (r->>'paid_until')::timestamptz=now()+interval '36 days';
 begin
   perform apply_subscription_payment(c,'retirada',gen_random_uuid()::text,8000,'PEN',30);
   assert false;
 exception when invalid_parameter_value then null; end;
 r:=apply_subscription_payment(c,'culqi',gen_random_uuid()::text,8000,'PEN',30);
 assert (r->>'paid_until')::timestamptz=now()+interval '66 days';
 update subscriptions set status='trial',trial_ends_at=now()-interval '1 day',paid_until=null where company_id=c;
 r:=apply_subscription_payment(c,'culqi',gen_random_uuid()::text,8000,'PEN',30);
 assert (r->>'paid_until')::timestamptz=now()+interval '30 days';
 raise notice 'OK prueba vigente, cobro duplicado, renovación y vencimiento';
end $$;
rollback;
