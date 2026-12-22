-- Solo lectura. El navegador nunca recibe tokens, claves ni certificados.
create function public.vf_billing_read(p_company uuid,p_mode text,p_provider text default null,p_environment text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.vf_einvoice_settings;
begin
 if public.is_same_company(p_company) is not true then
  raise exception 'Empresa no disponible' using errcode='42501';
 end if;
 if p_mode='status' then
  if not (public.has_perm(p_company,'registrar_ventas') or public.has_perm(p_company,'gestionar_proveedores')) then
   raise exception 'Sin permiso de venta' using errcode='42501';
  end if;
  return jsonb_build_object('enabled',public.vf_has_sunat(p_company) and exists(
   select from public.vf_einvoice_settings where company_id=p_company and enabled));
 end if;
 if p_mode is distinct from 'settings' or public.is_owner(p_company) is not true or public.vf_has_sunat(p_company) is not true then
  raise exception 'Sin acceso a facturación' using errcode='42501';
 end if;
 if (p_provider is null)<>(p_environment is null) or p_provider not in ('sunat','apisperu','facturalibre')
  or p_environment not in ('beta','produccion') or (p_provider='facturalibre' and p_environment<>'produccion') then
  raise exception 'Perfil inválido' using errcode='22023';
 end if;
 select * into s from public.vf_einvoice_settings where company_id=p_company
 and (p_provider is null or (provider=p_provider and environment=p_environment))
 order by enabled desc,updated_at desc,provider,environment limit 1;
 return jsonb_build_object('companyId',p_company,'actorId',auth.uid(),'settings',jsonb_build_object(
   'exists',s.company_id is not null,'enabled',coalesce(s.enabled,false),
   'provider',coalesce(s.provider,p_provider,'sunat'),'environment',coalesce(s.environment,p_environment,'beta'),
   'solUser',coalesce(s.sol_user,''),'hasSolPassword',nullif(s.sol_pass_enc,'') is not null,
   'hasCertificate',nullif(s.cert_pfx_enc,'') is not null,'certSubject',coalesce(s.cert_subject,''),
   'certExpiresAt',s.cert_expires_at,'hasToken',nullif(s.api_token,'') is not null,
   'ruc',coalesce(s.ruc,''),'razonSocial',coalesce(s.razon_social,''),'nombreComercial',coalesce(s.nombre_comercial,''),
   'direccion',coalesce(s.direccion,''),'ubigeo',coalesce(s.ubigeo,''),'departamento',coalesce(s.departamento,''),
   'provincia',coalesce(s.provincia,''),'distrito',coalesce(s.distrito,''),
   'serieBoleta',coalesce(s.serie_boleta,'B001'),'serieFactura',coalesce(s.serie_factura,'F001'),'igvIncluded',coalesce(s.igv_included,true)));
end $$;
revoke all on function public.vf_billing_read(uuid,text,text,text) from public,anon;
grant execute on function public.vf_billing_read(uuid,text,text,text) to authenticated;
notify pgrst,'reload schema';
