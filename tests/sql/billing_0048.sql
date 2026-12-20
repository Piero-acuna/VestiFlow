-- Ejecutar en la base desechable después de vf.sql.
begin;
select id,date,product,sku,qty,total,type,ticket_id,returned_qty from transactions limit 0;
select id,date,product,pack_name,sku,qty,total,status from supplier_sales limit 0;
do $$
declare a uuid:='aaaaaaaa-0000-0000-0000-000000000001';
 b uuid:='bbbbbbbb-0000-0000-0000-000000000003';
 e uuid:='eeeeeeee-0000-0000-0000-000000000002';
 doc jsonb;
begin
 insert into public.vf_einvoice_settings(company_id,provider,environment,enabled)
 values(a,'sunat','beta',true),(b,'sunat','beta',true),(a,'apisperu','beta',true);
 assert (select count(*) from public.vf_einvoice_settings where enabled)=2;
 assert (select enabled from public.vf_einvoice_settings where company_id=a and provider='sunat')=false;
 assert has_function_privilege('service_role','public.is_subscription_active(uuid)','execute');
 assert not has_table_privilege('authenticated','public.vf_einvoice_settings','select');
 assert not has_column_privilege('authenticated','public.vf_electronic_documents','payload','select');
 for n in 1..2 loop
 doc:=public.vf_create_einvoice_document(a,'B001',jsonb_build_object('sale_key',gen_random_uuid(),'tipo_doc','03','transaction_ids',jsonb_build_array(gen_random_uuid()),'provider','apisperu','environment','beta','created_by',a));
 assert (doc->>'correlativo')::int=n;
 end loop;
 assert t_val(a,'select count(id) from public.vf_electronic_documents')='2';
 assert t_val(b,'select count(id) from public.vf_electronic_documents')='0';
 assert t_val(e,'select count(id) from public.vf_electronic_documents')='0';
end $$;
rollback;
begin;
set local role authenticated;
set local request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare ids uuid[]; r jsonb;
begin
 update companies set billing='{"razonSocial":"Prueba"}' where id=auth.uid();
 assert found;
 assert (select billing->>'razonSocial' from companies where id=auth.uid())='Prueba';
 select array[id] into ids from transactions where company_id=auth.uid() and type='venta' limit 1;
 assert ids is not null;
 r:=assign_receipt_number(auth.uid(),'transaction',ids,'Ana');
 assert (r->>'number')::int>0;
 assert assign_receipt_number(auth.uid(),'transaction',ids,'Ana')->>'number'=r->>'number';
end $$;
rollback;
