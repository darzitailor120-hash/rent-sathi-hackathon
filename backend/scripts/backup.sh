#!/usr/bin/env bash
# Online backup of the database and uploaded files.
#   DATABASE_URL   database to back up (required)
#   UPLOAD_DIR     uploads folder (default: backend/uploads)
#   BACKUP_DIR     where backups go (default: backend/.data/backups)
#   BACKUP_KEEP    how many backups to keep (default: 14)
# Produces BACKUP_DIR/<UTC timestamp>/{db.dump, uploads.tar.gz, manifest.json}.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/pg-env.sh"
backend=$(cd "$here/.." && pwd)

: "${DATABASE_URL:?DATABASE_URL is required}"
url=$(libpq_url "$DATABASE_URL")
uploads=${UPLOAD_DIR:-$backend/uploads}
[[ "$uploads" = /* ]] || uploads="$backend/../$uploads"
root=${BACKUP_DIR:-$backend/.data/backups}
keep=${BACKUP_KEEP:-14}
stamp=$(date -u +%Y%m%dT%H%M%SZ)
out="$root/$stamp"
mkdir -p "$out"

check_versions "$url"
# Custom format: compressed, restorable table by table, consistent snapshot while the app keeps running.
"$(pg_tool pg_dump)" --format=custom --no-owner --no-privileges --file="$out/db.dump" "$url"
fingerprint "$url" > "$out/fingerprint.json"
if [[ -d "$uploads" ]]; then tar -czf "$out/uploads.tar.gz" -C "$uploads" .; else tar -czf "$out/uploads.tar.gz" --files-from /dev/null; fi

cat > "$out/manifest.json" <<JSON
{
  "createdAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "database": "$(db_name "$url")",
  "release": "${RELEASE:-unknown}",
  "pgDump": "$("$(pg_tool pg_dump)" --version)",
  "sha256": {
    "db.dump": "$(sha256sum "$out/db.dump" | cut -d' ' -f1)",
    "uploads.tar.gz": "$(sha256sum "$out/uploads.tar.gz" | cut -d' ' -f1)"
  },
  "fingerprint": $(cat "$out/fingerprint.json")
}
JSON
rm "$out/fingerprint.json"

# Retention: drop the oldest beyond BACKUP_KEEP.
ls -1d "$root"/*/ 2>/dev/null | sort | head -n -"$keep" | xargs -r rm -rf
echo "$out"
