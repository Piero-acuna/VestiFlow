begin;
reset role;
alter table storage.objects add column owner_id text;
create schema net;
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
returns bigint language plpgsql as $$
begin perform set_config('test.order',headers->>'x-vf-order',true); return 42;end $$;
\i /scratch/close.sql
\i supabase/migrations/0073_baja_reservas.sql
do $$
declare c uuid:=gen_random_uuid(); tok text; m text:='prueba-cierre@example.org'; result jsonb;
begin
 assert not has_function_privilege('authenticated','public.vf_claim_trial_close(text)','execute');
 assert not has_function_privilege('anon','public.vf_finish_trial_close(uuid,text)','execute');
 assert public.vf_claim_trial_close('error') is null;
 insert into auth.users(id,email) values(c,m);
 perform t_val(c,format('select public.create_company(%L,%L,%L,%L)::text','Prueba','PE','Prueba',m));
 assert exists(select from public.subscriptions where company_id=c and trial_ends_at=now()+interval '7 days');
 begin
 perform vf_trial_admin.close_trial(c,m,'ELIMINAR '||c);
 assert false;
 exception when raise_exception then assert sqlerrm like '%vencida%';end;
 perform set_config('request.jwt.claim.sub','',true);
 update public.subscriptions set trial_ends_at=now()-interval '1 hour' where company_id=c;
 insert into public.products(company_id,name,sku,price,cost,stock,min_stock) values(c,'Producto','PRUEBA-1',2,1,2,0);
 insert into public.vf_records(tenant,kind,actor,data) select c,'hold',c,jsonb_build_object('qty',1,'product',id::text) from public.products where company_id=c;
 assert not (vf_trial_admin.close_trial(c,m) ? 'request');
 result:=vf_trial_admin.close_trial(c,m,'ELIMINAR '||c);
 assert result->>'request'='42';
 tok:=current_setting('test.order');
 assert not public.vf_finish_trial_close(c,tok);
 assert public.vf_claim_trial_close(tok)->>'uid'=c::text;
 assert public.vf_claim_trial_close(tok) is null;
 assert not public.vf_finish_trial_close(c,'error');
 assert public.vf_finish_trial_close(c,tok);
 assert not exists(select from public.companies where id=c);
 assert not exists(select from auth.users where id=c);
 assert exists(select from public.companies where id='aaaaaaaa-0000-0000-0000-000000000001');
 raise notice 'Baja de prueba verificada';
end $$;
rollback;
