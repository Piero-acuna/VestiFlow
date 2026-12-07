#!/usr/bin/env bash
# Concurrencia REAL (dos sesiones a la vez) sobre las funciones nuevas. Postgres LOCAL desechable.
# Uso: PGUSER=postgres ./tests/sql/concurrency_apparel.sh   (después de run_apparel.sh, que deja la base t_apparel)
set -u
DB="${1:-t_apparel}"
A=aaaaaaaa-0000-0000-0000-000000000001; OWNER=aaaaaaaa-0000-0000-0000-000000000001
run() { psql -d "$DB" -At -c "select set_config('request.jwt.claim.sub','$OWNER',false); set role authenticated; $1" 2>&1 | tail -1; }
psql -d "$DB" -q -c "insert into public.products(id,company_id,name,sku,price,stock,min_stock) values ('f1f1f1f1-0000-0000-0000-000000000001','$A','Última unidad','ULT',10,1,1) on conflict (id) do update set stock=1" >/dev/null
echo "── Dos ventas simultáneas de la ÚLTIMA unidad: debe vender solo una"
( run "select jsonb_array_length(public.record_sale('$A','[{\"id\":\"f1f1f1f1-0000-0000-0000-000000000001\",\"name\":\"U\",\"sku\":\"ULT\",\"qty\":1}]'::jsonb,'D','c1','Efectivo'))" > /tmp/c1.out ) &
( run "select jsonb_array_length(public.record_sale('$A','[{\"id\":\"f1f1f1f1-0000-0000-0000-000000000001\",\"name\":\"U\",\"sku\":\"ULT\",\"qty\":1}]'::jsonb,'D','c2','Efectivo'))" > /tmp/c2.out ) &
wait
ok=$(cat /tmp/c1.out /tmp/c2.out | grep -c '^1$'); echo "ventas exitosas: $ok (esperado 1) · stock final: $(psql -d $DB -At -c "select stock from public.products where id='f1f1f1f1-0000-0000-0000-000000000001'") (esperado 0)"
echo "── Dos devoluciones simultáneas de la misma unidad: debe devolver solo una"
TX=$(psql -d "$DB" -At -c "select id from public.transactions where type='venta' and product='U' limit 1")
( run "select (public.record_customer_return('$A','$TX',1,true,'Efectivo','a','D')->>'refund')" > /tmp/r1.out ) &
( run "select (public.record_customer_return('$A','$TX',1,true,'Efectivo','b','D')->>'refund')" > /tmp/r2.out ) &
wait
okr=$(cat /tmp/r1.out /tmp/r2.out | grep -cE '^[0-9.]+$'); echo "devoluciones exitosas: $okr (esperado 1) · stock final: $(psql -d $DB -At -c "select stock from public.products where id='f1f1f1f1-0000-0000-0000-000000000001'") (esperado 1) · devuelto: $(psql -d $DB -At -c "select returned_qty from public.transactions where id='$TX'") (esperado 1)"

echo "── Dos impresiones simultáneas del MISMO recibo nuevo: mismo número y el contador avanza una sola vez"
TXN=$(psql -d "$DB" -At -c "select id from public.transactions where type='venta' and product='U' limit 1")
BEFORE=$(psql -d "$DB" -At -c "select value from public.invoice_counters where company_id='$A'")
( run "select (public.assign_receipt_number('$A','transaction',array['$TXN'::uuid],'D')->>'number')" > /tmp/n1.out ) &
( run "select (public.assign_receipt_number('$A','transaction',array['$TXN'::uuid],'D')->>'number')" > /tmp/n2.out ) &
wait
AFTER=$(psql -d "$DB" -At -c "select value from public.invoice_counters where company_id='$A'")
echo "números devueltos: $(cat /tmp/n1.out) y $(cat /tmp/n2.out) (esperado iguales) · contador: $BEFORE → $AFTER (esperado +1)"

echo "── Dos envíos simultáneos de la MISMA venta (mismo request_id): debe registrarse una sola"
psql -d "$DB" -q -c "insert into public.products(id,company_id,name,sku,price,stock,min_stock) values ('f2f2f2f2-0000-0000-0000-000000000002','$A','Idem conc','ICN',10,10,1) on conflict (id) do update set stock=10" >/dev/null
R=99999999-0000-0000-0000-000000000009
( run "select jsonb_array_length(public.record_sale('$A','[{\"id\":\"f2f2f2f2-0000-0000-0000-000000000002\",\"name\":\"I\",\"sku\":\"ICN\",\"qty\":3}]'::jsonb,'D','cidem','Efectivo',null,'$R'))" > /tmp/i1.out ) &
( run "select jsonb_array_length(public.record_sale('$A','[{\"id\":\"f2f2f2f2-0000-0000-0000-000000000002\",\"name\":\"I\",\"sku\":\"ICN\",\"qty\":3}]'::jsonb,'D','cidem','Efectivo',null,'$R'))" > /tmp/i2.out ) &
wait
echo "respuestas: $(cat /tmp/i1.out) y $(cat /tmp/i2.out) (esperado: ambas 1) · ventas registradas: $(psql -d $DB -At -c "select count(*) from public.transactions where client='cidem'") (esperado 1) · stock: $(psql -d $DB -At -c "select stock from public.products where id='f2f2f2f2-0000-0000-0000-000000000002'") (esperado 7)"
