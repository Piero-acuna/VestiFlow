-- Reservas, anticipos y existencias disponibles. El precio se vuelve a calcular al cobrar.
begin;
create index if not exists vf_active_holds_product on public.vf_records(tenant,(data->>'product'))
  where kind='hold' and state='active';

create or replace function public.vf_hold_total(c uuid,p uuid,q numeric)
returns numeric language sql security invoker set search_path=public,pg_temp as $$
  select (public.vf_price(c,jsonb_build_object('cart',jsonb_build_array(jsonb_build_object('id',p,'qty',q))))->>'total')::numeric
$$;
create or replace function public.vf_check_available(c uuid,quote1 jsonb,linked uuid)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if exists(
    select 1 from products p join (
      select (l->>'id')::uuid product,sum((l->>'units')::numeric) units
      from jsonb_array_elements(quote1->'lines') l group by 1
    ) cart on cart.product=p.id where p.company_id=c and cart.units > p.stock - coalesce((
      select sum((h.data->>'qty')::numeric) from vf_records h where h.tenant=c and h.kind='hold'
      and h.state='active' and h.data->>'product'=p.id::text and h.id is distinct from linked
    ),0)
  ) then raise exception 'Stock disponible insuficiente. Revisa las reservas y las cantidades del carrito.'; end if;
