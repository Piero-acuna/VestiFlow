-- 2.28.0. Mantiene los permisos y la lógica transaccional de vf_ops.
begin;
set local lock_timeout='5s';
do $migration$
declare
 def text:=pg_get_functiondef('public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure);
 before_patch text;
 patch record;
begin
 if strpos(def,'/* vf0068 */')>0 then return; end if;
 for patch in select * from (values
 ($old$if public.vf_tier(c)='start' and (a in ('promo','toggle','reserve','deposit','cancel','refund_excess') or (a in ('quote','sale') and rid is not null))$old$,
  $new$/* vf0068 */ if public.vf_tier(c)='start' and a in ('promo','toggle','reserve','deposit')$new$),
 ($old$'canReserve',sell and public.vf_tier(c)<>'start'$old$,
  $new$'canReserve',sell and public.vf_tier(c)<>'start','closeOnly',sell and public.vf_tier(c)='start'$new$),
 ($old$from vf_records v where tenant=c and public.vf_tier(c)<>'start' and ($old$,
  $new$from vf_records v where tenant=c and (public.vf_tier(c)<>'start' or (sell and kind='hold' and state='active')) and ($new$),
 ($old$company_id=co.id and status in ('unknown','refund_failed','charged')$old$,
  $new$company_id=co.id and (status in ('unknown','refund_failed','charged') or (status='pending' and created_at<=now()-interval '30 minutes'))$new$),
 ($old$'payments',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t)$old$,
  $new$'reviewPayments',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at,t.id),'[]') from
     (select id,company_id,created_at,amount_cents,currency_code,status,gateway,charge_id
      from subscription_payments where status in ('unknown','refund_failed','charged')
       or (status='pending' and created_at<=now()-interval '30 minutes')
      order by created_at,id limit 100)t),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc),'[]') from
      (select id,company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t)$new$)
 ) patches(src,dst) loop
    before_patch:=def;
    def:=replace(def,patch.src,patch.dst);
    if def=before_patch then raise exception '0068 requiere la versión anterior de vf_ops. Verifica el historial de migraciones.'; end if;
 end loop;
 execute def;
end $migration$;
notify pgrst,'reload schema';
commit;
