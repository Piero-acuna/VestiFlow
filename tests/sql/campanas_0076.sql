begin;
set local role authenticated;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); j uuid; req uuid:=gen_random_uuid(); b jsonb; res jsonb;
begin
 select (x->>'id')::uuid into strict j from jsonb_array_elements(vf_ops(c,'read')->'records') x
 where x->>'kind'='promo' and x->'data'->>'name'='Oferta';
 b:=jsonb_build_object('id',j);
 perform set_config('request.jwt.claim.sub','eeeeeeee-0000-0000-0000-000000000002',true);
 begin perform vf_ops(c,'remove_promo',b,req);assert false;exception when raise_exception then null;end;
 perform set_config('request.jwt.claim.sub',c::text,true);
 res:=vf_ops(c,'remove_promo',b,req);
 assert res->>'removed'='true';
 assert vf_ops(c,'remove_promo',b,req)=res;
 assert not exists(select from jsonb_array_elements(vf_ops(c,'read')->'records') x where x->>'id'=j::text);
 begin perform vf_ops(c,'toggle',b,gen_random_uuid());assert false;exception when raise_exception then null;end;
 assert exists(select from vf_read_transactions where type='venta' and is_reservation and has_promotion and promotion_name='Oferta' and total=50);
 raise notice '0076 OK eliminación por dueño, historial y reintento';
end $$;
rollback;
