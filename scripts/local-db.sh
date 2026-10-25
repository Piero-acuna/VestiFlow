#!/usr/bin/env bash
# Vestiflow — base de datos LOCAL desechable para PROBAR migraciones y funciones SQL.
# Usa un Postgres instalado en tu máquina (sin Docker) con stubs mínimos de Supabase
# (auth.users, auth.uid(), roles anon/authenticated/service_role, esquema storage).
# NUNCA lo apuntes a producción: BORRA y recrea la base indicada.
#
# Uso:   PGUSER=postgres ./scripts/local-db.sh [nombre_db]     (por defecto: vestiflow_local)
# Deja la base lista con TODAS las migraciones (0001..0035) y abre sus datos para que
# puedas explorarla con:  psql -d vestiflow_local
# Para correr además las pruebas de ropa:  PGUSER=postgres ./tests/sql/run_apparel.sh
#
# Para correr la APP completa contra una base local con Supabase de verdad
# (Auth + Storage + API), ver docs/BASE_DE_DATOS_LOCAL.md (Supabase CLI + Docker).
set -u
DB="${1:-vestiflow_local}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
P="psql -q -v ON_ERROR_STOP=0 -d $DB"
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB" || { echo "No pude conectar a Postgres (¿PGUSER/PGHOST?)"; exit 1; }
$P -f "$ROOT/tests/sql/stubs.sql" 2>&1 | grep -i error
$P -f "$ROOT/tests/sql/storage_stub.sql" 2>&1 | grep -i error
fail=0
for f in $(ls "$ROOT"/supabase/migrations/00*.sql | sort); do
  out=$($P -f "$f" 2>&1 | grep -iE "error|fatal" | head -3)
  if [ -n "$out" ]; then echo "✗ $(basename "$f"): $out"; fail=1; else echo "✓ $(basename "$f")"; fi
done
[ $fail = 0 ] && echo "Listo: base '$DB' con todas las migraciones aplicadas." || echo "Hubo errores arriba."
