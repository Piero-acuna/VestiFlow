begin;
reset role;
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001'; u uuid; n int; base timestamptz; price int; tier text;
begin
 select trial_ends_at into base from subscriptions where company_id=c;
 assert base>(now()+interval '9 days 23 hours') and base<=now()+interval '10 days';
 perform apply_subscription_payment(c,'culqi','early',4900,'PEN',30);
 assert vf_tier(c)='max' and vf_has_sunat(c);
 assert (select (periods->0->>'at')::timestamptz=base from subscriptions where company_id=c);
 foreach price in array array[7400,9900,12400,14900,4900] loop
  update subscriptions set periods='[]',paid_until=now()-interval '1 hour',trial_ends_at=now()-interval '1 day' where company_id=c;
  perform apply_subscription_payment(c,'culqi','plan_'||price,price,'PEN',30);
  tier:=case when price<9900 then 'start' when price<14900 then 'pro' else 'max' end;
  assert vf_tier(c)=tier;
  assert vf_has_sunat(c)=(price in (7400,12400,14900));
  assert vf_seats(c)=(case tier when 'start' then 2 when 'pro' then 5 else 10 end);
 end loop;
 perform apply_subscription_payment(c,'culqi','future',14900,'PEN',30);
 assert vf_tier(c)='start' and not vf_has_sunat(c);
 assert (select jsonb_array_length(periods)=2 and (periods->1->>'at')::timestamptz=now()+interval '30 days' from subscriptions where company_id=c);
 assert t_val(c,'select public.vf_advanced('''||c||''')::text')='false';
 assert t_val(c,'select count(*)::text from public.warehouse_locations')='0';
 assert t_val(c,'select count(*)::text from public.suppliers')='0';
 assert t_try(c,'select public.vf_ops('''||c||''',''reserve'')') like '%Pro%';
 assert t_try(c,'select public.vf_ops('''||c||''',''promo'')') like '%Pro%';
 assert t_try(c,'select public.caja_operar('''||c||''',''historial'')') like 'RECHAZADO%';
 assert t_try(c,'select public.caja_operar('''||c||''',''estado'')')='OK';
 assert t_try(c,'select public.vf_ops('''||c||''',''read'')')='OK';
 assert t_try(c,format('select public.record_garment_purchase(%L,null,null,''almacen'',null,null,1,1,null,null,null)',c)) like '%Pro o Max%';
 u:=gen_random_uuid();
 insert into auth.users(id,email) values(u,'testcap@example.org');
 begin
 insert into users(id,company_id,name,email,role,active) values(u,c,'Test','testcap@example.org','empleado',true);
 assert false;
 exception when raise_exception then assert sqlerrm like '%límite de usuarios%';end;
 select count(*) into n from products where company_id=c;
 insert into products(company_id,name,sku,price,cost,stock,min_stock)
 select c,'Variante '||i,'CAP-'||i,5,0,0,0 from generate_series(1,1000-n) i;
 begin
 insert into products(company_id,name,sku,price,cost,stock,min_stock) values(c,'Exceso','CAP-X',5,0,0,0);
 assert false;
 exception when raise_exception then assert sqlerrm like '%1,000 variantes%';end;
 raise notice 'Planes OK. Prueba, programación, límites, permisos y adicional SUNAT.';
end $$;
rollback;
