begin;
reset role;
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001'; p uuid:='a1000000-0000-0000-0000-000000000001';
 b jsonb:=jsonb_build_object('product',p,'name','Ana Ruiz','phone','987654321','due',current_date+3,'qty',1);
 h jsonb; r jsonb;
begin
 perform set_config('request.jwt.claim.sub',c::text,true);
 update vf_records set state='paused' where tenant=c and kind='promo';
 update products set price=0 where id=p;
 begin
   perform vf_ops(c,'reserve',b,gen_random_uuid());
   assert false;
 exception when raise_exception then assert sqlerrm like '%precio%'; end;
 update products set price=95,presentations='[{"id":"uni","name":"Unidad","price":80,"multiplier":1}]' where id=p;
 perform caja_operar(c,'abrir',null,0,'',gen_random_uuid());
 begin
   perform vf_ops(c,'reserve',b||'{"amount":95}',gen_random_uuid());
   assert false;
 exception when raise_exception then assert sqlerrm like '%adelanto%'; end;
 h:=vf_ops(c,'reserve',b||'{"amount":80}',gen_random_uuid());
 update products set presentations='[{"id":"uni","name":"Unidad","price":65,"multiplier":1}]' where id=p;
 r:=vf_ops(c,'read','{"scope":"hold_totals"}');
 assert (r->'totals'->>(p::text||':1'))::numeric=65;
 r:=vf_ops(c,'refund_excess',h||'{"amount":15}',gen_random_uuid());
 assert (r->>'paid')::numeric=65;
 perform vf_ops(c,'cancel',h,gen_random_uuid());
 assert not exists(select from jsonb_array_elements(vf_ops(c,'read')->'records') x where x->>'id'=h->>'id');
end $$;
rollback;
