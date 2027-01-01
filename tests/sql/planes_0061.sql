begin;
reset role;
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001'; u uuid; n int; base timestamptz; price int; tier text;
begin
 select trial_ends_at into base from subscriptions where company_id=c;
 assert base>(now()+interval '6 days 23 hours') and base<=now()+interval '7 days';
 perform apply_subscription_payment(c,'culqi','early',4900,'PEN',30);
 assert vf_tier(c)='max' and vf_has_sunat(c);
 assert (select (periods->0->>'at')::timestamptz=base from subscriptions where company_id=c);
 foreach price in array array[5990,8980,11990,14980,18990,7400,9900,12400,14900,4900] loop
  update subscriptions set periods='[]',paid_until=now()-interval '1 hour',trial_ends_at=now()-interval '1 day' where company_id=c;
  perform apply_subscription_payment(c,'culqi','plan_'||price,price,'PEN',30);
  tier:=case when price in (4900,7400,5990,8980) then 'start' when price in (9900,12400,11990,14980) then 'pro' else 'max' end;
  assert vf_tier(c)=tier;
  assert vf_has_sunat(c)=(price in (7400,12400,14900,8980,14980,18990));
  assert vf_seats(c)=(case tier when 'start' then 2 when 'pro' then 4 else 10 end);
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
 select c,'Variante '||i,'CAP-'||i,5,0,0,0 from generate_series(1,200-n) i;
 begin
 insert into products(company_id,name,sku,price,cost,stock,min_stock) values(c,'Exceso','CAP-X',5,0,0,0);
 assert false;
 exception when raise_exception then assert sqlerrm like '%200 variantes%';end;
 update subscriptions set periods=jsonb_build_array(jsonb_build_object('tier','pro','at',now()-interval '1 day')) where company_id=c;
 assert vf_seats(c)=4;
 for i in 3..5 loop
   u:=gen_random_uuid();
   insert into auth.users(id,email) values(u,'pro'||i||'@example.org');
   begin
    insert into users(id,company_id,name,email,role,active) values(u,c,'Pro','pro'||i||'@example.org','empleado',true);
    assert i<=4;
   exception when raise_exception then assert i=5 and sqlerrm like '%límite de usuarios%';end;
 end loop;
 assert (select count(*) from users where company_id=c and active)=4;
 select count(*) into n from warehouse_products where company_id=c;
 insert into products(company_id,name,sku,price,cost,stock,min_stock)
 select c,'Variante Pro '||i,'PRO-'||i,5,0,0,0 from generate_series(1,200-n) i;
 insert into warehouse_products(company_id,name,sku) values(c,'Compartida','PRO-1');
 begin
 insert into products(company_id,name,sku,price,cost,stock,min_stock) values(c,'Exceso','PRO-X',5,0,0,0);
 assert false;
 exception when raise_exception then assert sqlerrm like '%400 variantes%';end;
 begin
 update warehouse_products set sku='UNICA' where company_id=c and sku='PRO-1';
 assert false;
 exception when raise_exception then assert sqlerrm like '%400 variantes%';end;
 raise notice 'Planes OK. Prueba, programación, límites, permisos y adicional SUNAT.';
end $$;
rollback;
