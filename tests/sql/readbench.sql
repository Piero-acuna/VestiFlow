set role authenticated;
set request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
\timing on
select count(*),sum(cost) from (select * from vf_read_products where company_id=auth.uid() order by name desc,id limit 500) p;
select count(*),sum(total) from (select * from vf_read_transactions where company_id=auth.uid() order by created_at desc,id limit 101) t;
