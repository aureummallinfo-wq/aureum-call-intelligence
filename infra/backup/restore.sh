#!/usr/bin/env bash
set -euo pipefail

# Aureum Call Intelligence — Database Restore Script
# Usage: ./restore.sh /path/to/aureum_YYYYMMDD_HHMMSS.dump

if [ $# -eq 0 ]; then
  echo "Usage: $0 <backup-file>"
  echo "  Supports .dump (pg_restore) and .sql.gz (psql)"
  exit 1
fi

BACKUP_FILE="$1"
DB_HOST="${POSTGRES_HOST:-localhost}"
DB_PORT="${POSTGRES_PORT:-5432}"
DB_NAME="${POSTGRES_DB:-aureum}"
DB_USER="${POSTGRES_USER:-aureum}"

if [ ! -f "$BACKUP_FILE" ]; then
  echo "ERROR: File not found: $BACKUP_FILE"
  exit 1
fi

echo "WARNING: This will overwrite the database '$DB_NAME'."
echo "Press Ctrl+C within 5 seconds to abort..."
sleep 5

echo "[$(date)] Starting restore from: $BACKUP_FILE"

if [[ "$BACKUP_FILE" == *.dump ]]; then
  PGPASSWORD="${POSTGRES_PASSWORD}" pg_restore \
    -h "$DB_HOST" \
    -p "$DB_PORT" \
    -U "$DB_USER" \
    -d "$DB_NAME" \
    --clean \
    --if-exists \
    --no-owner \
    --verbose \
    "$BACKUP_FILE" 2>&1
elif [[ "$BACKUP_FILE" == *.sql.gz ]]; then
  gunzip -c "$BACKUP_FILE" | PGPASSWORD="${POSTGRES_PASSWORD}" psql \
    -h "$DB_HOST" \
    -p "$DB_PORT" \
    -U "$DB_USER" \
    -d "$DB_NAME" 2>&1
else
  echo "ERROR: Unsupported file format. Use .dump or .sql.gz"
  exit 1
fi

echo "[$(date)] Restore complete."
