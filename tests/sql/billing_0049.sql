begin;
set local role service_role;
do $$
declare r jsonb;
begin
 r := public.rate_limit_hit('sunat:ip:test',1,60);
 assert r->>'limited'='false';
 assert public.rate_limit_hit('sunat:ip:test',1,60)->>'limited'='true';
end $$;
select * from public.vf_einvoice_settings limit 0;
reset role;
set local role authenticated;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
select id, tipo_doc, serie, correlativo, status, total, client_name, ref_number, reason, ticket, sunat_message, created_at, provider, has_xml, has_cdr
from public.vf_electronic_documents where company_id=auth.uid() order by created_at desc limit 50;
rollback;
