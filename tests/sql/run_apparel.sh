#!/usr/bin/env bash
# Aplica TODAS las migraciones (0001–0035) a un Postgres LOCAL desechable y corre tests_apparel.sql.
# Uso: PGUSER=postgres ./tests/sql/run_apparel.sh   (desde la raíz del proyecto). NO usar contra producción.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"; ROOT="$DIR/../.."; DB=t_apparel
P="psql -q -v ON_ERROR_STOP=0 -d $DB"
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1
$P -f "$DIR/stubs.sql" 2>&1 | grep -i error
$P -f "$DIR/storage_stub.sql" 2>&1 | grep -i error
for f in $(ls "$ROOT"/supabase/migrations/00*.sql | sort); do
  $P -f "$f" 2>&1 | grep -i error | grep -v "products_unit_type_check\|already exists"
done
psql -d $DB -f "$DIR/tests_apparel.sql" 2>&1 | grep -v "^$\|^INSERT\|^UPDATE\|^DELETE\|^SET\|^CREATE"
