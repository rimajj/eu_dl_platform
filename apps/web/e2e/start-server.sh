#!/usr/bin/env bash
# Startet für die E2E-Tests eine frische Datenbank (synthetische Demo-Daten) und die API, die auch die gebaute PWA ausliefert.
set -euo pipefail
cd "$(dirname "$0")/../../api"
ADMIN_ROOT="${E2E_ADMIN_URL:-postgres://postgres:dev@localhost:5432/postgres}"
DB=chacra_e2e
psql "$ADMIN_ROOT" -qc "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB" >/dev/null
export ADMIN_DATABASE_URL="${ADMIN_ROOT%/*}/$DB"
export DATABASE_URL="$(echo "$ADMIN_DATABASE_URL" | sed -E 's#//[^@]+@#//chacra_app:change-me@#')"
export STORAGE_DIR=/tmp/chacra-e2e-files TRACES_MODE=mock LOG_LEVEL=warn PORT=3100 WEB_DIST="$(cd ../web/dist && pwd)"
npx tsx src/migrate.ts
npx tsx src/seed.ts
exec npx tsx src/main.ts
