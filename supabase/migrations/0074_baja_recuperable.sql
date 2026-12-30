-- El transporte solo anuncia una referencia. El permiso nace en el servidor.
do $$ begin
 if exists(select from vf_trial_admin.orders where expires>clock_timestamp()) then
  raise exception 'Espere al vencimiento de las órdenes anteriores.';
 end if;
end $$;
alter table vf_trial_admin.orders add column if not exists job uuid not null default gen_random_uuid() unique;
alter table vf_trial_admin.orders add column if not exists manifest bytea;
create table if not exists vf_trial_admin.progress(
 job uuid primary key, stage text not null, remaining int not null,
 updated_at timestamptz not null default clock_timestamp()
);
revoke all on vf_trial_admin.progress from public,anon,authenticated,service_role;
drop function if exists public.vf_claim_trial_close(text);
create or replace function vf_trial_admin.close_trial(c uuid,mail text,confirmation text default '')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare files text[]; j uuid:=gen_random_uuid(); rid bigint; stats jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||c::text,0));
 if not exists(select 1 from auth.users where id=c and lower(email)=lower(trim(mail)))
 then raise exception 'Verifica el UUID y el correo.';end if;
 files:=vf_trial_admin.validate_target(c);
 stats:=jsonb_build_object('fotos',cardinality(files),'productos',(select count(*) from public.products where company_id=c),
   'movimientos',(select count(*) from public.transactions where company_id=c));
 select stats||coalesce((select jsonb_build_object('orden',o.job,'estado',case
 when o.expires<=clock_timestamp() then 'requiere_confirmacion' else p.stage end,'vence',o.expires)
 from vf_trial_admin.orders o join vf_trial_admin.progress p using(job) where o.account=c),'{}'::jsonb) into stats;
 if confirmation is distinct from 'ELIMINAR '||c::text then return stats;end if;
 if exists(select from vf_trial_admin.orders where account=c and expires>clock_timestamp()) then
  raise exception 'Ya hay una orden vigente.';
 end if;
 update vf_trial_admin.progress set stage='sustituida',updated_at=clock_timestamp()
 where job in (select job from vf_trial_admin.orders where account=c);
 delete from vf_trial_admin.orders where account=c;
 insert into vf_trial_admin.progress(job,stage,remaining) values(j,'pendiente',cardinality(files));
 insert into vf_trial_admin.orders(job,digest,account,expires,manifest)
 values(j,sha256(convert_to(gen_random_uuid()::text,'UTF8')),c,clock_timestamp()+interval '5 minutes',sha256(convert_to(to_jsonb(files)::text,'UTF8')));
 select net.http_post(url:='https://ovotyjuhvwvfmbifzvtn.supabase.co/functions/v1/vf-close-trial',
   headers:=jsonb_build_object('Content-Type','application/json','x-vf-job',j),
   body:='{}'::jsonb,timeout_milliseconds:=45000) into rid;
 return (stats-'vence')||jsonb_build_object('request',rid,'orden',j,'estado','pendiente');
end $$;


create or replace function public.vf_take_trial_job(p_job uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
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

create or replace function public.vf_trial_checkpoint(p_uid uuid,p_token text) returns int
language plpgsql security definer set search_path='' as $$
declare j uuid; n int;
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||p_uid::text,0));
 select job into j from vf_trial_admin.orders where account=p_uid and claimed and expires>clock_timestamp()
 and digest=sha256(convert_to(p_token,'UTF8')) for update;
 if not found then return -1; end if;
 n:=cardinality(vf_trial_admin.validate_target(p_uid));
 update vf_trial_admin.progress set remaining=n,stage=case when n=0 then 'verificando' else 'archivos' end,
 updated_at=clock_timestamp() where job=j;
 return n;
end $$;
create or replace function public.vf_finish_trial_close(p_uid uuid,p_token text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||p_uid::text,0));
 if not exists(select 1 from vf_trial_admin.orders where claimed and expires>clock_timestamp() and account=p_uid
   and digest=sha256(convert_to(p_token,'UTF8')) for update) then return false; end if;
 if cardinality(vf_trial_admin.validate_target(p_uid))<>0 then return false;end if;
 -- Retirar primero las reservas solo en la baja confirmada de esta empresa.
 delete from public.vf_records where tenant=p_uid and kind='hold';
 update vf_trial_admin.progress set stage='completada',remaining=0,updated_at=clock_timestamp()
 where job=(select job from vf_trial_admin.orders where account=p_uid);
 delete from auth.users where id=p_uid;
 if not found or exists(select 1 from public.companies where id=p_uid) then raise exception 'Baja incompleta';end if;
 return true;
end $$;

revoke all on all functions in schema vf_trial_admin from public,anon,authenticated,service_role;
revoke all on function public.vf_take_trial_job(uuid), public.vf_trial_checkpoint(uuid,text),
 public.vf_finish_trial_close(uuid,text) from public,anon,authenticated;
grant execute on function public.vf_take_trial_job(uuid), public.vf_trial_checkpoint(uuid,text),
 public.vf_finish_trial_close(uuid,text) to service_role;
do $$
declare r text; f text;
begin
 foreach r in array array['anon','authenticated'] loop
  if has_schema_privilege(r,'vf_trial_admin','usage') or has_table_privilege(r,'vf_trial_admin.orders','select')
    or has_table_privilege(r,'vf_trial_admin.progress','select') then raise exception 'Permisos administrativos inválidos'; end if;
  foreach f in array array['public.vf_take_trial_job(uuid)','public.vf_trial_checkpoint(uuid,text)','public.vf_finish_trial_close(uuid,text)'] loop
   if has_function_privilege(r,f,'execute') then raise exception 'Función administrativa expuesta';end if;
  end loop;
 end loop;
end $$;
notify pgrst,'reload schema';
