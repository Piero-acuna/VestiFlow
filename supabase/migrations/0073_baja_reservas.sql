create or replace function public.vf_finish_trial_close(p_uid uuid,p_token text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('billing:'||p_uid::text,0));
 if not exists(select 1 from vf_trial_admin.orders where claimed and expires>now() and account=p_uid
   and digest=sha256(convert_to(p_token,'UTF8')) for update) then return false; end if;
 if cardinality(vf_trial_admin.validate_target(p_uid))<>0 then return false;end if;
 -- Retirar primero las reservas solo en la baja confirmada de esta empresa.
 delete from public.vf_records where tenant=p_uid and kind='hold';
 delete from auth.users where id=p_uid;
 if not found or exists(select 1 from public.companies where id=p_uid) then raise exception 'Baja incompleta';end if;
 return true;
end $$;
