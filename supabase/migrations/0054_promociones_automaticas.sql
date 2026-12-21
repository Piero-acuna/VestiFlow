-- Una única operación atómica. No convertir una oferta con código en descuento general.
do $migration$
declare
  pricing text := pg_get_functiondef('public.vf_price(uuid,jsonb)'::regprocedure);
  operations text := pg_get_functiondef('public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure);
  old_filter text := $f$or (coalesce(r->>'code','')<>'' and upper(trim(coalesce(b->>'coupon','')))<>r->>'code') $f$;
  old_insert text := $f$insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));$f$;
  new_insert text := $f$if coalesce(b->>'code','')<>'' or coalesce(b->>'coupon','')<>'' then
      raise exception 'Solo se admiten promociones automáticas';
    end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b-'code'-'coupon');$f$;
begin
  lock table public.vf_records in share row exclusive mode;
  if exists(select from public.vf_records where kind='promo' and coalesce(data->>'code','')<>'') then
    raise exception 'Hay promociones con código. Revisa las campañas antes de continuar.';
  end if;
  if strpos(operations,new_insert)>0 and strpos(pricing,'coupon')=0 then return; end if;
  if strpos(pricing,old_filter)=0 or strpos(operations,old_insert)=0 or strpos(operations,'voucherBalance')=0 then
    raise exception 'Se requiere la versión 0053 de operaciones y precios.';
  end if;
  execute replace(operations,old_insert,new_insert);
  execute replace(pricing,old_filter,'');
end
$migration$;
