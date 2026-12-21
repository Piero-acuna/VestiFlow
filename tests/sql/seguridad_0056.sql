begin;
set local request.jwt.claim.sub='eeeeeeee-0000-0000-0000-000000000002';
update auth.users set encrypted_password='fixture1',raw_user_meta_data='{"must_change_password":true}' where id=auth.uid();
update auth.users set raw_user_meta_data='{}' where id=auth.uid();
set local role authenticated;
do $$
begin
 assert not public.is_active();
 assert not public.has_perm('aaaaaaaa-0000-0000-0000-000000000001','registrar_ventas');
end $$;
reset role;
update auth.users set encrypted_password='fixture2' where id=auth.uid();
set local role authenticated;
do $$
begin
 assert public.is_active();
 assert public.has_perm('aaaaaaaa-0000-0000-0000-000000000001','registrar_ventas');
 assert not public.has_perm('bbbbbbbb-0000-0000-0000-000000000003','registrar_ventas');
end $$;
reset role;
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001';
begin
 begin perform apply_subscription_payment(c,'culqi','test',8000,'USD',30); assert false;
 exception when invalid_parameter_value then null; end;
 begin perform apply_subscription_payment(c,'culqi','test',100,'PEN',30); assert false;
 exception when invalid_parameter_value then null; end;
 raise notice 'OK clave temporal, permisos, empresa, monto y moneda';
end $$;
rollback;
