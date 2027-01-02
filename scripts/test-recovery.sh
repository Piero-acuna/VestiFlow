#!/usr/bin/env bash
# Ensayo aislado. Crea su propio clúster y usa exclusivamente la interfaz local.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
for bin in initdb pg_ctl createdb psql pg_dump pg_restore; do command -v "$bin" >/dev/null || { echo "Falta $bin"; exit 1; }; done
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSWORD PGDATABASE PGSSLMODE
tmp=$(mktemp -d /tmp/vf-test.XXXXXXXX)
export PGHOST=127.0.0.1 PGPORT=55489 PGUSER=postgres PGDATABASE=postgres
cleanup() {
  if [[ -f "$tmp/data/postmaster.pid" ]]; then
    pg_ctl -D "$tmp/data" -m fast stop >/dev/null || return 1
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'echo "VF-RECUPERACION: prueba fallida en línea $LINENO. Publicación bloqueada." >&2' ERR
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" > "$tmp/password"
export PGPASSWORD="$(cat "$tmp/password")"
initdb -U postgres -D "$tmp/data" --no-locale -E UTF8 --auth-local=trust --auth-host=scram-sha-256 --pwfile="$tmp/password" >/dev/null
pg_ctl -D "$tmp/data" -l "$tmp/db.log" -o "-p $PGPORT -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c wal_level=logical" start || { cat "$tmp/db.log"; exit 1; }
createdb vf_trial
createdb vf_restored
sql() { psql -X -q -v ON_ERROR_STOP=1 -d "$@"; }
sql vf_trial -f tests/sql/stubs.sql -f tests/sql/storage_stub.sql -f supabase/Instalacion_Nueva_2_26.sql   -f tests/sql/vf.sql -f tests/sql/reservas_0084.sql -f tests/sql/promociones_0083.sql -f tests/sql/proveedores_0082.sql -f tests/sql/almacen_0081.sql -f tests/sql/movimientos_0080.sql -f tests/sql/ajustes_0079.sql -f tests/sql/reposicion_0078.sql -f tests/sql/campanas_0076.sql -f tests/sql/consultas_0064.sql -f tests/sql/costos_0063.sql -f tests/sql/planes_0061.sql -f tests/sql/cierre_0068.sql -f tests/sql/promo230.sql -f tests/sql/lectura_0062.sql -f tests/sql/excel_0060.sql -f tests/sql/inicio_0059.sql -f tests/sql/plan_0047.sql   -f tests/sql/billing_0048.sql -f tests/sql/billing_0049.sql -f tests/sql/reservas_0050.sql   -f tests/sql/acceso_0051.sql -f tests/sql/seguridad_0056.sql -f tests/sql/stock_0057.sql   -f tests/sql/salida_0058.sql -f tests/sql/aislamiento_218.sql
sed "/^create extension if not exists pg_net/d" supabase/migrations/0071_baja_pruebas.sql > "$tmp/vf-close.sql"
sed "s|/scratch/close.sql|$tmp/vf-close.sql|" tests/sql/baja_0071.sql | sql vf_trial -v vf_recovery_fixture=1
rm -f "$tmp/vf-close.sql"
bash tests/sql/concurrency.sh vf_trial
sql vf_trial -c "do \$\$ begin
  assert (select paid_until from subscriptions where company_id='bbbbbbbb-0000-0000-0000-000000000003')='2031-02-15 00:00:00+00'::timestamptz;
  assert (select count(*) from subscription_payments where charge_id='chr_dup')=1;
end \$\$;"
pg_dump -Fc -d vf_trial -f "$tmp/trial.dump"
pg_restore --exit-on-error -d vf_restored "$tmp/trial.dump"
snapshot() {
  sql "$1" -At <<'SQL'
select format('select %L,count(*),md5(coalesce(string_agg(to_jsonb(t)::text, chr(10) order by to_jsonb(t)::text),'''')) from %I.%I t',
 schemaname||'.'||tablename,schemaname,tablename)
from pg_tables where schemaname !~ '^pg_' and schemaname not in ('information_schema','net') order by schemaname,tablename
\gexec
SQL
}
snapshot vf_trial > "$tmp/before"
snapshot vf_restored > "$tmp/after"
test -s "$tmp/before"
cmp "$tmp/before" "$tmp/after"
sql vf_restored -f tests/sql/aislamiento_218.sql -f tests/sql/inicio_0059.sql
sql vf_restored -f tests/sql/restauracion_0075.sql
echo "VF-RECUPERACION OK 0075"
echo "Restauración local verificada. Tablas comparadas $(wc -l < "$tmp/before")"
bash tests/sql/venta_0067.sh vf_trial
