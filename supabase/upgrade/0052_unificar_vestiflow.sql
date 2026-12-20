begin;
-- Transición de VestiFlow para la instalación con dos cajas. Ejecutar una sola vez, en una transacción.
set local lock_timeout='5s';
set local search_path=public,pg_catalog;
do $gate$
begin
 if to_regclass('public.caja_turnos') is null or to_regclass('public.vf_records') is null
 or to_regprocedure('public.record_sale(uuid,jsonb,text,text,text,date,uuid)') is null
 or to_regprocedure('public.record_sale(uuid,jsonb,text,text,text,date)') is null
 or to_regnamespace('vf_respaldo_0052') is not null then
   raise exception 'La instalación no corresponde al origen de esta transición.';
 end if;
end $gate$;
lock table public.transactions,public.vf_records,public.vf_log,public.caja_turnos,public.caja_movimientos in share row exclusive mode;
do $gate$
begin
 if exists(select 1 from public.caja_turnos where cierre is null)
 or exists(select 1 from public.vf_records where kind not in ('promo','shift') or kind='shift' and (state<>'active' or data->>'opening' is null))
 or exists(select 1 from public.transactions t join public.vf_records v on t.company_id=v.tenant and t.created_at>=v.created where v.kind='shift')
 or exists(select 1 from public.vf_records v join public.caja_turnos c using(id))
 or exists(select 1 from public.caja_movimientos)
 then raise exception 'Cambió el estado de caja. Conciliar antes de continuar.'; end if;
end $gate$;

create schema vf_respaldo_0052;
revoke all on schema vf_respaldo_0052 from public,anon,authenticated,service_role;
create table vf_respaldo_0052.permisos_tablas as
 select relname,relacl::text permisos from pg_class where relnamespace='public'::regnamespace and relkind='r';
create table vf_respaldo_0052.funciones as
 select oid::regprocedure::text firma,pg_get_functiondef(oid) ddl,proacl::text permisos from pg_proc
 where pronamespace='public'::regnamespace and proname in ('record_sale','vf_ops','vf_price','caja_operar','vf_stock_event','caja_asignar_venta','get_einvoice_public');
create table vf_respaldo_0052.disparadores as
 select tgname,pg_get_triggerdef(oid) ddl from pg_trigger
 where tgrelid='public.transactions'::regclass and not tgisinternal;
do $snap$
declare t text; dif boolean;
begin
 for t in select tablename from pg_tables where schemaname='public' order by tablename loop
   execute format('lock table public.%I in share mode',t);
   execute format('create table vf_respaldo_0052.%I as table public.%I',t,t);
   execute format('select exists((select to_jsonb(v) from public.%1$I v except all select to_jsonb(b) from vf_respaldo_0052.%1$I b) union all (select to_jsonb(b) from vf_respaldo_0052.%1$I b except all select to_jsonb(v) from public.%1$I v))',t) into dif;
   if dif then raise exception 'Fallo de respaldo en %',t; end if;
 end loop;
end $snap$;
revoke all on all tables in schema vf_respaldo_0052 from public,anon,authenticated,service_role;
do $verify$
begin
 if has_schema_privilege('anon','vf_respaldo_0052','usage') or has_schema_privilege('authenticated','vf_respaldo_0052','usage') then raise exception 'Respaldo no privado'; end if;
end $verify$;
-- La interfaz no necesita vaciar tablas.
revoke truncate on all tables in schema public from anon, authenticated;
alter table public.invoice_counters validate constraint invoice_counters_value_nonneg;
-- Desconectar solo los disparadores obsoletos. Conservar las definiciones anteriores.
drop trigger caja_venta on public.transactions;
drop trigger vf_stock_event on public.transactions;
revoke all on function public.record_sale(uuid,jsonb,text,text,text,date) from public, anon, authenticated, service_role;
alter function public.record_sale(uuid,jsonb,text,text,text,date) set schema vf_respaldo_0052;
revoke all on function public.record_sale(uuid,jsonb,text,text,text,date,uuid),public.vf_price(uuid,jsonb),public.get_einvoice_public(uuid),public.caja_asignar_venta(),public.vf_stock_event() from public,anon,authenticated;
revoke select on public.electronic_documents from public,anon,authenticated;
-- Mantener la identidad del turno y los datos de apertura. No crear cobros por el fondo.
update public.vf_records set kind='turno',data=data||jsonb_build_object(
 'inicial',(data->>'opening')::numeric,'nombre',data->>'seller','apertura',created,'origen','shift')
 where kind='shift' and state='active';
