-- Conservar los tickets y el nombre pactado en cada venta.
do $migration$
declare
 def text:=pg_get_functiondef('public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure);
 olddef text;
 patch record;
begin
 if strpos(def,'/* vf0076 */')>0 then return;end if;
 for patch in select * from (values
 ($a$'promo','toggle','reserve'$a$,$b$'promo','toggle','remove_promo','reserve'$b$),
 ($a$kind='promo' and (own or sell)$a$,$b$kind='promo' and state<>'deleted' and (own or sell)$b$),
 ($a$elsif a='toggle' and own then$a$,$b$elsif a='remove_promo' and own then /* vf0076 */
    update vf_records set state='deleted' where tenant=c and id=rid and kind='promo' and state in ('active','paused');
    if not found then raise exception 'La promoción ya no está disponible.'; end if;
    outp:=jsonb_build_object('removed',true);
 elsif a='toggle' and own then$b$),
 ($a$end where id=rid and tenant=c and kind='promo';$a$,$b$end where id=rid and tenant=c and kind='promo' and state in ('active','paused')
      and ((data->>'end')::date + coalesce(nullif(data->>'endHour','')::time,time '23:59:59.999999')) >= (now() at time zone 'America/Lima');$b$)
 ) v(src,dst) loop
  olddef:=def;
  def:=replace(def,patch.src,patch.dst);
  if olddef=def then raise exception 'Revisar versión de vf_ops antes de instalar 0076';end if;
 end loop;
 execute def;
end $migration$;

-- Solo dos indicadores, sin exponer información del cliente ni el contenido del ticket.
create or replace view vf_costos_internos.ticket_flags with (security_barrier=true) as
 select tenant,id, (data->>'hold' is not null) as is_reservation,
 (data->>'campaign' is not null) as has_promotion
 from public.vf_records
 where kind='ticket' and tenant=(select public.my_company_id())
 and (select public.is_subscription_active(public.my_company_id()))
 and ((select public.has_perm(public.my_company_id(),'registrar_ventas'))
   or (select public.has_perm(public.my_company_id(),'ver_metricas_financieras')));
revoke all on vf_costos_internos.ticket_flags from public,anon,authenticated;
grant select on vf_costos_internos.ticket_flags to authenticated;
do $view$
declare original text;
begin
 if exists(select from pg_attribute where attrelid='public.vf_read_transactions'::regclass and attname='is_reservation' and not attisdropped) then return;end if;
 original:=rtrim(pg_get_viewdef('public.vf_read_transactions'::regclass),E'; \n\t');
 execute format($v$create or replace view public.vf_read_transactions with (security_invoker=true,security_barrier=true) as
 select t.*, flags.is_reservation,flags.has_promotion from (%s) t
 left join lateral (
  select f.is_reservation,f.has_promotion from vf_costos_internos.ticket_flags f
  where t.type='venta' and f.tenant=t.company_id and f.id=t.ticket_id offset 0
 ) flags on true$v$,original);
end $view$;
notify pgrst,'reload schema';
