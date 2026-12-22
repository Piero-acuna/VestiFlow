begin;
reset role;
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001'; employee uuid:='eeeeeeee-0000-0000-0000-000000000002'; r jsonb;
begin
 assert not has_function_privilege('anon','public.vf_billing_read(uuid,text,text,text)','execute');
 r:=t_val(c,format('select public.vf_billing_read(%L,''settings'')::text',c))::jsonb;
 assert r#>>'{settings,exists}'='false' and r#>>'{settings,provider}'='sunat';
 assert t_try(employee,format('select public.vf_billing_read(%L,''settings'')',c)) like 'RECHAZADO%';
 assert t_try('bbbbbbbb-0000-0000-0000-000000000003',format('select public.vf_billing_read(%L,''settings'')',c)) like 'RECHAZADO%';
 insert into public.vf_einvoice_settings(company_id,provider,environment,api_token,enabled) values(c,'apisperu','beta','private_test_token',true);
 r:=t_val(c,format('select public.vf_billing_read(%L,''settings'')::text',c))::jsonb;
 assert r#>>'{settings,hasToken}'='true' and r::text not like '%private_test_token%';
 assert t_val(employee,format('select public.vf_billing_read(%L,''status'')::text',c))::jsonb='{"enabled":true}'::jsonb;
 update subscriptions set periods='[{"tier":"start","at":"2020-01-01","addon":false}]' where company_id=c;
 assert t_try(c,format('select public.vf_billing_read(%L,''settings'')',c)) like 'RECHAZADO%';
 raise notice 'OK lectura de perfiles, aislamiento, permisos, secreto y plan';
end $$;
rollback;
