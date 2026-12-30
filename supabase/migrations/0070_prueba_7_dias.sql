-- Solo altas nuevas. Conservar las fechas de empresas existentes.
do $trial$
declare body text; signature regprocedure:='public.create_company(text,text,text,text)'::regprocedure;
begin
  body:=pg_get_functiondef(signature);
  if strpos(body,'interval ''10 days''')>0 then
    execute replace(body,'interval ''10 days''','interval ''7 days''');
  elsif strpos(body,'interval ''7 days''')=0 then
    raise exception 'Versión no reconocida de create_company. Revisar antes de cambiar la prueba.';
  end if;
end $trial$;