end $$;
revoke all on function public.vf_hold_total(uuid,uuid,numeric),public.vf_check_available(uuid,jsonb,uuid) from public,anon,authenticated;
create or replace function public.vf_ops(p_company uuid,p_action text,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 adm boolean:=exists(select 1 from platform_admins where user_id=u);
 sid uuid; movement jsonb; nm text; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','quote','promo','toggle','reserve','deposit','cancel','refund_excess','sale','return')
   then raise exception 'Operación no disponible'; end if;
 if b ?| array['customer','redeem','points','perCustomer','birth'] then raise exception 'Actualiza la aplicación antes de continuar'; end if;
 if a='admin' and adm then
   return jsonb_build_object('companies',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from
    (select co.id,co.name,s.status,s.paid_until,s.trial_ends_at,
       (select count(*) from users where company_id=co.id and active) as users,
       (select count(*) from subscription_payments where company_id=co.id and status in ('unknown','refund_failed','charged')) as review
     from companies co left join subscriptions s on s.company_id=co.id order by co.name) t),
    'incidents',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select source,level,release,count,last_seen from app_errors order by last_seen desc limit 50)t),
    'usage',(select count(*) from products),
    'payments',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select company_id,created_at,amount_cents,currency_code,status,gateway from subscription_payments order by created_at desc limit 100)t));
 end if;
 if a='read' then

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'canReserve',sell,
    'held',(select coalesce(jsonb_object_agg(h.product,h.units),'{}') from (
      select data->>'product' product,sum((data->>'qty')::numeric) units
      from vf_records where tenant=c and kind='hold' and state='active' group by 1
    ) h),'records',(
    select coalesce(jsonb_agg((to_jsonb(v)-'data')||jsonb_build_object('data',v.data-'customer') order by created desc),'[]') from vf_records v where tenant=c and (
     (kind='promo' and (own or sell) and coalesce(data->>'birth','')<>'yes' and coalesce(data->>'perCustomer','') in ('','0'))
     or (kind='hold' and (own or sell))
    )));
 end if;
 if a='quote' and sell then
    quote1:=vf_price(c,b);
    if b->>'checkout'='true' then perform public.vf_check_available(c,quote1,rid); end if;
    return quote1;
 end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 if a in ('sale','return','deposit','cancel','refund_excess') or (a='reserve' and amt>0) then
    select id into sid from vf_records where tenant=c and kind='turno' and state='active' and actor=u for update;
    if a='sale' and (sid is null or sid::text is distinct from b->>'turno') then raise exception 'Abre un turno para confirmar la venta.'; end if;
 end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    if coalesce(b->>'code','')<>'' or coalesce(b->>'coupon','')<>'' then
      raise exception 'Solo se admiten promociones automáticas';
    end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b-'code'-'coupon');
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a in ('reserve','deposit','cancel','refund_excess') and not sell then
    raise exception 'Tu cuenta necesita el permiso Registrar ventas. Pide al dueño que lo active en Panel → Equipo.';
 elsif a='reserve' and sell then
    txt:=btrim(coalesce(b->>'name',''));
    if length(txt) not between 2 and 80 or txt !~ '[[:alpha:]]' or txt ~ '[[:cntrl:]]' then
      raise exception 'Indica el nombre del cliente';
    end if;
    key1:=regexp_replace(coalesce(b->>'phone',''),'[ ()-]','','g');
    if key1 !~ '^[+]?[0-9]{7,15}$' then raise exception 'Revisa el teléfono del cliente'; end if;
    if amt>0 and sid is null then raise exception 'Abre un turno en Reservas o Movimientos para recibir el adelanto.'; end if;
    qty:=(b->>'qty')::numeric;
    pid:=(b->>'product')::uuid;
    select stock,price into n,val from products where id=pid and company_id=c for update;
    if not found or val is null or val<0 then raise exception 'Prenda no disponible'; end if;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true) then
      raise exception 'Revisa la cantidad disponible y el vencimiento';
    end if;
    if amt>0 and amt>public.vf_hold_total(c,pid,qty) then
       raise exception 'El adelanto supera el total con promociones. Actualiza la reserva.';
    end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'hold',
      jsonb_build_object('reference',txt,'phone',key1,'product',pid,'qty',qty,'due',(b->>'due')::date,'paid',amt))
      returning id into rid;
    outp:=jsonb_build_object('id',rid,'paid',amt);
    if amt>0 then
      movement:=jsonb_build_object('ingreso',amt,'reserva',rid);
    end if;
 elsif a in ('deposit','cancel','refund_excess') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a in ('deposit','refund_excess') then
      pid:=(row1.data->>'product')::uuid;
      perform 1 from products where company_id=c and id=pid for update;
      n:=public.vf_hold_total(c,pid,(row1.data->>'qty')::numeric);
      if a='deposit' then
        if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo con promociones. Actualiza la reserva.'; end if;
      else
        if amt<=0 or amt<>paid-n then raise exception 'El exceso cambió. Actualiza antes de devolver dinero.'; end if;
        amt:=-amt;
      end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
      outp:=jsonb_build_object('paid',paid+amt,'total',n);
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    if method not in ('Efectivo','Transferencia','Yape','Plin','Tarjeta') then raise exception 'Elige un medio de reembolso disponible'; end if;
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Plin','Tarjeta') then
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
    end if;
 elsif a='sale' and sell then
    if nullif(btrim(b->>'voucher'),'') is not null or coalesce(nullif(b->>'voucherBalance','')::numeric,0)<>0 then
      raise exception 'Este medio de pago fue retirado. Actualiza la página y revisa el importe.';
    end if;
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    perform public.vf_check_available(c,quote1,rid);
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:=case when rid is not null and row1.data ? 'phone' then row1.data->>'reference' else 'Venta directa' end;
    if paid>val then raise exception 'Los adelantos superan el total'; end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null::uuid);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        promotion_name=quote1->>'promo',note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 if a='sale' then movement:=split-'Saldo aplicado';
 elsif a='return' then
    movement:=jsonb_build_object(method,-(outp->>'refund')::numeric);
 elsif a in ('deposit','cancel','refund_excess') and amt<>0 then
    movement:=jsonb_build_object(case when a='deposit' then 'ingreso' else 'retiro' end,abs(amt),'reserva',rid);
 end if;
 if movement is not null then
   if sid is null then raise exception 'Abre tu turno en Movimientos para registrar el pago o reembolso.'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',movement||jsonb_build_object('turno',sid,'operacion',a,'solicitud',p_request));
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $$;
revoke all on function public.vf_ops(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.vf_ops(uuid,text,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
