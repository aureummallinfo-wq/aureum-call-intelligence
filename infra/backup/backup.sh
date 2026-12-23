#!/usr/bin/env bash
set -euo pipefail

# Aureum Call Intelligence — Database Backup Script
# Run via cron: 0 2 * * * /opt/aureum/backup.sh

BACKUP_DIR="${BACKUP_DIR:-/var/backups/aureum}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
DB_HOST="${POSTGRES_HOST:-localhost}"
DB_PORT="${POSTGRES_PORT:-5432}"
DB_NAME="${POSTGRES_DB:-aureum}"
DB_USER="${POSTGRES_USER:-aureum}"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="${BACKUP_DIR}/aureum_${TIMESTAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"

echo "[$(date)] Starting backup..."

# Full database dump with compression
PGPASSWORD="${POSTGRES_PASSWORD}" pg_dump \
  -h "$DB_HOST" \
  -p "$DB_PORT" \
  -U "$DB_USER" \
  -d "$DB_NAME" \
  --format=custom \
  --compress=9 \
  --no-owner \
  --verbose \
  -f "${BACKUP_DIR}/aureum_${TIMESTAMP}.dump" 2>&1

# Also create a plain SQL backup for portability
PGPASSWORD="${POSTGRES_PASSWORD}" pg_dump \
  -h "$DB_HOST" \
  -p "$DB_PORT" \
  -U "$DB_USER" \
  -d "$DB_NAME" \
  --no-owner \
  | gzip > "$BACKUP_FILE" 2>&1

BACKUP_SIZE=$(du -h "$BACKUP_FILE" | cut -f1)
echo "[$(date)] Backup complete: $BACKUP_FILE ($BACKUP_SIZE)"

# Retention cleanup is destructive and intentionally opt-in. Review old
# backups and obtain approval before enabling it.
if [ "${PRUNE_BACKUPS:-false}" = "true" ]; then
  [[ "$RETENTION_DAYS" =~ ^[1-9][0-9]*$ ]] || { echo "Invalid RETENTION_DAYS" >&2; exit 1; }
  find "$BACKUP_DIR" -name "aureum_*.sql.gz" -mtime "+${RETENTION_DAYS}" -delete
  find "$BACKUP_DIR" -name "aureum_*.dump" -mtime "+${RETENTION_DAYS}" -delete
fi

REMAINING=$(find "$BACKUP_DIR" -name "aureum_*" | wc -l)
echo "[$(date)] ${REMAINING} backup files retained."

# Optional: upload to S3
if [ -n "${S3_BACKUP_BUCKET:-}" ]; then
  aws s3 cp "$BACKUP_FILE" "s3://${S3_BACKUP_BUCKET}/db-backups/" --storage-class STANDARD_IA
  aws s3 cp "${BACKUP_DIR}/aureum_${TIMESTAMP}.dump" "s3://${S3_BACKUP_BUCKET}/db-backups/" --storage-class STANDARD_IA
  echo "[$(date)] Uploaded to S3: s3://${S3_BACKUP_BUCKET}/db-backups/"
fi

echo "[$(date)] Backup job finished."
