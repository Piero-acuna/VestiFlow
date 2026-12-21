begin;
update products set stock=2 where id='a1000000-0000-0000-0000-000000000001';
update vf_records set state='active', data=data||'{"mode":"percent","value":5,"qty":1,"start":"2020-01-01","end":"2099-01-01"}'::jsonb where kind='promo';
update products set price=95 where id='a1000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); p uuid:='a1000000-0000-0000-0000-000000000001';
 b jsonb:=jsonb_build_object('product',p,'name','Prueba local','phone','987654321','due',current_date+3,'qty',1,'amount',31);
 k uuid:=gen_random_uuid(); camp uuid; r jsonb; sid uuid; h uuid; sale jsonb; q jsonb;
begin
 sid:=(caja_operar(c,'abrir',null,0,'',gen_random_uuid())->>'id')::uuid;
 r:=vf_ops(c,'reserve',b,gen_random_uuid()); h:=(r->>'id')::uuid;
 sale:=jsonb_build_object('id',h,'turno',sid,'cart',jsonb_build_array(jsonb_build_object('id',p,'qty',1)));
 q:=vf_ops(c,'quote',sale); assert (q->>'total')::numeric=90.25;
 assert (vf_ops(c,'read')->'held'->>p::text)::numeric=1;
 begin perform vf_ops(c,'reserve',b||'{"amount":95}'::jsonb,gen_random_uuid()); assert false;
 exception when others then assert sqlerrm like 'El adelanto supera%'; end;
 begin perform vf_ops(c,'deposit',jsonb_build_object('id',h,'amount',64),gen_random_uuid()); assert false;
 exception when others then assert sqlerrm like 'El adelanto supera%'; end;
 begin perform vf_ops(c,'quote',jsonb_build_object('checkout',true,'cart',jsonb_build_array(jsonb_build_object('id',p,'qty',2)))); assert false;
 exception when others then assert sqlerrm like 'Stock disponible%'; end;
 perform vf_ops(c,'quote',sale||'{"checkout":true}'::jsonb);
 -- El cliente completa su adelanto antes de una nueva promoción.
 camp:=(q->>'campaign')::uuid;
 perform vf_ops(c,'toggle',jsonb_build_object('id',camp),gen_random_uuid());
 perform vf_ops(c,'deposit',jsonb_build_object('id',h,'amount',64),gen_random_uuid());
 perform vf_ops(c,'toggle',jsonb_build_object('id',camp),gen_random_uuid());
 begin perform vf_ops(c,'refund_excess',jsonb_build_object('id',h,'amount',5),gen_random_uuid()); assert false;
 exception when others then assert sqlerrm like 'El exceso cambió%'; end;
 for i in 1..2 loop
   r:=vf_ops(c,'refund_excess',jsonb_build_object('id',h,'amount',4.75),k);
   assert (r->>'paid')::numeric=90.25;
 end loop;
 perform vf_ops(c,'sale',sale||jsonb_build_object('quote',q,'split','{}'::jsonb),gen_random_uuid());
 r:=caja_operar(c,'cerrar',sid,90.25,'',gen_random_uuid());
 assert (r->>'retiros')::numeric=4.75 and (r->>'diferencia')::numeric=0;
 assert (r->>'anticipos')::numeric=95 and (r->>'reembolsos')::numeric=4.75;
 assert (select stock from products where id=p)=1;
 raise notice 'OK reserva con promoción, devolución única, liquidación y arqueo';
end $$;
rollback;
