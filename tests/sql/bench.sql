do $$begin if current_database()<>'vf_trial' or current_setting('vf.benchmark',true) is distinct from 'synthetic-only' then raise exception 'Solo en el entorno temporal de bench.sh';end if;end$$;
-- Solo en el clúster temporal de scripts/bench.sh con registros sintéticos.
\set c 'aaaaaaaa-0000-0000-0000-000000000001'
set session_replication_role=replica;
delete from transactions;
delete from products;
insert into products(company_id,name,sku,price,cost,stock,min_stock)
select :'c','Polo '||i,'SKU'||i,40,22,5,2 from generate_series(1,:n) i;
insert into transactions(company_id,product,date,qty,total,type,created_at)
select :'c','Polo '||(i%:n),current_date-(i%359),1,40,case when i%10=0 then 'compra' else 'venta' end,now()-i*interval '1 minute' from generate_series(1,:n*10) i;
reset session_replication_role;
analyze products;
analyze transactions;
\echo Después
\ir benchread.sql
