-- VestiFlow 2.5. Aplicar una vez después de 0043.
begin;
create table public.vf_records(
 id uuid primary key default gen_random_uuid(), tenant uuid not null references public.companies(id) on delete cascade,
 kind text not null, actor uuid not null, created timestamptz not null default now(),
 data jsonb not null, state text not null default 'active'
);
create index vf_scope on public.vf_records(tenant,kind,created desc);
create unique index vf_shift on public.vf_records(tenant,actor) where kind='shift' and state='active';
create unique index vf_dni on public.vf_records(tenant,(data->>'doc')) where kind='customer' and data->>'doc'<>'';
create table public.vf_log(tenant uuid references public.companies(id) on delete cascade, request uuid, actor uuid not null,
 created timestamptz default now(), action text not null, payload jsonb not null, result jsonb not null,
 primary key(tenant,request));

create table public.vf_costs(tx uuid primary key references public.transactions(id) on delete cascade,
 tenant uuid references public.companies(id) on delete cascade, actor uuid, unit_cost numeric, commission numeric);
alter table public.vf_records enable row level security;
alter table public.vf_log enable row level security;

alter table public.vf_costs enable row level security;
revoke all on public.vf_records, public.vf_log, public.vf_costs from public,authenticated,anon;
alter table public.transactions add column gross_amount numeric(14,2), add column discount_amount numeric(14,2) default 0,
 add column promotion_name text, add column ticket_id uuid, add column payment_split jsonb;
create index vf_history on public.transactions(company_id,date);
-- Máximo un turno abierto por operador. Las reservas no alteran el valor físico del stock.
create function public.vf_guard() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare n numeric;
begin
 select sum((data->>'qty')::numeric) into n from vf_records where tenant=old.company_id and kind='hold' and state='active' and data->>'product'=old.id::text;
 if n>0 and (tg_op='DELETE' or new.stock<n) then raise exception 'Stock comprometido en reservas. Liquida o cancela la reserva primero.'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
create trigger vf_hold before update of stock or delete on public.products for each row execute function public.vf_guard();

create function public.vf_stock_event() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare s uuid; rate numeric; cost numeric;
begin
 select id into s from vf_records where tenant=new.company_id and kind='shift' and actor=auth.uid() and state='active' for update;
 if new.type='venta' then
   select p.cost into cost from products p where p.company_id=new.company_id and p.id=new.product_id;
   select (data->>'rate')::numeric into rate from vf_records where tenant=new.company_id and kind='goal' and data->>'seller'=auth.uid()::text order by created desc limit 1;
   insert into vf_costs values(new.id,new.company_id,auth.uid(),nullif(cost,0),coalesce(rate,0));
 elsif new.type='devolucion_cliente' then
   insert into vf_costs select new.id,tenant,actor,unit_cost,commission from vf_costs where tx=new.ref_transaction_id and tenant=new.company_id;
 end if;
 if new.type in ('compra','devolucion_cliente') and s is not null and new.payment_method is not null then
   insert into vf_records(tenant,kind,actor,data) values(new.company_id,'flow',auth.uid(),
    jsonb_build_object('shift',s,'type',new.type,'method',new.payment_method,'amount',-new.total,'note',new.product,'tx',new.id));
 end if;
 return new;
end $$;
create trigger vf_stock_event after insert on public.transactions for each row execute function public.vf_stock_event();
-- Se mantiene el motor de presentaciones y devoluciones existente como implementación interna.
revoke execute on function public.record_sale(uuid,jsonb,text,text,text,date,uuid) from public,authenticated,anon;
revoke execute on function public.record_customer_return(uuid,uuid,numeric,boolean,text,text,text,date,text,uuid) from public,authenticated,anon;

