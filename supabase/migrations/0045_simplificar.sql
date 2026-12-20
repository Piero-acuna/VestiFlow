-- VestiFlow 2.6. Aplicar una vez después de 0044.
begin;
drop trigger vf_stock_event on public.transactions;
drop function public.vf_stock_event();
revoke execute on function public.assign_receipt_number(uuid,text,uuid[],text), public.get_einvoice_public(uuid) from authenticated, anon, public;
revoke select on public.electronic_documents from authenticated, anon, public;
-- Las reservas antiguas conservan su referencia, sin exponer la ficha al punto de venta.
update public.vf_records h set data=h.data||jsonb_build_object('reference',coalesce(nullif(trim(c.data->>'name'),''),'Reserva '||left(h.id::text,8)))
from public.vf_records c where h.kind='hold' and c.kind='customer' and c.tenant=h.tenant and h.data->>'customer'=c.id::text;
update public.vf_records set state='paused' where kind='promo' and state='active' and (data->>'birth'='yes' or coalesce(data->>'perCustomer','') not in ('','0'));
create or replace function public.vf_price(c uuid, b jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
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
   if r->>'birth'='yes' or coalesce(r->>'perCustomer','') not in ('','0') then continue; end if;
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
 if val<0 or val>90 or (val>0 and not is_owner(c)) then raise exception 'Descuento superior a tu límite autorizado'; end if;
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
create or replace function public.vf_ops(p_company uuid,p_action text,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_company; a text:=p_action; b jsonb:=p_data; u uuid:=auth.uid();
 own boolean:=coalesce(is_owner(c),false); sell boolean:=coalesce(has_perm(c,'registrar_ventas'),false);
 adm boolean:=exists(select 1 from platform_admins where user_id=u);
 nm text; row1 vf_records; prev vf_log; outp jsonb:='{}'; x jsonb; line jsonb; quote1 jsonb;
 dt date:=(now() at time zone 'America/Lima')::date; d1 date; d2 date;
 rid uuid:=nullif(b->>'id','')::uuid;
 method text:=coalesce(nullif(b->>'method',''),'Efectivo'); note text:=trim(coalesce(b->>'note',''));
 amt numeric:=coalesce(nullif(b->>'amount','')::numeric,0); bal numeric; paid numeric:=0; n numeric; split jsonb; key1 text;
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; voucher uuid; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','voucher','quote','promo','toggle','hold','deposit','cancel','sale','return')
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

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'records',(
    select coalesce(jsonb_agg((to_jsonb(v)-'data')||jsonb_build_object('data',v.data-'customer') order by created desc),'[]') from vf_records v where tenant=c and (
     (kind='promo' and (own or sell) and coalesce(data->>'birth','')<>'yes' and coalesce(data->>'perCustomer','') in ('','0'))
     or (kind='hold' and (own or sell)) or (kind='voucher' and own)
    )));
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
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a='hold' and sell then
    qty:=(b->>'qty')::numeric;pid:=(b->>'product')::uuid;
    select stock into strict n from products where id=pid and company_id=c for update;
    select n-coalesce(sum((data->>'qty')::numeric),0) into bal from vf_records where tenant=c and kind='hold' and data->>'product'=pid::text and state='active';
    if qty is null or qty<1 or qty<>trunc(qty) or qty>bal or coalesce((b->>'due')::date<dt,true)
      or length(trim(coalesce(b->>'reference',''))) not between 2 and 80 then raise exception 'Revisa referencia, cantidad y vencimiento'; end if;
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
 elsif a='return' and has_perm(c,'eliminar_registros') then
    outp:=record_customer_return(c,rid,(b->>'qty')::numeric,coalesce((b->>'restock')::boolean,true),case when method in ('Vale','Plin','Tarjeta') then 'Efectivo' else method end,note,nm,dt,null,null);
    if method in ('Vale','Plin','Tarjeta') then
      voucher:=gen_random_uuid();
      update transactions set payment_method=method where company_id=c and id=(outp->>'transaction_id')::uuid;
      if method='Vale' then
      insert into vf_records(id,tenant,actor,kind,data) values(voucher,c,u,'voucher',jsonb_build_object('balance',outp->'refund','origin',rid));
      outp:=outp||jsonb_build_object('voucher',voucher);
      end if;
    end if;
 elsif a='sale' and sell then
    perform 1 from products where company_id=c and id in(select (e->>'id')::uuid from jsonb_array_elements(b->'cart') e) order by id for update;
    quote1:=vf_price(c,b);
    if quote1 is distinct from b->'quote' then raise exception 'Los precios cambiaron. Vuelve a cotizar.'; end if;
    if exists(select 1 from products p join (select (z->>'id')::uuid pid2,sum((z->>'units')::numeric) units from jsonb_array_elements(quote1->'lines') z group by 1) l on p.id=l.pid2 where p.company_id=c and p.stock<l.units) then raise exception 'Stock insuficiente'; end if;
    val:=(quote1->>'total')::numeric;
    if rid is not null then
      select * into strict row1 from vf_records where id=rid and tenant=c and kind='hold' and state='active' for update;
      if not exists(
        select 1 from jsonb_array_elements(quote1->'lines') z where z->>'id'=row1.data->>'product' and (z->>'units')::numeric>=(row1.data->>'qty')::numeric
      ) then raise exception 'La reserva no corresponde al carrito'; end if;
      paid:=(row1.data->>'paid')::numeric;
      update vf_records set state='completed' where id=rid;
    end if;
    txt:='Venta directa';
    if paid>val then raise exception 'Los adelantos superan el total'; end if;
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
    outp:=jsonb_build_object('campaign',quote1->'campaign','ids',txids,'method',method,'split',split,'client',txt);
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'voucher',voucher,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_request,u,a,b,outp);
 return outp;
end $$;
revoke all on function public.vf_ops(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.vf_ops(uuid,text,jsonb,uuid) to authenticated;
commit;