insert into public.vf_records(id,tenant,actor,kind,state,created,data)
 select id,empresa,cajero,'turno','closed',apertura,(to_jsonb(c)-'empresa'-'cajero')||jsonb_build_object('origen','caja_turnos')
 from public.caja_turnos c where cierre is not null;
create unique index vf_turno_abierto on public.vf_records(tenant,actor) where kind='turno' and state='active';
create index vf_cobro_turno on public.vf_records(tenant,(data->>'turno')) where kind='cobro';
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
create or replace function public.caja_operar(p_empresa uuid,p_accion text,p_turno uuid default null,p_monto numeric default null,
 p_motivo text default '',p_solicitud uuid default null,p_pagina integer default 0)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 c uuid:=p_empresa; u uuid:=auth.uid(); a text:=p_accion; owner_ok boolean:=coalesce(is_owner(c),false);
 t vf_records; prev vf_log; r jsonb; d jsonb; expected numeric; name1 text;
 payload jsonb:=jsonb_build_object('id',p_turno,'amount',p_monto,'reason',p_motivo);
begin
 if u is null or is_same_company(c) is not true or is_subscription_active(c) is not true or has_perm(c,'registrar_ventas') is not true then raise exception 'Sin permiso de caja'; end if;
 if a='estado' then
  select id into p_turno from vf_records where tenant=c and actor=u and kind='turno' and state='active';
  return jsonb_build_object('id',p_turno);
 end if;
 if a in ('historial','abiertos') then
  if not owner_ok then raise exception 'Solo el titular puede consultar otras cajas'; end if;
  select coalesce(jsonb_agg(h.item order by h.fecha desc,h.id),'[]') into r from (
   select data||jsonb_build_object('id',id) item,coalesce((data->>'cierre')::timestamptz,created) fecha,id
   from vf_records where tenant=c and kind='turno' and
    ((a='abiertos' and actor<>u and state='active') or (a='historial' and state='closed'))
   order by fecha desc,id limit 20 offset greatest(0,p_pagina::bigint)*20
  ) h;
  return r;
 end if;
 if p_solicitud is null or a is null or a not in ('abrir','cerrar','ingreso','retiro') or p_monto is null or p_monto not between 0 and 999999999999.99 or p_monto<>round(p_monto,2) then raise exception 'Operación o monto inválido'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vf:'||c,0));
 select * into prev from vf_log where tenant=c and request=p_solicitud;
 if found then
  if prev.actor<>u or prev.action<>'caja_'||a or prev.payload<>payload then raise exception 'La solicitud ya se usó con otros datos'; end if;
  return prev.result;
 end if;
 if a='abrir' then
  select name into strict name1 from users where id=u and company_id=c;
  if exists(select 1 from vf_records where tenant=c and actor=u and kind='turno' and state='active') then raise exception 'Ya tienes un turno abierto'; end if;
  insert into vf_records(tenant,kind,actor,data) values(c,'turno',u,jsonb_build_object('nombre',name1,'inicial',p_monto,'apertura',clock_timestamp())) returning id into p_turno;
  r:=jsonb_build_object('id',p_turno);
 else
  select * into t from vf_records where tenant=c and id=p_turno and kind='turno' and state='active' for update;
  if not found or (t.actor<>u and not (a='cerrar' and owner_ok)) then raise exception 'Turno cerrado o no disponible'; end if;
  if a='cerrar' then
   select jsonb_build_object('efectivo',coalesce(sum((data->>'Efectivo')::numeric),0),
    'digital',coalesce(sum((data->>'Yape')::numeric),0)+coalesce(sum((data->>'Plin')::numeric),0),
    'transferencia',coalesce(sum((data->>'Transferencia')::numeric),0),
    'tarjeta',coalesce(sum((data->>'Tarjeta')::numeric),0),
    'ingresos',coalesce(sum((data->>'ingreso')::numeric),0),
    'retiros',coalesce(sum((data->>'retiro')::numeric),0))
   into d from vf_records where tenant=c and kind='cobro' and data->>'turno'=p_turno::text;
   expected:=(t.data->>'inicial')::numeric+(d->>'efectivo')::numeric+(d->>'ingresos')::numeric-(d->>'retiros')::numeric;
   r:=t.data||d||jsonb_build_object('id',p_turno,'cierre',clock_timestamp(),'cerrado_por',u,'declarado',p_monto,'esperado',expected,'diferencia',p_monto-expected);
   update vf_records set state='closed',data=r where id=t.id;
  else
   if p_monto<=0 or length(trim(coalesce(p_motivo,''))) not between 1 and 180 then raise exception 'Indica monto y motivo'; end if;
   insert into vf_records(tenant,actor,kind,data) values(c,u,'cobro',jsonb_build_object('turno',p_turno,a,p_monto,'motivo',p_motivo));
   r:=jsonb_build_object('id',p_turno);
  end if;
 end if;
 insert into vf_log(tenant,request,actor,action,payload,result) values(c,p_solicitud,u,'caja_'||a,payload,r);
 return r;
