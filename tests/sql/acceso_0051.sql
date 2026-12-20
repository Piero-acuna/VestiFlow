begin;
update products set price=95 where id='a1000000-0000-0000-0000-000000000001';
update users set permissions='{"ver_inventario":true}' where id='eeeeeeee-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub='eeeeeeee-0000-0000-0000-000000000002';
do $$
declare
 c uuid:='aaaaaaaa-0000-0000-0000-000000000001';
 b jsonb:=jsonb_build_object('product','a1000000-0000-0000-0000-000000000001','name','Prueba','phone','12345678','due',current_date+2,'qty',1,'amount',31);
 r jsonb; k uuid:=gen_random_uuid(); sid uuid;
begin
 begin perform vf_ops(c,'reserve',b,k); assert false;
 exception when others then assert sqlerrm like '%Registrar ventas%'; end;
 perform set_config('request.jwt.claim.sub',c::text,true);
 begin perform vf_ops(c,'reserve',b,k); assert false;
 exception when others then assert sqlerrm like 'Abre un turno%'; end;
 sid:=(caja_operar(c,'abrir',null,0,'',gen_random_uuid())->>'id')::uuid;
 r:=vf_ops(c,'reserve',b,k);
 assert vf_ops(c,'reserve',b,k)=r;
 assert (r->>'paid')::numeric=31;
 assert (caja_operar(c,'cerrar',sid,31,'',gen_random_uuid())->>'diferencia')::numeric=0;
 raise notice 'Saldo %',95-(r->>'paid')::numeric;
end $$;
rollback;
