do $$
begin
 assert (select count(*) from vf_trial_admin.status where stage='completada')=1;
 assert (select count(*) from vf_trial_admin.status where stage='cancelada')=1;
 assert (select count(*) from vf_trial_admin.status where stage='fallida')=1;
 assert (select count(*) from vf_trial_admin.orders)=1;
 assert (select count(*) from vf_trial_admin.status where stage='requiere_confirmacion')=1;
 assert public.vf_next_trial_job() is null;
 assert not has_schema_privilege('authenticated','vf_trial_admin','usage');
 assert not has_table_privilege('anon','vf_trial_admin.orders','select');
 assert not has_table_privilege('authenticated','vf_trial_admin.progress','select');
 assert not has_table_privilege('authenticated','vf_trial_admin.status','select');
 assert not has_schema_privilege('anon','vf_trial_admin','usage');
 assert not has_function_privilege('authenticated','public.vf_next_trial_job()','execute');
 assert has_function_privilege('service_role','public.vf_next_trial_job()','execute');
 raise notice 'Estados y permisos restaurados OK';
end $$;
