#!/usr/bin/env bash
# Instala una base nueva y conserva cualquier base preexistente.
set -euo pipefail
cd "$(dirname "$0")/.."
db="${1:-vestiflow_local}"
[[ "$db" =~ ^vestiflow_[a-z0-9_]{1,40}$ ]] || { echo "Usa un nombre local vestiflow_ seguido de letras minúsculas, dígitos o guiones bajos."; exit 1; }
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
export PGHOST=127.0.0.1 PGDATABASE=postgres
createdb "$db" || { echo "No se creó la base. Las bases existentes se conservan."; exit 1; }
psql -X -v ON_ERROR_STOP=1 -d "$db" -f tests/sql/stubs.sql -f tests/sql/storage_stub.sql -f supabase/Instalacion_Nueva_2_25.sql
echo "Instalación local completada en $db"
