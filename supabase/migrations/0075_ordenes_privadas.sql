-- Las órdenes se conservan en PostgreSQL. La notificación HTTP es constante.
do $$ begin
 if exists(select from vf_trial_admin.orders where expires>clock_timestamp()) then
  raise exception 'Hay órdenes vigentes. Espera su cierre o vencimiento.';
 end if;
end $$;
create or replace function vf_trial_admin.wake_worker() returns void
language plpgsql security invoker set search_path='' as $$
begin
 perform net.http_post(url:='https://ovotyjuhvwvfmbifzvtn.supabase.co/functions/v1/vf-close-trial',
   headers:='{"Content-Type":"application/json"}'::jsonb,body:='{}'::jsonb,timeout_milliseconds:=45000);
end $$;

create or replace function vf_trial_admin.close_trial(c uuid,mail text,confirmation text default '')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare files text[]; j uuid:=gen_random_uuid(); stats jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||c::text,0));
 if not exists(select 1 from auth.users where id=c and lower(email)=lower(trim(mail)))
 then raise exception 'Verifica el UUID y el correo.';end if;
 files:=vf_trial_admin.validate_target(c);
 stats:=jsonb_build_object('fotos',cardinality(files),'productos',(select count(*) from public.products where company_id=c),
   'movimientos',(select count(*) from public.transactions where company_id=c));
 select stats||coalesce((select jsonb_build_object('orden',o.job,'estado',case
 when o.expires<=clock_timestamp() and p.stage not in ('fallida','revisar') then 'requiere_confirmacion' else p.stage end,'vence',o.expires)
 from vf_trial_admin.orders o join vf_trial_admin.progress p using(job) where o.account=c),'{}'::jsonb) into stats;
 if confirmation is distinct from 'ELIMINAR '||c::text then return stats;end if;
 if exists(select from vf_trial_admin.orders where account=c and expires>clock_timestamp()) then
  raise exception 'Ya hay una orden vigente.';
 end if;
 update vf_trial_admin.progress set stage=case when stage in ('fallida','revisar') then stage else 'sustituida' end,updated_at=clock_timestamp()
 where job in (select job from vf_trial_admin.orders where account=c);
 delete from vf_trial_admin.orders where account=c;
 insert into vf_trial_admin.progress(job,stage,remaining) values(j,'pendiente',cardinality(files));
 insert into vf_trial_admin.orders(job,digest,account,expires,manifest)
 values(j,sha256(convert_to(gen_random_uuid()::text,'UTF8')),c,clock_timestamp()+interval '5 minutes',sha256(convert_to(to_jsonb(files)::text,'UTF8')));

 perform vf_trial_admin.wake_worker();
 return stats||jsonb_build_object('orden',j,'estado','pendiente','vence',(select expires from vf_trial_admin.orders where job=j));
end $$;

-- Solo el administrador puede cancelar una orden aún no reclamada.
create or replace function vf_trial_admin.cancel_pending(p_job uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 delete from vf_trial_admin.orders where job=p_job and not claimed and expires>clock_timestamp();
 if not found then return false; end if;
 update vf_trial_admin.progress set stage='cancelada',updated_at=clock_timestamp() where job=p_job;
 return true;
end $$;

create or replace view vf_trial_admin.status as
 select p.job,case when o.expires<=clock_timestamp() and p.stage in ('pendiente','archivos','verificando')
 then 'requiere_confirmacion' else p.stage end as stage,p.remaining,p.updated_at,o.expires
 from vf_trial_admin.progress p left join vf_trial_admin.orders o using(job);
revoke all on vf_trial_admin.status from public,anon,authenticated,service_role;

drop function if exists public.vf_take_trial_job(uuid);
create or replace function vf_trial_admin.take_job(p_job uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c uuid; files text[]; secret text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
begin
 select account into c from vf_trial_admin.orders where job=p_job and not claimed and expires>clock_timestamp();
 if not found then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended('billing:'||c::text,0));
 update vf_trial_admin.orders set claimed=true,digest=sha256(convert_to(secret,'UTF8'))
 where job=p_job and account=c and not claimed and expires>clock_timestamp();
 if not found then return null;end if;
 files:=vf_trial_admin.validate_target(c);
 if not exists(select from vf_trial_admin.orders where job=p_job and manifest=sha256(convert_to(to_jsonb(files)::text,'UTF8'))) then
  raise exception 'Las fotos cambiaron. Revisa la vista previa y vuelve a confirmar.';
 end if;
 update public.users set active=false where id=c and company_id=c;
 update vf_trial_admin.progress set stage='archivos',remaining=cardinality(files),updated_at=clock_timestamp() where job=p_job;
 return jsonb_build_object('uid',c,'token',secret,'paths',files);
end $$;


-- Un aviso no puede elegir empresa, cuenta ni orden. Solo se consume una aprobación vigente.
create or replace function public.vf_next_trial_job() returns jsonb
language plpgsql security definer set search_path='' as $$
declare item record; result jsonb;
begin
 for item in select o.job,o.account from vf_trial_admin.orders o
  join vf_trial_admin.progress p using(job)
  where not o.claimed and o.expires>clock_timestamp() and p.stage='pendiente'
  order by o.expires,o.job
 loop
  begin
   result:=vf_trial_admin.take_job(item.job);
   if result is not null then return result;end if;
  exception when raise_exception then
   update vf_trial_admin.orders set expires=clock_timestamp() where job=item.job;
   update vf_trial_admin.progress set stage='revisar',updated_at=clock_timestamp() where job=item.job;
   return null;
  end;
 end loop;
 return null;
end $$;

-- Invalidar la sesión al fallar. Reanudar requiere confirmación administrativa nueva.
create or replace function public.vf_fail_trial_job(p_uid uuid,p_token text) returns boolean
language plpgsql security definer set search_path='' as $$
declare j uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||p_uid::text,0));
 update vf_trial_admin.orders set expires=clock_timestamp()
 where account=p_uid and claimed and expires>clock_timestamp()
 and digest=sha256(convert_to(p_token,'UTF8')) returning job into j;
 if not found then return false;end if;
 update vf_trial_admin.progress set stage='fallida',updated_at=clock_timestamp(),
 remaining=(select count(*) from storage.objects where bucket_id='product-photos'
 and owner_id=p_uid::text and split_part(name,'/',1)=p_uid::text)
 where job=j;
 return true;
end $$;
revoke all on all functions in schema vf_trial_admin from public,anon,authenticated,service_role;
revoke all on function public.vf_next_trial_job(),public.vf_fail_trial_job(uuid,text) from public,anon,authenticated;
grant execute on function public.vf_next_trial_job(),public.vf_fail_trial_job(uuid,text) to service_role;
do $$
declare r text; f text;
begin
 foreach r in array array['anon','authenticated'] loop
  if has_schema_privilege(r,'vf_trial_admin','usage') or has_table_privilege(r,'vf_trial_admin.status','select')
    or has_table_privilege(r,'vf_trial_admin.orders','select') then raise exception 'Acceso administrativo no válido';end if;
  foreach f in array array['public.vf_next_trial_job()','public.vf_fail_trial_job(uuid,text)','public.vf_trial_checkpoint(uuid,text)','public.vf_finish_trial_close(uuid,text)'] loop
   if has_function_privilege(r,f,'execute') or not has_function_privilege('service_role',f,'execute') then
    raise exception 'Permiso de procesamiento no válido';end if;
  end loop;
 end loop;
end $$;
notify pgrst,'reload schema';
