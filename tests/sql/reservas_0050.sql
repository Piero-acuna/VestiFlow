begin;
set local role authenticated;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); k uuid:=gen_random_uuid(); p uuid:='a1000000-0000-0000-0000-000000000001';
 b jsonb:=jsonb_build_object('product',p,'name','Ana Ruiz','phone','+51 987 654 321','due',current_date+3,'qty',1,'amount',15.50);
 r jsonb; sid uuid; h uuid; sale jsonb; bad jsonb; failed boolean;
begin
 begin
  perform vf_ops(c,'reserve',b,k);
  assert false;
 exception when others then assert sqlerrm like 'Abre un turno%'; end;
 r:=vf_ops(c,'reserve',b||'{"amount":0}'::jsonb,gen_random_uuid());
 assert r->>'paid'='0';
 perform vf_ops(c,'cancel',jsonb_build_object('id',r->'id'),gen_random_uuid());
 sid:=(caja_operar(c,'abrir',null,0,'',gen_random_uuid())->>'id')::uuid;
 for bad in select value from jsonb_array_elements('[{"phone":"abc"},{"name":" "},{"amount":51},{"amount":-1},{"amount":0.001}]') loop
  failed:=false;
  begin perform vf_ops(c,'reserve',b||bad,gen_random_uuid()); exception when others then failed:=true; end;
  assert failed;
 end loop;
 r:=vf_ops(c,'reserve',b,k);
 assert r=vf_ops(c,'reserve',b,k);
 h:=(r->>'id')::uuid;
 assert (select count(*) from jsonb_array_elements(vf_ops(c,'read')->'records') z where z->>'kind'='hold' and z->>'state'='active')=1;
 assert (select z->'data'->>'phone' from jsonb_array_elements(vf_ops(c,'read')->'records') z where z->>'id'=h::text)='+51987654321';
 perform vf_ops(c,'deposit',jsonb_build_object('id',h,'amount',4.50),gen_random_uuid());
 perform vf_ops(c,'cancel',jsonb_build_object('id',h),gen_random_uuid());
 r:=vf_ops(c,'reserve',b,gen_random_uuid());
 sale:=jsonb_build_object('id',r->'id','turno',sid,'cart',jsonb_build_array(jsonb_build_object('id',p,'qty',1)));
 sale:=sale||jsonb_build_object('quote',vf_ops(c,'quote',sale),'split','{"Efectivo":34.50}'::jsonb);
 r:=vf_ops(c,'sale',sale,gen_random_uuid());
 assert r->>'client'='Ana Ruiz';
 r:=caja_operar(c,'cerrar',sid,50,'',gen_random_uuid());
 assert (r->>'ingresos')::numeric=35.50 and (r->>'retiros')::numeric=20 and (r->>'diferencia')::numeric=0;
 raise notice 'OK adelanto, reintento, anulación, venta y arqueo';
end $$;
rollback;
