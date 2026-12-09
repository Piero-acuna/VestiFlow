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

\echo '--- 0042 facturación electrónica ---'
select 'cajero (registrar_ventas) lee la config pública: sin configurar aún' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001')->>'configured'$$) as resultado;
select 'empleado SIN permiso de ventas NO puede leer la config' as caso, t_val('dddddddd-0000-0000-0000-000000000004', $$select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001')::text$$) as resultado;
select 'dueño de OTRA empresa NO puede leer la config' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001')::text$$) as resultado;
select 'SELECT directo a company_einvoice_settings rechazado (credenciales)' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$select * from public.company_einvoice_settings$$) as resultado;
select 'INSERT directo de credenciales rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.company_einvoice_settings(company_id, api_url, token_enc) values ('aaaaaaaa-0000-0000-0000-000000000001','https://api.nubefact.com/api/v1/x','v1:aa:bb:cc')$$) as resultado;

-- el servidor (service_role) guarda las credenciales
insert into public.company_einvoice_settings(company_id, enabled, api_url, token_enc, token_last4, serie_boleta, serie_factura)
values ('aaaaaaaa-0000-0000-0000-000000000001', true, 'https://api.nubefact.com/api/v1/abc', 'v1:iv:tag:SECRETO_CIFRADO', '9f3a', 'BBB1', 'FFF1');
select 'config pública: habilitada + series + últimos 4 (esperado: true BBB1 FFF1 9f3a)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select (j->>'enabled')||' '||(j->>'serie_boleta')||' '||(j->>'serie_factura')||' '||(j->>'token_last4') from (select public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001') j) x$$) as resultado;
select 'la config pública NO incluye el token' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select case when public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001')::text ilike '%SECRETO%' or public.get_einvoice_public('aaaaaaaa-0000-0000-0000-000000000001')::text ilike '%token_enc%' then 'FILTRA EL TOKEN' else 'OK sin token' end$$) as resultado;
do $$ begin
  begin update public.company_einvoice_settings set serie_boleta='F001' where company_id='aaaaaaaa-0000-0000-0000-000000000001'; raise notice 'RESULTADO: serie B inválida aceptada (mal)';
  exception when check_violation then raise notice 'RESULTADO: serie de boleta debe empezar con B (bien)'; end;
  begin update public.company_einvoice_settings set serie_factura='B001' where company_id='aaaaaaaa-0000-0000-0000-000000000001'; raise notice 'RESULTADO: serie F inválida aceptada (mal)';
  exception when check_violation then raise notice 'RESULTADO: serie de factura debe empezar con F (bien)'; end;
end $$;

-- correlativos atómicos (solo service_role)
select 'allocate_einvoice_number NO ejecutable por usuarios' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$select public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','B001')$$) as resultado;
select 'correlativos B001: 1,2,3 y F001: 1 (series independientes)' as caso,
  public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','B001')||','||public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','B001')||','||public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','B001')||',F:'||public.allocate_einvoice_number('aaaaaaaa-0000-0000-0000-000000000001','F001') as resultado;

-- comprobantes: solo el servidor escribe; 1 por venta
insert into public.electronic_documents(company_id,doc_type,serie,numero,status,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total)
values ('aaaaaaaa-0000-0000-0000-000000000001','boleta','B001',1,'issued',array['11111111-1111-1111-1111-111111111111']::uuid[],'k1','-','-','CLIENTES VARIOS',50.85,9.15,60.00);
select 'INSERT directo en electronic_documents rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$insert into public.electronic_documents(company_id,doc_type,serie,numero,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total) values ('aaaaaaaa-0000-0000-0000-000000000001','boleta','B001',9,array[]::uuid[],'k9','-','-','X',1,0,1)$$) as resultado;
select 'UPDATE directo en electronic_documents (cambiar el total) rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$update public.electronic_documents set total = 1$$) as resultado;
select 'DELETE directo en electronic_documents rechazado' as caso, t_try('aaaaaaaa-0000-0000-0000-000000000001', $$delete from public.electronic_documents$$) as resultado;
do $$ begin
  begin
    insert into public.electronic_documents(company_id,doc_type,serie,numero,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total)
    values ('aaaaaaaa-0000-0000-0000-000000000001','boleta','B001',2,array['11111111-1111-1111-1111-111111111111']::uuid[],'k1','-','-','X',1,0,1);
    raise notice 'RESULTADO: la misma venta se facturó dos veces (mal)';
  exception when unique_violation then raise notice 'RESULTADO: una venta = un comprobante (bien)'; end;
  begin
    insert into public.electronic_documents(company_id,doc_type,serie,numero,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total)
    values ('aaaaaaaa-0000-0000-0000-000000000001','factura','F001',1,array[]::uuid[],'k2','1','12345678','X',1,0,1);
    raise notice 'RESULTADO: factura con DNI aceptada (mal)';
  exception when check_violation then raise notice 'RESULTADO: la factura exige RUC (bien)'; end;
  begin
    insert into public.electronic_documents(company_id,doc_type,serie,numero,source_ids,source_key,customer_doc_type,customer_doc_number,customer_name,total_gravada,total_igv,total)
    values ('aaaaaaaa-0000-0000-0000-000000000001','boleta','B001',1,array[]::uuid[],'k3','-','-','X',1,0,1);
    raise notice 'RESULTADO: serie+número repetido aceptado (mal)';
  exception when unique_violation then raise notice 'RESULTADO: serie+número únicos (bien)'; end;
end $$;
select 'cajero de A ve los comprobantes de su empresa (esperado 1)' as caso, t_val('eeeeeeee-0000-0000-0000-000000000002', $$select count(*)::text from public.electronic_documents$$) as resultado;
select 'dueño de B NO ve comprobantes de A (esperado 0)' as caso, t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select count(*)::text from public.electronic_documents$$) as resultado;
select 'empleado sin permisos NO ve comprobantes (esperado 0)' as caso, t_val('dddddddd-0000-0000-0000-000000000004', $$select count(*)::text from public.electronic_documents$$) as resultado;
