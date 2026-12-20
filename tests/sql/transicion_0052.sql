-- Solo para el escenario de prueba con turno de 20 y cierre histórico de +30.
begin;
set local role authenticated;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare c uuid:=auth.uid(); k uuid:=gen_random_uuid(); p uuid:='a1000000-0000-0000-0000-000000000001';
 b jsonb:=jsonb_build_object('product',p,'name','Ana Ruiz','phone','987654321','due',current_date+3,'qty',1,'amount',31);
 r jsonb; sid uuid; sale jsonb;
begin
 sid:=(caja_operar(c,'estado')->>'id')::uuid;
 assert sid is not null;
 assert (caja_operar(c,'historial')->0->>'diferencia')::numeric=30;
 r:=vf_ops(c,'reserve',b,k);
 assert r=vf_ops(c,'reserve',b,k);
 assert (r->>'paid')::numeric=31;
 sale:=jsonb_build_object('id',r->'id','turno',sid,'cart',jsonb_build_array(jsonb_build_object('id',p,'qty',1)));
 sale:=sale||jsonb_build_object('quote',vf_ops(c,'quote',sale),'split','{"Efectivo":64}'::jsonb);
 k:=gen_random_uuid();
 r:=vf_ops(c,'sale',sale,k);
 assert r=vf_ops(c,'sale',sale,k);
 assert (select stock from products where id=p)=9;
 r:=caja_operar(c,'cerrar',sid,115,'',gen_random_uuid());
 assert (r->>'ingresos')::numeric=31 and (r->>'efectivo')::numeric=64 and (r->>'inicial')::numeric=20 and (r->>'diferencia')::numeric=0;
 raise notice 'OK cierre anterior +30, fondo 20, adelanto 31, saldo 64, efectivo 115, diferencia 0';
end $$;
rollback;
create temporary table prueba_restauracion as table vf_respaldo_0052.vf_records;
do $$begin assert (select count(*) from prueba_restauracion where kind='shift' and (data->>'opening')::numeric=20)=1; end$$;
