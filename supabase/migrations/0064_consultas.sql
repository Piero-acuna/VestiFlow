-- El servidor aporta el actor autenticado. Un DNI/RUC interno no requiere SUNAT.
-- Evaluar perfil, vigencia, cupo y permisos en una misma instantánea.
create or replace function public.vf_can_lookup_document(p_company uuid, p_actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1
    from public.users u
    join auth.users a on a.id=u.id
    where u.id=p_actor and u.company_id=p_company and u.active
      and (a.raw_user_meta_data->>'must_change_password') is distinct from 'true'
      and public.is_subscription_active(p_company)
      and public.vf_has_seat(p_company,p_actor)
      and (
        u.role='owner'
        or u.permissions @> '{"registrar_ventas":true}'::jsonb
        or (public.vf_tier(p_company) in ('pro','max')
          and u.permissions @> '{"gestionar_proveedores":true}'::jsonb)
      )
  );
$$;
revoke all on function public.vf_can_lookup_document(uuid,uuid) from public,anon,authenticated;
grant execute on function public.vf_can_lookup_document(uuid,uuid) to service_role;
notify pgrst,'reload schema';
