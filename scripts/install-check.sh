#!/usr/bin/env bash
# Fresh install + restart drill (release checklist):
#   1. copy the source (no node_modules, builds, data or .env) to a temporary folder
#   2. pnpm install --frozen-lockfile, then build everything (API bundle + the web app)
#   3. migrate and seed a scratch database (<db>_install_check)
#   4. start the production API + worker, book and pay a rental
#   5. stop both with SIGTERM, start them again, and check the booking, ledger and outbox survived unchanged
# Configuration comes from the caller's environment (run via `pnpm install-check`, which loads .env).
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
: "${DATABASE_URL:?DATABASE_URL is required}"
port=${CHECK_PORT:-4400}
work=$(mktemp -d "${TMPDIR:-/tmp}/rentsathi-install-XXXX")
base=${DATABASE_URL%%\?*}
db_url="${base%/*}/$(basename "$base")_install_check"
api="http://localhost:$port/api/v1"
jar="$work/cookies.txt"
pids=()
psql_bin=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)/psql
[[ -x "$psql_bin" ]] || psql_bin=$(command -v psql)

log() { printf '\n== %s\n' "$*"; }
stop_all() { for p in "${pids[@]:-}"; do [[ -n "$p" ]] && kill -TERM "$p" 2>/dev/null || true; done; for p in "${pids[@]:-}"; do [[ -n "$p" ]] && wait "$p" 2>/dev/null || true; done; pids=(); }
cleanup() {
  stop_all
  "$psql_bin" "${base%/*}/postgres" -qc "DROP DATABASE IF EXISTS \"$(basename "$db_url")\" WITH (FORCE)" || true
  [[ "${KEEP_WORKDIR:-}" == 1 ]] || rm -rf "$work"
}
trap cleanup EXIT

log "copy source to $work"
tar -C "$repo" -cf - \
  --exclude=node_modules --exclude='.next' --exclude='.next-e2e*' --exclude=dist --exclude=.data \
  --exclude='backend/uploads/*' --exclude=test-results --exclude="playwright-report*" --exclude='.env' --exclude='.env.local' . \
  | tar -C "$work" -xf -
mkdir -p "$work/backend/uploads"

log "install (frozen lockfile)"
(cd "$work" && pnpm install --frozen-lockfile --reporter=silent)

log "build"
# Next.js must build with NODE_ENV=production (a development value breaks prerendering).
(cd "$work" && NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 pnpm -s build > "$work/build.log" 2>&1) || { tail -40 "$work/build.log"; exit 1; }
ls "$work/backend/dist/server.js" "$work/backend/dist/worker.js" "$work/userapp/.next/BUILD_ID" > /dev/null

log "database $(basename "$db_url"): create, migrate, seed"
"$psql_bin" "${base%/*}/postgres" -qc "DROP DATABASE IF EXISTS \"$(basename "$db_url")\" WITH (FORCE)"
"$psql_bin" "${base%/*}/postgres" -qc "CREATE DATABASE \"$(basename "$db_url")\""
export DATABASE_URL=$db_url API_PORT=$port UPLOAD_DIR="$work/backend/uploads" MAIL_DIR="$work/mail" RELEASE=install-check
(cd "$work/backend" && npx prisma migrate deploy > /dev/null && npx tsx prisma/seed.ts | tail -1)

start() {
  (cd "$work/backend" && exec node dist/server.js) > "$work/api.log" 2>&1 & pids+=($!)
  (cd "$work/backend" && exec node dist/worker.js) > "$work/worker.log" 2>&1 & pids+=($!)
  for _ in $(seq 1 40); do curl -sf "$api/health" > /dev/null && return; sleep 0.5; done
  echo "API did not start"; tail -20 "$work/api.log"; exit 1
}
post() { curl -sf -b "$jar" -c "$jar" -H "Origin: ${USERAPP_ORIGIN}" -H 'content-type: application/json' -H "Idempotency-Key: $(cat /proc/sys/kernel/random/uuid)" -X POST "$api/$1" -d "${2:-{\}}"; }
get() { curl -sf -b "$jar" -c "$jar" -H "Origin: ${USERAPP_ORIGIN}" "$api/$1"; }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

log "start production API + worker"
start

log "book and pay a rental"
post auth/login '{"email":"renter@demo.rentsathi.pk","password":"rentsathi-demo-123"}' > /dev/null
listing=$(get listings/tripod-screen-100in-bwp | json 'd["id"]')
read -r start_at end_at < <(python3 -c "
from datetime import datetime, timedelta, timezone
pk = datetime.now(timezone.utc) + timedelta(hours=5)
d = datetime(pk.year, pk.month, pk.day, tzinfo=timezone.utc) + timedelta(days=5, hours=14-5)
print(d.isoformat().replace('+00:00','Z'), (d+timedelta(hours=3)).isoformat().replace('+00:00','Z'))")
quote=$(post quotes "{\"items\":[{\"listingId\":\"$listing\",\"quantity\":1}],\"start\":\"$start_at\",\"end\":\"$end_at\"}")
booking=$(post bookings "{\"quoteId\":\"$(echo "$quote" | json 'd["id"]')\",\"policyVersion\":\"$(echo "$quote" | json 'd["policy"]["version"]')\",\"acceptPolicy\":true}" | json 'd["bookingId"]')
session=$(post "bookings/$booking/payment" | json 'd["sessionId"]')
post "dev/payments/$session/complete" '{"outcome":"success"}' > /dev/null
for _ in $(seq 1 20); do [[ $(get "bookings/$booking" | json 'd["status"]') == CONFIRMED ]] && break; sleep 0.5; done
snapshot() {
  "$psql_bin" "${db_url}" -Atc "SELECT (SELECT status FROM bookings WHERE id = '$booking'),
    (SELECT count(*) FROM ledger_transactions WHERE booking_id = '$booking'),
    (SELECT SUM(CASE WHEN direction='DEBIT' THEN amount ELSE -amount END) FROM ledger_entries),
    (SELECT count(*) FROM outbox WHERE dedupe_key LIKE '%$booking%'),
    (SELECT count(*) FROM allocations WHERE booking_id = '$booking' AND state = 'RESERVED')"
}
sleep 6 # let the worker tick and send the confirmation
before=$(snapshot)
echo "booking $booking: $before"
[[ "$before" == CONFIRMED\|1\|0\|*\|1 ]] || { echo "unexpected state before restart: $before"; exit 1; }

grep -rlq "INV-.*\.pdf" "$work/mail" || { echo "no invoice email was sent"; ls "$work/mail"; tail -20 "$work/worker.log"; exit 1; }

log "restart (SIGTERM, then start again)"
stop_all
grep -q '"API stopping"' "$work/api.log" && grep -q '"worker stopping"' "$work/worker.log" || { echo "graceful shutdown not logged"; exit 1; }
start
sleep 12 # two worker ticks
after=$(snapshot)
echo "after restart: $after"
[[ "$after" == "$before" ]] || { echo "state changed across restart: $before → $after"; exit 1; }
[[ $(get "bookings/$booking" | json 'd["status"]') == CONFIRMED ]]
beat=$("$psql_bin" "$db_url" -Atc "SELECT consecutive_failures FROM worker_heartbeats WHERE name = 'worker'")
[[ "$beat" == 0 ]] || { echo "worker heartbeat shows failures: $beat"; tail -20 "$work/worker.log"; exit 1; }

log "install check passed"
