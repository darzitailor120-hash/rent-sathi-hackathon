#!/usr/bin/env bash
# Restores a backup into a database and verifies it against the backup's manifest.
#   restore.sh <backup dir> <target DATABASE_URL> [--uploads-to <dir>] [--replace-live]
# The target is created if missing and must be empty or a previous restore target. Restoring over the database in
# DATABASE_URL (the live one) needs --replace-live. Uploads go to --uploads-to (default: <backup dir>/restored-uploads).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/pg-env.sh"

backup=${1:?usage: restore.sh <backup dir> <target DATABASE_URL> [--uploads-to dir] [--replace-live]}
target=$(libpq_url "${2:?target DATABASE_URL required}")
shift 2
uploads_to="$backup/restored-uploads"
replace_live=no
while [[ $# -gt 0 ]]; do
  case $1 in
    --uploads-to) uploads_to=$2; shift 2 ;;
    --replace-live) replace_live=yes; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done

[[ -f "$backup/manifest.json" && -f "$backup/db.dump" ]] || { echo "$backup is not a backup folder" >&2; exit 1; }
if [[ -n "${DATABASE_URL:-}" && "$(libpq_url "$DATABASE_URL")" == "$target" && $replace_live != yes ]]; then
  echo "Refusing to restore over the live database. Restore elsewhere, or pass --replace-live after stopping the app." >&2
  exit 1
fi

# Integrity first: never restore a damaged file.
for f in db.dump uploads.tar.gz; do
  want=$(grep -A3 '"sha256"' "$backup/manifest.json" | grep "\"$f\"" | grep -oE '[0-9a-f]{64}')
  have=$(sha256sum "$backup/$f" | cut -d' ' -f1)
  [[ "$want" == "$have" ]] || { echo "$f checksum mismatch: backup is damaged" >&2; exit 1; }
done

name=$(db_name "$target")
admin=$(with_db "$target" postgres)
psql=$(pg_tool psql)
if [[ $replace_live == yes ]]; then
  "$psql" "$admin" -qc "DROP DATABASE IF EXISTS \"$name\" WITH (FORCE)"
fi
"$psql" "$admin" -Atc "SELECT 1 FROM pg_database WHERE datname = '$name'" | grep -q 1 || "$psql" "$admin" -qc "CREATE DATABASE \"$name\""
check_versions "$target"
"$(pg_tool pg_restore)" --clean --if-exists --no-owner --no-privileges --exit-on-error --dbname="$target" "$backup/db.dump"

mkdir -p "$uploads_to"
tar -xzf "$backup/uploads.tar.gz" -C "$uploads_to"

# Verify: same migration, same row counts, same ledger totals, ledger balanced.
expected=$(python3 -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1]))["fingerprint"], sort_keys=True))' "$backup/manifest.json")
actual=$(fingerprint "$target" | python3 -c 'import json,sys; print(json.dumps(json.load(sys.stdin), sort_keys=True))')
if [[ "$expected" != "$actual" ]]; then
  echo "Restore verification FAILED" >&2
  echo "expected: $expected" >&2
  echo "actual:   $actual" >&2
  exit 1
fi
python3 -c 'import json,sys; l=json.loads(sys.argv[1])["ledger"]; sys.exit(0 if l["debits"]==l["credits"] else 1)' "$actual" || { echo "Restored ledger is unbalanced" >&2; exit 1; }
echo "Restore verified: $actual"
