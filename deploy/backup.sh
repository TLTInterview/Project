#!/bin/sh
# Daily pg_dump with retention. Runs inside the `backup` container.
set -eu
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
while true; do
  STAMP=$(date +%Y%m%d-%H%M%S)
  FILE="/backups/pm-${STAMP}.dump"
  echo "[backup] writing ${FILE}"
  if pg_dump -h db -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f "${FILE}.partial"; then
    mv "${FILE}.partial" "$FILE"
    find /backups -name 'pm-*.dump' -mtime +"$RETENTION_DAYS" -delete
    echo "[backup] done"
  else
    echo "[backup] FAILED" >&2
    rm -f "${FILE}.partial"
  fi
  sleep 86400
done