create function public.vf_price(c uuid, b jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare item jsonb; prod products%rowtype; pres jsonb; q numeric; price numeric; mult numeric;
 lines jsonb:='[]'; gross numeric:=0; best numeric:=0; campaign uuid; disc numeric; title text:=''; rule record; r jsonb;
 eligible numeric; n numeric; cheap numeric; val numeric; line jsonb; picked jsonb:='[]'; ids jsonb;
 remaining numeric; net numeric; share numeric; result jsonb:='[]'; localtimepe timestamp:=now() at time zone 'America/Lima';
begin
 if jsonb_typeof(b->'cart') is distinct from 'array' or jsonb_array_length(b->'cart') not between 1 and 200 then raise exception 'Carrito inválido'; end if;
 for item in select * from jsonb_array_elements(b->'cart') loop
   select * into strict prod from products where company_id=c and id=(item->>'id')::uuid;
   q:=(item->>'qty')::numeric;
   if prod.unit_type='peso' and round(q,3)<>q then raise exception 'Usa hasta tres decimales'; end if;
   if q is null or q<=0 or q>1000000 or round(q,3)<>q or (prod.unit_type is distinct from 'peso' and q<>trunc(q)) then raise exception 'Cantidad inválida'; end if;
   select x into pres from jsonb_array_elements(coalesce(prod.presentations,'[]')) x where x->>'id'=item->>'presentationId' limit 1;
   mult:=case when item->>'presentationId'='legacy_pack' then greatest(prod.pack_qty,1) else coalesce((pres->>'multiplier')::numeric,1) end;
   price:=case when item->>'presentationId'='legacy_pack' then prod.price*mult else coalesce((pres->>'price')::numeric,prod.price) end;
   if price<=0 or mult<=0 then raise exception 'Revisa presentación y precio'; end if;
   gross:=gross+round(price*q,2);
   lines:=lines||jsonb_build_array(jsonb_build_object('id',prod.id,'name',prod.name,'sku',prod.sku,'qty',q,'presentationId',item->>'presentationId','units',q*mult,
    'price',price,'gross',round(price*q,2),'category',prod.category,'brand',prod.brand,'size',prod.size,'color',prod.color,'idx',jsonb_array_length(lines)));
 end loop;
 if gross<=0 then raise exception 'Total inválido'; end if;
 for rule in select * from vf_records where tenant=c and kind='promo' and state='active' order by created loop
   r:=rule.data;
   if r->>'birth'='yes' and not exists(select 1 from vf_records where tenant=c and kind='customer' and id::text=b->>'customer' and right(data->>'birth',5)=to_char(localtimepe,'MM-DD')) then continue; end if;
   if coalesce(nullif(r->>'perCustomer','')::int,0)>0 and
      (coalesce(b->>'customer','')='' or (select count(*) from vf_records where tenant=c and kind='ticket' and data->>'campaign'=rule.id::text and data->>'customer'=b->>'customer')>=(r->>'perCustomer')::int) then continue; end if;
   if nullif(r->>'startHour','') is not null and localtimepe::time < (r->>'startHour')::time then continue; end if;
   if nullif(r->>'endHour','') is not null and localtimepe::time > (r->>'endHour')::time then continue; end if;
   if coalesce(nullif(r->>'limit','')::int,0)>0 and
     (select count(*) from vf_records where tenant=c and kind='ticket' and data->>'campaign'=rule.id::text)>=(r->>'limit')::int then continue; end if;
   if localtimepe::date not between (r->>'start')::date and (r->>'end')::date or gross<(r->>'minimum')::numeric
     or (coalesce(r->>'code','')<>'' and upper(trim(coalesce(b->>'coupon','')))<>r->>'code') then continue; end if;
   select sum((x->>'gross')::numeric),sum((x->>'qty')::numeric),min((x->>'price')::numeric),jsonb_agg(x->'idx')
    into eligible,n,cheap,ids from jsonb_array_elements(lines) x
    where (coalesce(r->>'product','')='' or x->>'id' in (r->>'product',r->>'second'))
    and (coalesce(r->>'category','')='' or x->>'category'=r->>'category')
    and (coalesce(r->>'brand','')='' or x->>'brand'=r->>'brand')
    and (coalesce(r->>'size','')='' or x->>'size'=r->>'size')
    and (coalesce(r->>'color','')='' or x->>'color'=r->>'color')
    and (nullif(r->>'idle','') is null or (
      exists(select 1 from products where company_id=c and id=(x->>'id')::uuid and created_at::date<=localtimepe::date-(r->>'idle')::int)
      and not exists(select 1 from transactions where company_id=c and product_id=(x->>'id')::uuid and type='venta' and date>localtimepe::date-(r->>'idle')::int)
    ));
   if n is null or n<(r->>'qty')::numeric then continue; end if;
   val:=(r->>'value')::numeric;
   disc:=case r->>'mode'
    when 'percent' then eligible*val/100 when 'fixed' then val
    when '2x1' then floor(n/2)*cheap when '3x2' then floor(n/3)*cheap
    when 'second' then floor(n/2)*cheap*val/100
    when 'wholesale' then eligible-val*n
    when 'bundle' then case when n=(r->>'qty')::numeric then eligible-val else 0 end
    when 'combo' then case when n=2 and (select count(distinct x->>'id') from jsonb_array_elements(lines) x where ids @> jsonb_build_array(x->'idx'))=2 then eligible-val else 0 end
    else 0 end;
   disc:=round(disc,2);
   if nullif(r->>'margin','') is not null and exists(
      select 1 from jsonb_array_elements(lines) z join products pr on pr.id=(z->>'id')::uuid
      where pr.company_id=c and ids @> jsonb_build_array(z->'idx')
      and (pr.cost<=0 or (z->>'units')::numeric*pr.cost >
        trunc((z->>'gross')::numeric*(1-disc/eligible),2)*(1-(r->>'margin')::numeric/100))
    ) then continue; end if;
   if disc>best and disc<eligible then best:=disc; title:=r->>'name'; picked:=ids;campaign:=rule.id; end if;
 end loop;
 val:=coalesce((b->>'manual')::numeric,0);
 if val<0 or val>90 or (val>0 and not is_owner(c) and val>coalesce((select (data->>'manualMax')::numeric from vf_records where tenant=c and kind='goal' and data->>'seller'=auth.uid()::text order by created desc limit 1),0)) then raise exception 'Descuento superior a tu límite autorizado'; end if;
 if round(gross*val/100,2)>best then
   best:=round(gross*val/100,2);title:='Manual';campaign:=null;select jsonb_agg(x->'idx') into picked from jsonb_array_elements(lines) x;
 end if;
 select sum((x->>'gross')::numeric) into remaining from jsonb_array_elements(lines) x where picked @> jsonb_build_array(x->'idx');
 disc:=best;
 for line in select * from jsonb_array_elements(lines) loop
   net:=(line->>'gross')::numeric;share:=0;
   if picked @> jsonb_build_array(line->'idx') then
     share:=round(disc*net/remaining,2);disc:=disc-share;remaining:=remaining-net;
   end if;
   if net-share<=0 then raise exception 'El precio neto debe ser positivo'; end if;
   result:=result||jsonb_build_array(line||jsonb_build_object('total',net-share,'discount',share));
 end loop;
 return jsonb_build_object('lines',result,'gross',gross,'discount',best,'total',gross-best,'promo',title,'campaign',campaign);
end $$;
revoke all on function public.vf_price(uuid,jsonb), public.vf_guard(),public.vf_stock_event() from public,authenticated,anon;
create function public.vf_ops(p_company uuid,p_action text,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 fin boolean:=coalesce(has_perm(c,'ver_metricas_financieras'),false); adm boolean:=exists(select 1 from platform_admins where user_id=u);
 nm text; sid uuid; shiftdata jsonb; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid; customer uuid:=nullif(b->>'customer','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; voucher uuid; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;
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
   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'manualMax',coalesce((select (data->>'manualMax')::numeric from vf_records where tenant=c and kind='goal' and data->>'seller'=u::text order by created desc limit 1),0),'records',(
    select coalesce(jsonb_agg(to_jsonb(v) order by created desc),'[]') from vf_records v where tenant=c and (
     (kind='promo' and (own or sell)) or (kind in ('customer','hold','deposit','ticket') and (own or sell) and (kind<>'ticket' or actor=u or own))
     or (kind in ('flow','shift') and (fin or actor=u)) or (kind in ('goal','account','adjustment') and fin) or (kind='voucher' and own)
    )), 'sellers',case when fin then (select jsonb_agg(jsonb_build_object('id',id,'name',name)) from users where company_id=c) else '[]'::jsonb end);
 end if;
 if a='report' and fin then
   d1:=(b->>'from')::date; d2:=(b->>'to')::date;
   if d1 is null or d2 is null or d2<d1 or d2-d1>366 then raise exception 'Revisa el período, máximo 366 días de diferencia'; end if;
   return jsonb_build_object('lines',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (
    select tr.date,tr.type,tr.product,tr.sku,tr.qty,tr.total,tr.discount_amount,tr.payment_method,
     vc.unit_cost,vc.commission,coalesce(us.name,tr.created_by) seller,vc.actor,p.category,p.size,p.color,p.brand
    from transactions tr left join vf_costs vc on vc.tx=tr.id and vc.tenant=c left join users us on us.id=vc.actor and us.company_id=c
    left join products p on p.id=tr.product_id and p.company_id=c
    where tr.company_id=c and tr.date between d1 and d2 order by tr.date desc) t));
 end if;
 if a='voucher' and sell then
   select (data->>'balance')::numeric into bal from vf_records where id=rid and tenant=c and kind='voucher' and state='active';
   if not found then raise exception 'Vale no disponible'; end if;
   return jsonb_build_object('balance',bal);
 end if;
 if a='quote' and sell then return vf_price(c,b); end if;
 if p_request is null or jsonb_typeof(b) is distinct from 'object' then raise exception 'Solicitud incompleta'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_request;
 if found then
   if prev.actor<>u or prev.action<>a or prev.payload<>b then raise exception 'Esta operación ya se registró con otros datos'; end if;
   return prev.result;
 end if;
 if amt<0 or amt<>round(amt,2) or amt>999999999 then raise exception 'Importe inválido'; end if;
 select id,data into sid,shiftdata from vf_records where tenant=c and kind='shift' and state='active' and actor=u for update;
 if a in ('sale','close','flow','deposit','cancel','return') and sid is null then raise exception 'Primero abre tu turno de caja'; end if;
 if a='grant' and adm then
    if rid=c then raise exception 'No puedes extender tu propia empresa'; end if;
    outp:=grant_subscription_days(rid,(b->>'days')::integer,u,note);
 elsif a='open' and (sell or own or has_perm(c,'registrar_compras')) then
    if sid is not null then raise exception 'Ya existe un turno abierto'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'shift',jsonb_build_object('opening',amt,'seller',nm,'note',note));
 elsif a='close' then
    select coalesce(jsonb_object_agg(m,total),'{}') into expected from (
      select data->>'method' m,sum((data->>'amount')::numeric) total from vf_records where tenant=c and kind='flow' and data->>'shift'=sid::text group by 1) t;
    exp:=(shiftdata->>'opening')::numeric+coalesce((expected->>'Efectivo')::numeric,0);
    if exp<>amt and length(note)<3 then raise exception 'Justifica la diferencia de caja'; end if;
    update vf_records set state='closed',data=data||jsonb_build_object('counted',amt,'closed',now(),'expected',exp,'difference',amt-exp,'methods',expected,'reason',note)
      where id=sid and tenant=c;
 elsif a='flow' and (sell or own or has_perm(c,'registrar_compras')) then
    if amt<=0 or length(note)<2 or coalesce(b->>'type','') not in ('Ingreso','Retiro','Gasto') or method not in ('Efectivo','Yape','Transferencia','Plin','Tarjeta') then raise exception 'Revisa movimiento, importe y motivo'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'flow',jsonb_build_object('shift',sid,'type',b->>'type','method',method,'amount',case when b->>'type'='Ingreso' then amt else -amt end,'note',note));
 elsif a='customer' and sell then
    if length(trim(coalesce(b->>'name','')))<2 or coalesce(b->>'doc','') !~ '^([0-9]{8}|[0-9]{11})?$' then raise exception 'Revisa el nombre o documento'; end if;
    if rid is null then
     insert into vf_records(tenant,actor,kind,data) values(c,u,'customer',b||'{"points":0}'::jsonb);
    else
     update vf_records set data=data||(b-'points') where id=rid and tenant=c and kind='customer';
     if not found then raise exception 'Cliente no disponible'; end if;
    end if;
 elsif a='goal' and own then
    if coalesce((b->>'manualMax')::numeric,0) not between 0 and 90 or not exists(select 1 from users where company_id=c and id=(b->>'seller')::uuid) or coalesce((b->>'rate')::numeric,-1) not between 0 and 100 or amt<=0 then raise exception 'Revisa vendedor, meta y porcentaje'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b);
 elsif a='promo' and own then
    if nullif(b->>'margin','')::numeric not between 0 and 99 or nullif(b->>'perCustomer','')::int<1 or nullif(b->>'idle','')::int<1 then raise exception 'Revisa margen o límites'; end if;
    if nullif(b->>'startHour','')::time > nullif(b->>'endHour','')::time or coalesce(nullif(b->>'limit','')::int,0)<0 then raise exception 'Revisa horario o usos máximos'; end if;
    if coalesce(b->>'mode','') not in ('percent','fixed','2x1','3x2','second','wholesale','combo','bundle') or length(trim(coalesce(b->>'name','')))<2
      or (b->>'start')::date is null or (b->>'end')::date is null or (b->>'start')::date>(b->>'end')::date
      or coalesce((b->>'minimum')::numeric,-1)<0 or coalesce((b->>'qty')::int,0)<1 or coalesce((b->>'value')::numeric,0)<=0
      or (b->>'mode' in ('percent','second') and (b->>'value')::numeric>100)
      or (b->>'mode'='combo' and (coalesce(b->>'product','')='' or coalesce(b->>'second','')='' or b->>'product'=b->>'second')) then raise exception 'Condiciones de promoción inválidas'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a='hold' and sell then
    qty:=(b->>'qty')::numeric;pid:=(b->>'product')::uuid;
    select stock into strict n from products where id=pid and company_id=c for update;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true)
      or not exists(select 1 from vf_records where tenant=c and kind='customer' and id=customer) then raise exception 'Revisa cliente, fecha o disponibilidad'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||'{"paid":0}'::jsonb);
 elsif a in ('deposit','cancel') and sell then
    select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
    paid:=(row1.data->>'paid')::numeric;
    if a='deposit' then
      select price*(row1.data->>'qty')::numeric into strict n from products where id=(row1.data->>'product')::uuid and company_id=c;
      if amt<=0 or amt+paid>n then raise exception 'El adelanto supera el saldo'; end if;
      update vf_records set data=data||jsonb_build_object('paid',paid+amt) where id=rid;
    else
      amt:=-paid;
      update vf_records set state='cancelled' where id=rid;
    end if;
    if amt<>0 then
      insert into vf_records(tenant,actor,kind,data) values(c,u,'flow',jsonb_build_object('shift',sid,'type',case when a='deposit' then 'Adelanto' else 'Reembolso de reserva' end,'method','Efectivo','amount',amt,'note',rid));
    end if;
 elsif a='account' and own then
    if amt<=0 or coalesce(b->>'direction','') not in ('Cobrar','Pagar') or length(note)<2 or (b->>'due')::date is null then raise exception 'Revisa la cuenta'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('balance',amt));
 elsif a='settle' and own then
    if sid is null or method not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') then raise exception 'Abre caja y revisa el método'; end if;
    select * into strict row1 from vf_records where tenant=c and id=rid and kind='account' and state='active' for update;
    bal:=(row1.data->>'balance')::numeric;
    if amt<=0 or amt>bal then raise exception 'Abono superior al saldo o inválido'; end if;
    update vf_records set data=data||jsonb_build_object('balance',bal-amt),state=case when bal=amt then 'paid' else 'active' end where tenant=c and id=rid;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'flow',jsonb_build_object('shift',sid,'type',row1.data->>'direction','method',method,'amount',case when row1.data->>'direction'='Pagar' then -amt else amt end,'note',row1.data->>'note','account',rid));
 elsif a='adjustment' and own then
    if not exists(select 1 from electronic_documents where id=rid and company_id=c and status='issued') or coalesce(b->>'type','') not in ('Nota de crédito','Nota de débito','Baja') or length(note)<3 then raise exception 'Revisa el documento o el motivo'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b);
 elsif a='resolved' and own then
    if length(note)<3 then raise exception 'Falta constancia externa'; end if;
    update vf_records set state='resolved', data=data||jsonb_build_object('evidence',note) where tenant=c and kind='adjustment' and id=rid and state='active';
    if not found then raise exception 'Solicitud no disponible'; end if;
 elsif a='batch' and has_perm(c,'registrar_compras') then
    if jsonb_typeof(b->'items') is distinct from 'array' or jsonb_array_length(b->'items') not between 1 and 200 then raise exception 'Selecciona variantes'; end if;
    select name into strict txt from suppliers where id=(b->>'supplier')::uuid and company_id=c;
    for x in select * from jsonb_array_elements(b->'items') order by value->>'id' loop
      if coalesce((x->>'cost')::numeric,0)<=0 or coalesce((x->>'qty')::int,0)<=0 then raise exception 'Revisa importes'; end if;
      perform record_garment_purchase(c,(b->>'supplier')::uuid,txt,'piso',(x->>'id')::uuid,null,(x->>'qty')::int,(x->>'cost')::numeric,method,note,nm,dt,null,null,0,null);
    end loop;
 elsif a='return' and has_perm(c,'eliminar_registros') then
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Vale','Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Vale','Plin','Tarjeta') then
      voucher:=gen_random_uuid();
      update vf_records set data=data||jsonb_build_object('method',method) where tenant=c and kind='flow' and data->>'tx'=outp->>'transaction_id';
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
      if method='Vale' then
      insert into vf_records(id,tenant,actor,kind,data) values(voucher,c,u,'voucher',jsonb_build_object('balance',outp->'refund','origin',rid));
      outp:=outp||jsonb_build_object('voucher',voucher);
      end if;
    end if;
    insert into vf_records(tenant,actor,kind,data)
      select c,u,'adjustment',jsonb_build_object('id',d.id,'amount',outp->'refund','note',coalesce(nullif(note,''),'Devolución de cliente'),'type','Revisar devolución','return',outp->'transaction_id')
      from electronic_documents d where d.company_id=c and d.status='issued' and d.environment='produccion' and rid=any(d.source_ids);
    select * into row1 from vf_records where tenant=c and kind='ticket' and data->'ids' @> jsonb_build_array(rid);
    if found and row1.data->>'customer' is not null then
      select coalesce(sum(total),0) into val from transactions where company_id=c and ref_transaction_id::text in(select jsonb_array_elements_text(row1.data->'ids')) and type='devolucion_cliente';
      n:=floor(greatest(0,(row1.data->>'total')::numeric-val)/10);
      update vf_records set data=data||jsonb_build_object('points',(data->>'points')::numeric+n-(row1.data->>'points')::numeric)
        where tenant=c and kind='customer' and id=(row1.data->>'customer')::uuid;
      update vf_records set data=data||jsonb_build_object('points',n) where id=row1.id;
    end if;
 elsif a='sale' and sell then
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    if exists(select 1 from products p join (select (z->>'id')::uuid pid2,sum((z->>'units')::numeric) units from jsonb_array_elements(quote1->'lines') z group by 1) l on p.id=l.pid2 where p.company_id=c and p.stock<l.units) then raise exception 'Stock insuficiente'; end if;
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if (row1.data->>'customer')::uuid is distinct from customer or not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al cliente o al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:=coalesce(nullif(trim(b->>'client'),''),'Cliente');
    if customer is not null then
      select data->>'name',(data->>'points')::numeric into strict txt,n from vf_records where tenant=c and kind='customer' and id=customer for update;
      if b->>'redeem'='true' then
        if n<100 then raise exception 'Saldo de puntos insuficiente'; end if;
        paid:=paid+10;
      end if;
      update vf_records set data=data||jsonb_build_object('points',n+floor(val/10)-case when b->>'redeem'='true' then 100 else 0 end) where id=customer;
    end if;
    if paid>val then raise exception 'Los adelantos y puntos superan el total'; end if;
    voucher:=nullif(trim(b->>'voucher'),'')::uuid;
    if voucher is not null then
      select (data->>'balance')::numeric into strict bal from vf_records where tenant=c and kind='voucher' and state='active' and id=voucher for update;
      if bal is distinct from (b->>'voucherBalance')::numeric then raise exception 'Vuelve a verificar el vale'; end if;
      n:=least(bal,val-paid);
      paid:=paid+n;
      update vf_records set data=data||jsonb_build_object('balance',bal-n),state=case when bal=n then 'used' else 'active' end where id=voucher;
    end if;
    split:=b->'split';
    if jsonb_typeof(split) is distinct from 'object' then raise exception 'Faltan medios de pago'; end if;
    cash:=0;
    for key1,x in select * from jsonb_each(split) loop
      n:=x::text::numeric;
      if key1 not in ('Efectivo','Transferencia','Tarjeta','Yape','Plin') or n<=0 or n<>round(n,2) or n>val then raise exception 'Pago inválido'; end if;
      cash:=cash+n;
      insert into vf_records(tenant,actor,kind,data) values(c,u,'flow',jsonb_build_object('shift',sid,'type','Venta','amount',n,'method',key1,'note',txt,'ticket',p_request));
    end loop;
    if cash+paid<>val then raise exception 'El pago no cuadra. Importe pendiente de cobro: %',val-paid; end if;
    if paid>0 then split:=split||jsonb_build_object('Saldo aplicado',paid); end if;
    select case when count(*)>1 then 'Mixto' else min(m) end into method from jsonb_object_keys(split) m;
    txids:=record_sale(c,quote1->'lines',nm,txt,method,dt,null);
    for line in select * from jsonb_array_elements(quote1->'lines') loop
      update transactions set gross_amount=total,total=(line->>'total')::numeric,discount_amount=(line->>'discount')::numeric,
        unit_price=round((line->>'total')::numeric/transactions.qty,2),ticket_id=p_request,payment_split=split,
        promotion_name=quote1->>'promo',note=case when (line->>'discount')::numeric>0 then 'Descuento '||(quote1->>'promo')||' S/ '||(line->>'discount') else '' end
      where company_id=c and id=(txids->>i)::uuid and total=(line->>'gross')::numeric and transactions.qty=(line->>'units')::numeric;
      if not found then raise exception 'Precio o presentación desactualizados'; end if;
      i:=i+1;
    end loop;
    perform assign_receipt_number(c,'transaction',array(select jsonb_array_elements_text(txids)::uuid),nm);
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('customer',customer,'total',val,'points',floor(val/10),'voucher',voucher,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $$;
revoke all on function public.vf_ops(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.vf_ops(uuid,text,jsonb,uuid) to authenticated;
commit;
