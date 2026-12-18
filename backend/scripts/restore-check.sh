#!/usr/bin/env bash
# The tested restore drill: back up the current database, restore it into a scratch database, verify, clean up.
# Run it regularly (e.g. weekly) against production backups on a separate host.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/pg-env.sh"
: "${DATABASE_URL:?DATABASE_URL is required}"
scratch=$(with_db "$DATABASE_URL" "$(db_name "$DATABASE_URL")_restore_check")
dir=$(BACKUP_DIR="${BACKUP_DIR:-$here/../.data/backups}" "$here/backup.sh")
echo "backup: $dir"
cleanup() { "$(pg_tool psql)" "$(with_db "$DATABASE_URL" postgres)" -qc "DROP DATABASE IF EXISTS \"$(db_name "$scratch")\" WITH (FORCE)"; rm -rf "$dir/restored-uploads"; }
trap cleanup EXIT
"$here/restore.sh" "$dir" "$scratch"
files_in_backup=$(tar -tzf "$dir/uploads.tar.gz" | grep -vc '/$' || true)
files_restored=$(find "$dir/restored-uploads" -type f | wc -l)
[[ "$files_in_backup" == "$files_restored" ]] || { echo "uploads: $files_in_backup in backup, $files_restored restored" >&2; exit 1; }
echo "Restore drill passed ($files_restored uploaded files)."
