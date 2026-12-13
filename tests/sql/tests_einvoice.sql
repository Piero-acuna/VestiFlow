-- Pruebas de 0042_einvoice_sunat.sql (Postgres local con stubs de Supabase).
-- Uso: tests/sql/run_einvoice.sh   — todo debe decir "bien" / OK / RECHAZADO donde corresponde.
\set ON_ERROR_STOP off
\pset tuples_only on
create or replace function t_try(uid uuid, stmt text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid::text, true);
  set local role authenticated;
  begin execute stmt; reset role; return 'OK';
  exception when others then reset role; return 'RECHAZADO: '||sqlerrm; end;
end $$;
create or replace function t_val(uid uuid, q text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', uid::text, true);
  set local role authenticated;
  begin execute q into v; reset role; return v;
  exception when others then reset role; return 'ERR: '||sqlerrm; end;
end $$;

insert into auth.users(id,email) values
 ('aaaaaaaa-0000-0000-0000-000000000001','owner@a.com'),
 ('eeeeeeee-0000-0000-0000-000000000002','cajero@a.com'),
 ('bbbbbbbb-0000-0000-0000-000000000003','owner@b.com');
select t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.create_company('Tienda A','PE','Dueño A','owner@a.com')::text$$) is not null as "empresa A creada";
select t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select public.create_company('Tienda B','PE','Dueño B','owner@b.com')::text$$) is not null as "empresa B creada";
insert into public.users(id,company_id,name,email,role,active,permissions) values
 ('eeeeeeee-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','Cajero','cajero@a.com','empleado',true,
  '{"ver_inventario":true,"registrar_ventas":true}'::jsonb);
insert into auth.users(id,email) values ('dddddddd-0000-0000-0000-000000000004','sinperm@a.com');
insert into public.users(id,company_id,name,email,role,active,permissions) values
 ('dddddddd-0000-0000-0000-000000000004','aaaaaaaa-0000-0000-0000-000000000001','Sin permiso','sinperm@a.com','empleado',true,
  '{"ver_inventario":true}'::jsonb);

\echo '--- 0043 facturación electrónica DIRECTA a SUNAT ---'
select 'cajero (registrar_ventas) lee la config pública: sin configurar aún' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001')->>'configured'$$) as resultado;
select 'empleado SIN permiso de ventas NO puede leer la config' as caso, t_val('dddddddd-0000-0000-0000-000000000004', $$select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001')::text$$) as resultado;
select 'dueño de OTRA empresa NO puede leer la config' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001')::text$$) as resultado;
select 'SELECT directo a company_einvoice_settings rechazado (credenciales)' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$select * from public.company_einvoice_settings$$) as resultado;
select 'INSERT directo de credenciales rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.company_einvoice_settings(company_id, ruc) values ('aaaaaaaa-0000-0000-0000-000000000001','20600695771')$$) as resultado;
select 'la tabla ya NO tiene columnas del proveedor anterior (api_url/token_enc)' as caso, (select count(*)::text from information_schema.columns where table_name='company_einvoice_settings' and column_name in ('api_url','token_enc','provider')) as resultado;