end $$;
revoke all on function public.caja_operar(uuid,text,uuid,numeric,text,uuid,integer) from public,anon;
grant execute on function public.caja_operar(uuid,text,uuid,numeric,text,uuid,integer) to authenticated;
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
 txids jsonb; i int:=0; pid uuid; qty numeric; val numeric; txt text; voucher uuid; cash numeric; exp numeric; expected jsonb;
begin
 if u is null or c is null or is_same_company(c) is not true or not is_subscription_active(c) then raise exception 'Empresa o suscripción no disponible'; end if;
 select name into nm from users where id=u and company_id=c;

 if a is null or a not in ('read','admin','grant','voucher','quote','promo','toggle','reserve','deposit','cancel','sale','return')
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

   return jsonb_build_object('admin',adm,'uid',u,'owner',own,'canReserve',sell,'records',(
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
 if a in ('sale','return','deposit','cancel') or (a='reserve' and amt>0) then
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
    insert into vf_records(tenant,actor,kind,data) values(c,u,a,b||jsonb_build_object('code',upper(trim(coalesce(b->>'code','')))));
 elsif a='toggle' and own then
    update vf_records set state=case when state='active' then 'paused' else 'active' end where id=rid and tenant=c and kind='promo';
    if not found then raise exception 'Promoción inválida'; end if;
 elsif a in ('reserve','deposit','cancel') and not sell then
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
    if amt>round(val*qty,2) then raise exception 'El adelanto supera el total de la reserva'; end if;
    insert into vf_records(tenant,actor,kind,data) values(c,u,'hold',
      jsonb_build_object('reference',txt,'phone',key1,'product',pid,'qty',qty,'due',(b->>'due')::date,'paid',amt))
      returning id into rid;
    outp:=jsonb_build_object('id',rid,'paid',amt);
    if amt>0 then
      movement:=jsonb_build_object('ingreso',amt,'reserva',rid);
    end if;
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
    txt:=case when rid is not null and row1.data ? 'phone' then row1.data->>'reference' else 'Venta directa' end;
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
    insert into vf_records(id,tenant,actor,kind,data) values(p_request,c,u,'ticket',outp||jsonb_build_object('total',val,'voucher',voucher,'hold',rid));
 else raise exception 'Acción no autorizada';
 end if;
 if a='sale' then movement:=split-'Saldo aplicado';
 elsif a='return' and method<>'Vale' then
    if method not in ('Efectivo','Transferencia','Yape','Plin','Tarjeta') then raise exception 'Medio de devolución inválido'; end if;
    movement:=jsonb_build_object(method,-(outp->>'refund')::numeric);
 elsif a in ('deposit','cancel') and amt<>0 then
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
do $verify$
begin
 if exists(select 1 from vf_respaldo_0052.vf_records b left join public.vf_records v on v.id=b.id
   where v.id is null or v.tenant<>b.tenant or v.actor<>b.actor or v.state<>b.state or not (v.data @> b.data)
    or (b.kind='shift' and (v.kind<>'turno' or (v.data->>'inicial')::numeric is distinct from (b.data->>'opening')::numeric)))
 or exists(select 1 from public.caja_turnos c left join public.vf_records v on v.id=c.id
    where v.id is null or v.state<>'closed' or (v.data->>'diferencia')::numeric is distinct from c.diferencia)
 then raise exception 'No cuadran los turnos'; end if;
end $verify$;
notify pgrst,'reload schema';
commit;
