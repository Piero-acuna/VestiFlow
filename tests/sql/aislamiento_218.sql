-- Solo sobre las dos empresas ficticias de vf.sql.
begin;
set local timezone='America/Lima';
set local role authenticated;
set local request.jwt.claim.sub='bbbbbbbb-0000-0000-0000-000000000003';
do $$
declare other uuid:='aaaaaaaa-0000-0000-0000-000000000001'; r jsonb;
begin
 assert public.is_owner(auth.uid());
 assert not exists(select from products where company_id=other);
 assert not exists(select from transactions where company_id=other);
 assert not exists(select from users where company_id=other);
 assert not exists(select from suppliers where company_id=other);
 r:=dashboard_transactions_summary(other);
 assert (r#>>'{salesToday,count}')::int=0 and jsonb_array_length(r->'recent')=0;
 assert vf_day_profit(other,current_date) is null;
 assert not public.has_perm(other,'registrar_ventas');
end $$;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
begin
 assert public.is_owner(auth.uid());
 assert exists(select from products where company_id=auth.uid());
 assert exists(select from transactions where company_id=auth.uid());
 assert exists(select from suppliers where company_id=auth.uid());
 assert not exists(select from users where company_id='bbbbbbbb-0000-0000-0000-000000000003');
 assert (dashboard_transactions_summary(auth.uid())#>>'{salesToday,count}')::int=2;
 raise notice 'OK aislamiento entre empresas y acceso del dueño';
end $$;
rollback;