-- el servidor (service_role) guarda emisor + secretos cifrados
insert into public.company_einvoice_settings(company_id, enabled, environment, ruc, razon_social, direccion, ubigeo, cert_pfx_enc, cert_pass_enc, cert_subject, cert_not_after, serie_boleta, serie_factura)
values ('aaaaaaaa-0000-0000-0000-000000000001', true, 'beta', '20600695771', 'VESTI SAC', 'Av. Ejemplo 123', '140101', 'v1:iv:tag:PFX_SECRETO', 'v1:iv:tag:CLAVE_SECRETA', 'VESTIFLOW PRUEBAS', now() + interval '1 year', 'B001', 'F001');
select 'beta con emisor + certificado: configurada y habilitada (esperado: true true beta)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select (j->>'configured')||' '||(j->>'enabled')||' '||(j->>'environment') from (select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001') j) x$$) as resultado;
select 'la config pública NO filtra ningún secreto' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select case when public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001')::text ~* 'SECRET|pfx_enc|pass_enc' then 'FILTRA SECRETOS' else 'OK sin secretos' end$$) as resultado;
select 'la config pública sí informa certificado y serie (esperado: true VESTIFLOW PRUEBAS B001)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select (j->>'has_cert')||' '||(j->>'cert_subject')||' '||(j->>'serie_boleta') from (select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001') j) x$$) as resultado;
update public.company_einvoice_settings set environment = 'produccion' where company_id = 'aaaaaaaa-0000-0000-0000-000000000001';
select 'producción SIN clave SOL: NO está lista (esperado false false)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select (j->>'configured')||' '||(j->>'enabled') from (select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001') j) x$$) as resultado;
update public.company_einvoice_settings set sol_user = 'VESTIFLO', sol_pass_enc = 'v1:iv:tag:SOL_SECRETA' where company_id = 'aaaaaaaa-0000-0000-0000-000000000001';
select 'producción con clave SOL: lista (esperado true true) y sin filtrar la clave' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select (j->>'configured')||' '||(j->>'enabled')||' '||case when j::text ilike '%SOL_SECRETA%' then 'FILTRA' else 'ok' end from (select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001') j) x$$) as resultado;
update public.company_einvoice_settings set environment = 'beta' where company_id = 'aaaaaaaa-0000-0000-0000-000000000001';

do $$ begin
  begin update public.company_einvoice_settings set ruc='123' where company_id='aaaaaaaa-0000-0000-0000-000000000001'; raise notice 'RESULTADO: RUC inválido aceptado (mal)'; exception when check_violation then raise notice 'RESULTADO: RUC de 11 dígitos (bien)'; end;
  begin update public.company_einvoice_settings set ubigeo='14' where company_id='aaaaaaaa-0000-0000-0000-000000000001'; raise notice 'RESULTADO: ubigeo inválido aceptado (mal)'; exception when check_violation then raise notice 'RESULTADO: ubigeo de 6 dígitos (bien)'; end;
  begin update public.company_einvoice_settings set cod_local='1' where company_id='aaaaaaaa-0000-0000-0000-000000000001'; raise notice 'RESULTADO: código de local inválido aceptado (mal)'; exception when check_violation then raise notice 'RESULTADO: código de local de 4 dígitos (bien)'; end;
  begin update public.company_einvoice_settings set environment='otro' where company_id='aaaaaaaa-0000-0000-0000-000000000001'; raise notice 'RESULTADO: ambiente inválido aceptado (mal)'; exception when check_violation then raise notice 'RESULTADO: ambiente beta/produccion (bien)'; end;
  begin update public.company_einvoice_settings set serie_boleta='F001' where company_id='aaaaaaaa-0000-0000-0000-000000000001'; raise notice 'RESULTADO: serie B inválida aceptada (mal)'; exception when check_violation then raise notice 'RESULTADO: boleta empieza con B (bien)'; end;
  begin update public.company_einvoice_settings set serie_factura='B001' where company_id='aaaaaaaa-0000-0000-0000-000000000001'; raise notice 'RESULTADO: serie F inválida aceptada (mal)'; exception when check_violation then raise notice 'RESULTADO: factura empieza con F (bien)'; end;
end $$;

-- correlativos atómicos POR AMBIENTE (solo service_role)
select 'allocate_einvoice_number NO ejecutable por usuarios' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$select public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','B001','beta')$$) as resultado;
select 'la firma antigua (2 argumentos) ya no existe' as caso, (select count(*)::text from pg_proc where proname='allocate_einvoice_number' and pronargs=2) as resultado;
select 'beta B001: 1,2,3 · producción B001: 1 · beta F001: 1 (independientes)' as caso,
  public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','B001','beta')||','||public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','B001','beta')||','||public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','B001','beta')
  ||' · '||public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','B001','produccion')||' · '||public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','F001','beta') as resultado;
do $$ begin
  begin perform public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','B001','otro'); raise notice 'RESULTADO: ambiente inválido aceptado (mal)'; exception when others then raise notice 'RESULTADO: ambiente inválido rechazado (bien)'; end;
end $$;

