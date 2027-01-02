-- Conservar las reglas de venta, caja e idempotencia de la instalación activa.
do $migration$
declare
 v text:=pg_get_functiondef('public.vf_ops(uuid,text,jsonb,uuid)'::regprocedure);
 r text:=pg_get_functiondef('public.record_customer_return(uuid,uuid,numeric,boolean,text,text,text,date,text,uuid)'::regprocedure);
begin
 if strpos(v,'/* vf0080 */')=0 then
   v:=replace(v,$old$promotion_name=quote1->>'promo',$old$,
    $new$/* vf0080 */ promotion_name=case when (line->>'discount')::numeric>0 then nullif(quote1->>'promo','') end,$new$);
   if strpos(v,'/* vf0080 */')=0 then raise exception 'Revisa la versión de vf_ops antes de aplicar 0080'; end if;
   execute v;
 end if;
 if strpos(r,'/* vf0080 */')=0 then
   r:=replace(r,'coalesce(p_client_date, current_date)', $new$coalesce(p_client_date,(now() at time zone 'America/Lima')::date)$new$);
   r:=replace(r,$old$coalesce(p_client_time, to_char(now(),'HH24:MI'))$old$,
     $new$/* vf0080 */ coalesce(nullif(btrim(p_client_time),''),to_char(now() at time zone 'America/Lima','HH24:MI'))$new$);
   if strpos(r,'/* vf0080 */')=0 or strpos(r,$date$(now() at time zone 'America/Lima')::date$date$)=0 then
     raise exception 'Revisa la versión de record_customer_return antes de aplicar 0080';
   end if;
   execute r;
 end if;
end $migration$;

-- La promoción pertenece a las líneas bonificadas. Una reserva sigue vinculada al ticket.
create or replace view public.vf_read_transactions with (security_invoker=true,security_barrier=true) as
 select b.id,b.company_id,b.type,b.target,b.date,b.time,b.product,b.sku,b.description,b.qty,b.supplier,b.client,
 b.created_by,b.pack_mode,b.pack_qty,b.pack_name,b.base_unit_name,b.location_id,b.location_name,b.created_at,
 b.payment_method,b.supplier_id,b.lot_id,b.product_id,b.returned_qty,b.ref_transaction_id,b.extra_cost_type,
 case when f.discount_amount>0 then b.promotion_name end as promotion_name,b.ticket_id,
 f.unit_cost,f.unit_price,f.total,f.note,f.extra_cost,f.gross_amount,f.discount_amount,f.payment_split,
 flags.is_reservation,coalesce(f.discount_amount>0 and flags.has_promotion,false) as has_promotion
 from public.transactions b
 left join lateral (select * from vf_costos_internos.transactions c
  where c.company_id=b.company_id and c.id=b.id offset 0) f on true
 left join lateral (select x.is_reservation,x.has_promotion from vf_costos_internos.ticket_flags x
  where b.type='venta' and x.tenant=b.company_id and x.id=b.ticket_id offset 0) flags on true
 where b.company_id=(select public.my_company_id()) and (select public.is_subscription_active(public.my_company_id()))
 order by b.created_at desc,b.id;
notify pgrst,'reload schema';
