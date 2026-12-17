#!/usr/bin/env bash
# Tägliche Sicherung: pg_dump (komprimiert) + Dateiablage. Aufbewahrung: täglich BACKUP_KEEP_DAYS Tage,
# monatlich (1. des Monats) BACKUP_KEEP_MONTHS Monate (Standard 60 = 5 Jahre, EUDR Art. 12).
# Nutzung: backup.sh once | loop | restore <datei.dump>
set -euo pipefail
DB_HOST="${DB_HOST:-db}" DB_NAME="${DB_NAME:-chacra}" DB_USER="${DB_USER:-postgres}" DIR="${BACKUP_DIR:-/backups}"
mkdir -p "$DIR/daily" "$DIR/monthly"

once() {
  local ts; ts="$(date -u +%Y%m%dT%H%M%SZ)"
  pg_dump -h "$DB_HOST" -U "$DB_USER" -d "$DB_NAME" -Fc -Z 6 -f "$DIR/daily/chacra-$ts.dump.part"
  mv "$DIR/daily/chacra-$ts.dump.part" "$DIR/daily/chacra-$ts.dump"
  if [ -d /data/files ]; then tar -C /data -czf "$DIR/daily/files-$ts.tar.gz" files; fi
  sha256sum "$DIR/daily/"*"$ts"* > "$DIR/daily/SHA256-$ts.txt"
  if [ "$(date -u +%d)" = "01" ]; then cp "$DIR/daily/"*"$ts"* "$DIR/monthly/"; fi
  find "$DIR/daily" -type f -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
  find "$DIR/monthly" -type f -mtime +"$(( ${BACKUP_KEEP_MONTHS:-60} * 31 ))" -delete
  echo "backup ok $ts"
}

case "${1:-once}" in
  once) once ;;
  loop)
    until pg_isready -h "$DB_HOST" -U "$DB_USER" >/dev/null 2>&1; do sleep 5; done
    while true; do
      if [ "$(date -u +%H)" = "$(printf %02d "${BACKUP_HOUR:-3}")" ]; then once || echo "backup FAILED"; sleep 3600; fi
      sleep 300
    done ;;
  restore)
    f="${2:?Datei angeben}"
    echo "Stelle $f in $DB_NAME wieder her (bestehende Objekte werden ersetzt)…"
    pg_restore -h "$DB_HOST" -U "$DB_USER" -d "$DB_NAME" --clean --if-exists --no-owner "$f" ;;
  *) echo "once|loop|restore <datei>"; exit 1 ;;
esac