-- comprobantes: solo el servidor escribe; una venta = un comprobante POR AMBIENTE
insert into public.electronic_documents(company_id,environment,doc_type,serie,numero,status,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total,issue_date,issue_time)
values ('aaaaaaaa-0000-0000-0000-000000000001','beta','boleta','B001',1,'issued',array['11111111-1111-1111-1111-111111111111']::uuid[],'k1','-','-','CLIENTES VARIOS',50.85,9.15,60.00,current_date,'10:00:00');
select 'INSERT directo en electronic_documents rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.electronic_documents(company_id,doc_type,serie,numero,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total) values ('aaaaaaaa-0000-0000-0000-000000000001','boleta','B001',9,array[]::uuid[],'k9','-','-','X',1,0,1)$$) as resultado;
select 'UPDATE directo (cambiar el total) rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$update public.electronic_documents set total = 1$$) as resultado;
select 'DELETE directo rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$delete from public.electronic_documents$$) as resultado;
do $$ begin
  begin insert into public.electronic_documents(company_id,environment,doc_type,serie,numero,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total)
    values ('aaaaaaaa-0000-0000-0000-000000000001','beta','boleta','B001',2,array['11111111-1111-1111-1111-111111111111']::uuid[],'k1','-','-','X',1,0,1);
    raise notice 'RESULTADO: la misma venta se facturó dos veces en el mismo ambiente (mal)'; exception when unique_violation then raise notice 'RESULTADO: una venta = un comprobante por ambiente (bien)'; end;
  begin insert into public.electronic_documents(company_id,environment,doc_type,serie,numero,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total)
    values ('aaaaaaaa-0000-0000-0000-000000000001','produccion','boleta','B001',1,array['11111111-1111-1111-1111-111111111111']::uuid[],'k1','-','-','X',1,0,1);
    raise notice 'RESULTADO: la misma venta y el MISMO número B001-1 se permiten en producción tras probar en beta (bien)'; exception when unique_violation then raise notice 'RESULTADO: producción bloqueada por un comprobante de prueba (mal)'; end;
  begin insert into public.electronic_documents(company_id,environment,doc_type,serie,numero,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total)
    values ('aaaaaaaa-0000-0000-0000-000000000001','beta','factura','F001',1,array[]::uuid[],'k2','1','12345678','X',1,0,1);
    raise notice 'RESULTADO: factura con DNI aceptada (mal)'; exception when check_violation then raise notice 'RESULTADO: la factura exige RUC (bien)'; end;
  begin insert into public.electronic_documents(company_id,environment,doc_type,serie,numero,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total)
    values ('aaaaaaaa-0000-0000-0000-000000000001','beta','boleta','B001',1,array[]::uuid[],'k3','-','-','X',1,0,1);
    raise notice 'RESULTADO: serie+número repetido en el mismo ambiente aceptado (mal)'; exception when unique_violation then raise notice 'RESULTADO: serie+número únicos por ambiente (bien)'; end;
  begin insert into public.electronic_documents(company_id,environment,doc_type,serie,numero,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total)
    values ('aaaaaaaa-0000-0000-0000-000000000001','otro','boleta','B001',5,array[]::uuid[],'k4','-','-','X',1,0,1);
    raise notice 'RESULTADO: ambiente inválido aceptado (mal)'; exception when check_violation then raise notice 'RESULTADO: ambiente beta/produccion (bien)'; end;
end $$;
select 'cajero de A ve los comprobantes de su empresa (esperado 2: beta + producción)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select count(*)::text from public.electronic_documents$$) as resultado;
select 'dueño de B NO ve comprobantes de A (esperado 0)' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select count(*)::text from public.electronic_documents$$) as resultado;
select 'empleado sin permisos NO ve comprobantes (esperado 0)' as caso, t_val('dddddddd-0000-0000-0000-000000000004', $$select count(*)::text from public.electronic_documents$$) as resultado;

-- archivos del comprobante (XML firmado, CDR, datos del PDF)
insert into public.electronic_document_files(document_id, company_id, xml_signed, cdr_xml, document_data)
select id, company_id, '<Invoice/>', '<ApplicationResponse/>', '{"serie":"B001","numero":1}'::jsonb from public.electronic_documents where environment='beta' and numero=1;
select 'cajero de A lee los archivos de su comprobante (esperado 1)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select count(*)::text from public.electronic_document_files$$) as resultado;
select 'dueño de B NO ve los archivos (esperado 0)' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select count(*)::text from public.electronic_document_files$$) as resultado;
select 'empleado sin permisos NO ve los archivos (esperado 0)' as caso, t_val('dddddddd-0000-0000-0000-000000000004', $$select count(*)::text from public.electronic_document_files$$) as resultado;
select 'INSERT directo de archivos rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.electronic_document_files(document_id, company_id) select id, company_id from public.electronic_documents limit 1$$) as resultado;
select 'UPDATE directo de archivos (alterar el XML) rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$update public.electronic_document_files set xml_signed='<hack/>'$$) as resultado;
select 'DELETE directo de archivos rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$delete from public.electronic_document_files$$) as resultado;
delete from public.electronic_documents where environment='beta' and numero=1;
select 'borrar el comprobante borra sus archivos en cascada (esperado 0)' as caso, (select count(*)::text from public.electronic_document_files) as resultado;
