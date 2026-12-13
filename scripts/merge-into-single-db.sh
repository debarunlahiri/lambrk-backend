#!/bin/bash
# One-time: copy an old database (default: lambrk_node) into the single "lambrk" database.
#   ./scripts/merge-into-single-db.sh [old_db_name ...]
# The old database is left untouched (delete it yourself once you've checked the data).
# Needs psql + pg_dump. Run it BEFORE the first ./run.sh on the new code, or on an empty "lambrk".
set -e
cd "$(dirname "$0")/.."
while IFS='=' read -r key value; do
  case "$key" in POSTGRES_*) value="${value%\"}"; value="${value#\"}"; export "$key=$value";; esac
done < <(grep -E '^POSTGRES_' .env 2>/dev/null || true)

HOST="${POSTGRES_HOST:-localhost}"; PORT="${POSTGRES_PORT:-5432}"; USER_="${POSTGRES_USER:-lambrk_user}"
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
TARGET="lambrk"
OLD=("$@"); [ ${#OLD[@]} -eq 0 ] && OLD=(lambrk_node)
psql_() { psql -h "$HOST" -p "$PORT" -U "$USER_" -tAq "$@"; }

[ -n "$(psql_ -d postgres -c "SELECT 1 FROM pg_database WHERE datname='$TARGET'")" ] || { echo "Creating database $TARGET"; psql_ -d postgres -c "CREATE DATABASE $TARGET"; }

for db in "${OLD[@]}"; do
  [ "$db" = "$TARGET" ] && continue
  if [ -z "$(psql_ -d postgres -c "SELECT 1 FROM pg_database WHERE datname='$db'")" ]; then echo "Skipping $db (not found)"; continue; fi
  tables=$(psql_ -d "$TARGET" -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")
  if [ "$tables" != "0" ]; then echo "Skipping $db: $TARGET already has $tables tables (restore only into an empty database)"; continue; fi
  echo "Copying $db -> $TARGET ..."
  pg_dump -h "$HOST" -p "$PORT" -U "$USER_" --no-owner --no-privileges "$db" | psql -h "$HOST" -p "$PORT" -U "$USER_" -q -d "$TARGET" -v ON_ERROR_STOP=1 >/dev/null
  echo "Done: $db copied into $TARGET"
done
echo "Now run ./run.sh (it adds any new tables with prisma db push)."
