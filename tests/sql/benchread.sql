set role authenticated;
set request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
set statement_timeout='8s';
\timing on
select count(*),sum(cost) from (select * from vf_read_products where company_id=auth.uid() order by name desc,id limit 500) p;
select count(*),sum(total) from (select * from vf_read_transactions where company_id=auth.uid() and type='compra' order by created_at desc,id limit 101) t;
select jsonb_array_length(res->'topProductsAgg') as ranking, (res->'salesToday'->>'count') as ventas
from (select dashboard_transactions_summary(auth.uid(),current_date) res) s;
\timing off
do $$
declare s jsonb:=dashboard_transactions_summary(auth.uid(),current_date);
begin
 if jsonb_array_length(s->'topProductsAgg') is distinct from 14 or
   (s#>>'{salesToday,total}')::numeric is distinct from (select sum(total) from vf_read_transactions where date=current_date and type='venta') or
   (s#>>'{purchasesToday,total}')::numeric is distinct from (select sum(total) from vf_read_transactions where date=current_date and type='compra') then
   raise exception 'Revisar el resumen de Inicio';
 end if;
end $$;
