begin;
reset role;
do $$
declare c uuid:='aaaaaaaa-0000-0000-0000-000000000001'; p uuid:='a1000000-0000-0000-0000-000000000001';
 b jsonb; q jsonb; n int; mode text; block_size int;
begin
 perform set_config('request.jwt.claim.sub',c::text,true);
 foreach mode in array array['2x1','3x2'] loop
   update vf_records set state='paused' where tenant=c and kind='promo';
   block_size:=case when mode='2x1' then 2 else 3 end;
   b:=jsonb_build_object('name','Oferta','mode',mode,'qty',block_size,'value',1,'minimum','0','start','2020-01-01','end','2099-12-31','category','','product','','brand','','size','','color','');
   perform vf_ops(c,'promo',b,gen_random_uuid());
   for n in 1..6 loop
     q:=vf_ops(c,'quote',jsonb_build_object('cart',jsonb_build_array(jsonb_build_object('id',p,'qty',n))));
     assert (q->>'total')::numeric=50*(n-n/block_size),q::text;
   end loop;
   update vf_records set data=data||'{"idle":"1"}'::jsonb where tenant=c and kind='promo' and state='active';
   q:=vf_ops(c,'quote',jsonb_build_object('cart',jsonb_build_array(jsonb_build_object('id',p,'qty',block_size))));
   assert (q->>'discount')::numeric=0;
 end loop;
 raise notice '2x1 y 3x2 comprobados de 1 a 6 unidades, incluido filtro de antigüedad';
end $$;
rollback;
