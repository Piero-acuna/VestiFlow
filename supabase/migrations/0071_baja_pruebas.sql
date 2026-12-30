-- Solo Supabase. La orden se genera desde SQL Editor como postgres.
create extension if not exists pg_net with schema extensions;
create schema if not exists vf_trial_admin;
revoke all on schema vf_trial_admin from public, anon, authenticated,service_role;
create table if not exists vf_trial_admin.orders(
 digest bytea primary key, account uuid unique not null references auth.users(id) on delete cascade,
 expires timestamptz not null, claimed boolean not null default false
);
revoke all on vf_trial_admin.orders from public,anon,authenticated,service_role;

create or replace function vf_trial_admin.validate_target(c uuid)
returns text[] language plpgsql set search_path='' as $$
declare files text[];
begin
 if not exists(select 1 from public.companies co join public.users u on u.id=co.owner_id
   join public.subscriptions s on s.company_id=co.id
   where co.id=c and co.owner_id=c and u.company_id=c and u.role='owner'
     and s.status='trial' and s.trial_ends_at<now() and s.paid_until is null and s.periods='[]'::jsonb)
   or exists(select 1 from public.users where company_id=c and id<>c)
   or exists(select 1 from public.platform_admins where user_id=c)
   or exists(select 1 from public.subscription_payments where company_id=c)
   or exists(select 1 from public.vf_electronic_documents where company_id=c)
   or exists(select 1 from public.vf_einvoice_settings where company_id=c)
   then raise exception 'Solo se permite una prueba vencida sin equipo, pagos ni facturación.';end if;
 if exists(select 1 from storage.objects where (owner_id=c::text or split_part(name,'/',1)=c::text)
    and (bucket_id<>'product-photos' or split_part(name,'/',1)<>c::text or owner_id is distinct from c::text
    or name !~ '^[a-zA-Z0-9_./-]+$' or strpos(name,'..')>0)) then raise exception 'Revisar archivos fuera de alcance.';end if;
 select coalesce(array_agg(name order by name),array[]::text[]) into files from storage.objects
   where bucket_id='product-photos' and owner_id=c::text and split_part(name,'/',1)=c::text;
 return files;
end $$;

create or replace function vf_trial_admin.close_trial(c uuid,mail text,confirmation text default '')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare files text[]; token text; rid bigint; stats jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||c::text,0));
 if not exists(select 1 from auth.users where id=c and lower(email)=lower(trim(mail)))
 then raise exception 'Verifica el UUID y el correo.';end if;
 files:=vf_trial_admin.validate_target(c);
 stats:=jsonb_build_object('fotos',cardinality(files),'productos',(select count(*) from public.products where company_id=c),
   'movimientos',(select count(*) from public.transactions where company_id=c));
 if confirmation is distinct from 'ELIMINAR '||c::text then return stats;end if;
 delete from vf_trial_admin.orders where account=c and expires<now();
 token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 insert into vf_trial_admin.orders(digest,account,expires)
   values(sha256(convert_to(token,'UTF8')),c,now()+interval '5 minutes');
 select net.http_post(url:='https://ovotyjuhvwvfmbifzvtn.supabase.co/functions/v1/vf-close-trial',
   headers:=jsonb_build_object('Content-Type','application/json','x-vf-order',token),
   body:='{}'::jsonb,timeout_milliseconds:=45000) into rid;
 return stats||jsonb_build_object('request',rid);
end $$;

create or replace function public.vf_claim_trial_close(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; files text[];
begin
 update vf_trial_admin.orders set claimed=true where not claimed and expires>now()
   and digest=sha256(convert_to(p_token,'UTF8')) returning account into c;
 if not found then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended('billing:'||c::text,0));
 files:=vf_trial_admin.validate_target(c);
 update public.users set active=false where id=c and company_id=c;
 return jsonb_build_object('uid',c,'paths',files);
end $$;

create or replace function public.vf_finish_trial_close(p_uid uuid,p_token text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||p_uid::text,0));
 if not exists(select 1 from vf_trial_admin.orders where claimed and expires>now() and account=p_uid
   and digest=sha256(convert_to(p_token,'UTF8')) for update) then return false; end if;
 if cardinality(vf_trial_admin.validate_target(p_uid))<>0 then return false;end if;
 delete from auth.users where id=p_uid;
 if not found or exists(select 1 from public.companies where id=p_uid) then raise exception 'Baja incompleta';end if;
 return true;
end $$;
revoke all on all functions in schema vf_trial_admin from public,anon,authenticated,service_role;
revoke all on function public.vf_claim_trial_close(text),public.vf_finish_trial_close(uuid,text) from public,anon,authenticated;
grant execute on function public.vf_claim_trial_close(text),public.vf_finish_trial_close(uuid,text) to service_role;
notify pgrst,'reload schema';
