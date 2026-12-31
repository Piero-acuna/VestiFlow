begin;
reset role;
alter table storage.objects add column owner_id text;
create schema net;
create table net.http_request_queue(id int);
create table net._http_response(id int);
grant usage on schema net to public;
grant select on net.http_request_queue to public;
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
returns bigint language plpgsql as $$
begin assert headers = '{"Content-Type":"application/json"}'::jsonb and body='{}'::jsonb;
perform set_config('test.notice','ok',true); return 42;end $$;
\i /scratch/close.sql
\i supabase/migrations/0072_cola_privada.sql
do $$ begin assert not has_table_privilege('authenticated','net.http_request_queue','select');end $$;
-- Simular permisos heredados en una cola gestionada
grant usage on schema net to public;
grant select on net.http_request_queue to public;
\i supabase/migrations/0073_baja_reservas.sql
\i supabase/migrations/0074_baja_recuperable.sql
\i supabase/migrations/0075_ordenes_privadas.sql
do $$
declare j uuid; work jsonb; other_id uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); tok text; m text:='prueba-cierre@example.org'; result jsonb;
begin
 assert to_regprocedure('public.vf_take_trial_job(uuid)') is null;
 assert not has_function_privilege('authenticated','public.vf_next_trial_job()','execute');
 assert not has_function_privilege('anon','public.vf_fail_trial_job(uuid,text)','execute');
 assert not has_table_privilege('authenticated','vf_trial_admin.status','select');
 assert not has_function_privilege('anon','public.vf_finish_trial_close(uuid,text)','execute');
 assert public.vf_next_trial_job() is null;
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
 assert current_setting('test.notice')='ok' and not result ? 'request';
 j:=(result->>'orden')::uuid;
 assert vf_trial_admin.cancel_pending(j);
 assert not vf_trial_admin.cancel_pending(j);
 assert public.vf_next_trial_job() is null;
 assert exists(select from vf_trial_admin.status where job=j and stage='cancelada');
 result:=vf_trial_admin.close_trial(c,m,'ELIMINAR '||c);
 j:=(result->>'orden')::uuid;
 begin
  perform vf_trial_admin.close_trial(c,m,'ELIMINAR '||c);
  assert false;
 exception when raise_exception then assert sqlerrm like 'Ya hay%'; end;
 insert into storage.objects(bucket_id,owner_id,name)
 select 'product-photos',c::text,c::text||'/'||i||'.jpg' from generate_series(1,101) i;
 insert into storage.objects(id,bucket_id,owner_id,name) values(other_id,'product-photos','aaaaaaaa-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001/test.jpg');
 assert public.vf_next_trial_job() is null;
 assert vf_trial_admin.close_trial(c,m)->>'estado'='revisar';
 result:=vf_trial_admin.close_trial(c,m,'ELIMINAR '||c);
 j:=(result->>'orden')::uuid;
 assert not public.vf_finish_trial_close(c,j::text);
 work:=public.vf_next_trial_job();
 tok:=work->>'token';
 assert work->>'uid'=c::text and jsonb_array_length(work->'paths')=101;
 assert public.vf_next_trial_job() is null;
 assert not public.vf_finish_trial_close(c,tok);
 assert not vf_trial_admin.cancel_pending(j);
 assert not public.vf_fail_trial_job(c,'incorrecto');
 assert public.vf_trial_checkpoint(c,tok)=101;
 delete from storage.objects where owner_id=c::text and name<>c::text||'/101.jpg';
 assert public.vf_trial_checkpoint(c,tok)=1;
 assert not public.vf_finish_trial_close(c,tok);
 for i in 1..2 loop
   if i=1 then
    assert public.vf_fail_trial_job(c,tok);
    assert exists(select from vf_trial_admin.status where job=j and remaining=1 and stage='fallida');
   else
    update vf_trial_admin.orders set expires=now()-interval '1 second' where account=c;
   end if;
   assert public.vf_trial_checkpoint(c,tok)=-1;
   assert not public.vf_finish_trial_close(c,tok);
   assert vf_trial_admin.close_trial(c,m)->>'estado'=(case when i=1 then 'fallida' else 'requiere_confirmacion' end);
   result:=vf_trial_admin.close_trial(c,m,'ELIMINAR '||c);
   assert (result->>'orden')::uuid<>j;
   assert vf_trial_admin.take_job(j) is null;
   j:=(result->>'orden')::uuid;
   work:=public.vf_next_trial_job();
   assert jsonb_array_length(work->'paths')=2-i;
   assert not public.vf_finish_trial_close(c,tok);
   tok:=work->>'token';
   delete from storage.objects where owner_id=c::text;
 end loop;
 assert not public.vf_finish_trial_close(c,'error');
 assert public.vf_finish_trial_close(c,tok);
 assert exists(select from vf_trial_admin.progress where job=j and stage='completada' and remaining=0);
 assert exists(select from storage.objects where id=other_id);
 assert not public.vf_finish_trial_close(c,tok);
 assert not exists(select from public.companies where id=c);
 assert not exists(select from auth.users where id=c);
 assert exists(select from public.companies where id='aaaaaaaa-0000-0000-0000-000000000001');
 raise notice 'Baja de prueba verificada';
end $$;
-- Conservar únicamente en el clúster desechable de test-recovery.
\if :{?vf_recovery_fixture}
do $$
declare j uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
begin
 insert into auth.users(id,email) values(c,'expired-fixture@example.invalid');
 insert into vf_trial_admin.progress(job,stage,remaining) values(j,'pendiente',0);
 insert into vf_trial_admin.orders(job,digest,account,expires) values(j,sha256(convert_to('fixture','UTF8')),c,now()-interval '1 hour');
end $$;
commit;
\else
rollback;
\endif
