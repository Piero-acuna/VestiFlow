#!/usr/bin/env bash
# Ensayo aislado. Crea su propio clúster y usa exclusivamente la interfaz local.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
for bin in initdb pg_ctl createdb psql pg_dump pg_restore; do command -v "$bin" >/dev/null || { echo "Falta $bin"; exit 1; }; done
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSWORD PGDATABASE PGSSLMODE
tmp=$(mktemp -d /tmp/vf-test.XXXXXXXX)
export PGHOST=127.0.0.1 PGPORT=55492 PGUSER=postgres PGDATABASE=postgres
cleanup() {
  if [[ -f "$tmp/data/postmaster.pid" ]]; then
    pg_ctl -D "$tmp/data" -m fast stop >/dev/null || return 1
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" > "$tmp/password"
export PGPASSWORD="$(cat "$tmp/password")"
initdb -U postgres -D "$tmp/data" --no-locale -E UTF8 --auth-local=trust --auth-host=scram-sha-256 --pwfile="$tmp/password" >/dev/null
pg_ctl -D "$tmp/data" -l "$tmp/db.log" -o "-p $PGPORT -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c wal_level=logical" start || { cat "$tmp/db.log"; exit 1; }
createdb vf_trial
createdb vf_restored
sql() { psql -X -q -v ON_ERROR_STOP=1 -d "$@"; }
sql vf_trial -f tests/sql/stubs.sql -f tests/sql/storage_stub.sql -f supabase/Instalacion_Nueva_2_26.sql -f tests/sql/vf.sql >/dev/null
for pair in 500:2 5000:5 20000:10; do
  n=${pair%:*}
  echo "Variantes $n · movimientos $((n*10)) · sesiones ${pair#*:}"
  sql vf_trial -c "set vf.benchmark='synthetic-only'" -v n="$n" -f tests/sql/bench.sql
  pids=()
  for ((j=0;j<${pair#*:};j++));do
    sql vf_trial -f tests/sql/readbench.sql >"$tmp/$j.out" &
    pids+=($!)
  done
  for pid in "${pids[@]}"; do wait "$pid"; done
  cat "$tmp"/*.out |grep 'Time:' |awk '{s+=$2;n++} END{print "ms promedio por consulta concurrente",s/n}'
done
