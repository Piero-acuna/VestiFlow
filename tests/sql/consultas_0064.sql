-- Ejecutar sobre la base de pruebas inicializada por vf.sql.
begin;
reset role;
set local role service_role;
do $$
begin
 assert public.vf_can_lookup_document('aaaaaaaa-0000-0000-0000-000000000001','eeeeeeee-0000-0000-0000-000000000002');
end $$;
reset role;
do $$
declare
 c uuid:='aaaaaaaa-0000-0000-0000-000000000001';
 b uuid:='bbbbbbbb-0000-0000-0000-000000000003';
 seller uuid:='eeeeeeee-0000-0000-0000-000000000002';
 later_seller uuid:=gen_random_uuid();
 sig text:='public.vf_can_lookup_document(uuid,uuid)';
begin
 assert not has_function_privilege('anon',sig,'execute');
 assert not has_function_privilege('authenticated',sig,'execute');
 assert has_function_privilege('service_role',sig,'execute');
 assert public.vf_can_lookup_document(c,c);
 assert public.vf_can_lookup_document(c,seller);
 assert not public.vf_can_lookup_document(b,seller);
 assert not public.vf_can_lookup_document(c,b);
 assert not public.vf_can_lookup_document(c,null);

 update public.users set active=false where id=seller;
 assert not public.vf_can_lookup_document(c,seller);
 update public.users set active=true, permissions='{"ver_inventario":true}' where id=seller;
 assert not public.vf_can_lookup_document(c,seller);
 update public.users set permissions='{"gestionar_proveedores":true}' where id=seller;
 update public.subscriptions set status='active',paid_until=now()+interval '30 days',
   periods='[{"tier":"pro","at":"2020-01-01","addon":false}]' where company_id=c;
 assert not public.vf_has_sunat(c);
 assert public.vf_can_lookup_document(c,seller);
 insert into auth.users(id,email) values(later_seller,'later@a.example');
 insert into public.users(id,company_id,name,email,role,active,permissions,created_at)
 values(later_seller,c,'Vendedor','later@a.example','empleado',true,'{"registrar_ventas":true}',now()+interval '1 second');
 assert public.vf_can_lookup_document(c,later_seller);
 update public.subscriptions set periods='[{"tier":"start","at":"2020-01-01","addon":false}]' where company_id=c;
 assert public.vf_has_seat(c,seller);
 assert not public.vf_can_lookup_document(c,seller), 'Start no admite proveedor heredado';
 assert not public.vf_has_seat(c,later_seller);
 assert not public.vf_can_lookup_document(c,later_seller), 'Sin cupo aunque tenga permiso de venta';
 assert public.vf_can_lookup_document(c,c);
 update public.users set permissions='{"registrar_ventas":true}' where id=seller;
 assert public.vf_can_lookup_document(c,seller), 'La venta interna no exige SUNAT';
 update auth.users set raw_user_meta_data='{"must_change_password":true}' where id=seller;
 assert not public.vf_can_lookup_document(c,seller);
 update public.subscriptions set paid_until=now()-interval '1 minute' where company_id=c;
 assert not public.vf_can_lookup_document(c,c);
 update public.subscriptions set status='trial',trial_ends_at=now()-interval '1 minute' where company_id=c;
 assert not public.vf_can_lookup_document(c,c);
 raise notice 'OK autorización de consulta DNI/RUC por empresa, perfil, cupo, plan y vigencia';
end $$;
rollback;
