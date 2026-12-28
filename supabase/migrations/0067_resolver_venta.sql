begin;
-- Resolver una respuesta perdida sin cobrar de nuevo. Comparte el cerrojo y
-- el registro de idempotencia de vf_ops. Nunca elimina ni revierte una venta.
create or replace function public.vf_resolver_venta(p_company uuid,p_request uuid)
returns text language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare u uuid:=auth.uid(); prev public.vf_log%rowtype;
begin
 if u is null or p_company is null or p_request is null
    or public.is_same_company(p_company) is not true
    or public.is_subscription_active(p_company) is not true
    or public.has_perm(p_company,'registrar_ventas') is not true
 then raise exception 'Sin acceso a esta operación'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||p_company,0));
 select * into prev from public.vf_log where tenant=p_company and request=p_request;
 if found then
   if prev.actor<>u or prev.action not in ('sale','sale_closed') then
     raise exception 'Sin acceso a esta operación';
   end if;
   return case when prev.action='sale' then 'confirmed' else 'closed' end;
 end if;
 -- Si la solicitud original sigue en tránsito, impedir que llegue tarde
 -- después de que el operador haya iniciado un intento nuevo.
 insert into public.vf_log(tenant,request,actor,action,payload,result)
 values(p_company,p_request,u,'sale_closed','{}','{}');
 return 'closed';
end $$;
revoke all on function public.vf_resolver_venta(uuid,uuid) from public,anon,authenticated;
grant execute on function public.vf_resolver_venta(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
