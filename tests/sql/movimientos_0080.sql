begin;
set timezone='UTC';
reset role;
set request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); p uuid:='a1000000-0000-0000-0000-000000000001'; p2 uuid:=gen_random_uuid(); s uuid; b jsonb; q jsonb; r jsonb; k uuid:=gen_random_uuid();
begin
insert into products(id,company_id,name,sku,price,cost,stock,min_stock) values(p2,c,'Prenda sin oferta','TEST-2',40,15,5,1);
update vf_records set data=data||jsonb_build_object('product',p::text) where tenant=c and kind='promo';
s:=(caja_operar(c,'abrir',null,100,'',gen_random_uuid())->>'id')::uuid;
b:=jsonb_build_object('turno',s,'cart',jsonb_build_array(jsonb_build_object('id',p,'qty',2),jsonb_build_object('id',p2,'qty',1)));
q:=vf_ops(c,'quote',b);
assert (q->>'total')::numeric=90;
r:=vf_ops(c,'sale',b||jsonb_build_object('quote',q,'split','{"Efectivo":30,"Yape":60}'::jsonb),k);
perform vf_ops(c,'return',jsonb_build_object('id',r->'ids'->>1,'qty',1,'method','Yape','restock',true),gen_random_uuid());
assert (select count(*) from vf_read_transactions where ticket_id=k)=2;
assert exists(select from vf_read_transactions where ticket_id=k and product_id=p and has_promotion and promotion_name='Oferta' and discount_amount=50 and total=50);
assert exists(select from vf_read_transactions where ticket_id=k and product_id=p2 and not has_promotion and promotion_name is null and discount_amount=0 and total=40);
assert exists(select from transactions where ticket_id=k and product_id=p2 and promotion_name is null);
assert exists(select from transactions where type='devolucion_cliente' and product_id=p2 and total=40 and time=to_char(created_at at time zone 'America/Lima','HH24:MI') and date=(created_at at time zone 'America/Lima')::date);
-- Reproducir los datos de versiones anteriores y comprobar la lectura.
update transactions set promotion_name='Oferta' where ticket_id=k and product_id=p2;
assert exists(select from vf_read_transactions where ticket_id=k and product_id=p2 and not has_promotion and promotion_name is null);
raise notice 'OK 0080 ticket mixto, promoción por línea y devolución en Lima';
end $$;
rollback;
