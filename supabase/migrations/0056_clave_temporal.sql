-- 0056. Conservar la obligación de cambio mientras siga la contraseña temporal.
begin;
create or replace function public.vf_password_guard()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.raw_user_meta_data := jsonb_set(coalesce(new.raw_user_meta_data,'{}'::jsonb),
    '{must_change_password}',to_jsonb(new.encrypted_password is not distinct from old.encrypted_password
      or nullif(new.encrypted_password,'') is null),true);
  return new;
end;
$$;
revoke all on function public.vf_password_guard() from public, anon, authenticated;
drop trigger if exists vf_password_guard on auth.users;
create trigger vf_password_guard before update of raw_user_meta_data,encrypted_password on auth.users
for each row when (old.raw_user_meta_data->>'must_change_password'='true')
execute function public.vf_password_guard();

create or replace function public.is_active()
returns boolean language sql security definer stable set search_path = '' as $$
  select exists(select from public.users u join auth.users a on a.id=u.id
    where u.id=auth.uid() and u.active and (a.raw_user_meta_data->>'must_change_password') is distinct from 'true');
$$;
revoke all on function public.is_active() from public, anon;
grant execute on function public.is_active() to authenticated;
notify pgrst,'reload schema';
commit;
