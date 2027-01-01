-- Las suscripciones existentes conservan su tarifa incluso al cambiar de nivel.
alter table public.subscriptions add column if not exists legacy_pricing boolean not null default true;
alter table public.subscriptions alter column legacy_pricing set default false;
alter table public.subscription_payments drop constraint vf_pending_price;
alter table public.subscription_payments add constraint vf_pending_price check
(status<>'pending' or (amount_cents is not null and amount_cents in
(4900,7400,9900,12400,14900,5990,8980,11990,14980,18990))) not valid;

-- Evita nuevos cobros de una versión anterior con una tarifa incompatible.
create or replace function public.vf_check_price() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='pending' and (new.amount_cents in (4900,7400,9900,12400,14900))
   is distinct from (select legacy_pricing from public.subscriptions where company_id=new.company_id)
 then raise exception 'Tarifa desactualizada. Actualiza la página antes de pagar.' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function public.vf_check_price() from public,anon,authenticated;
drop trigger if exists vf_check_price on public.subscription_payments;
create trigger vf_check_price before insert on public.subscription_payments for each row execute function public.vf_check_price();

do $patch$
declare
 f text:=pg_get_functiondef('public.apply_subscription_payment(uuid,text,text,integer,text,integer,uuid)'::regprocedure);
 a text:=pg_get_functiondef('public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure);
begin
 if strpos(f,'18990')=0 then
 f:=replace(f,'4900,7400,9900,12400,14900','4900,7400,9900,12400,14900,5990,8980,11990,14980,18990');
 f:=replace(replace(replace(f,'(4900,7400)','(4900,7400,5990,8980)'),'(9900,12400)','(9900,12400,11990,14980)'),'(7400,12400)','(7400,12400,8980,14980)');
 if strpos(f,'18990')=0 or strpos(f,'7400,12400,8980')=0 or strpos(f,'7400,5990')=0 or strpos(f,'12400,11990')=0 then raise exception 'Revisar versión de pagos'; end if;
 execute f;
 end if;
 if strpos(a,'s.legacy_pricing')=0 then
 a:=replace(a,'s.status,s.periods,s.paid_until','s.status,s.periods,s.legacy_pricing,s.paid_until');
 if strpos(a,'s.legacy_pricing')=0 then raise exception 'Revisar versión de administración'; end if;
 execute a;
 end if;
end $patch$;
notify pgrst,'reload schema';
