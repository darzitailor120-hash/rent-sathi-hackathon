# Shared by backup.sh and restore.sh. Picks PostgreSQL client tools at least as new as the server,
# and turns a Prisma DATABASE_URL into one libpq accepts (drops ?schema=…).
set -euo pipefail

pg_tool() {
  local name=$1
  if [[ -n "${PG_BIN:-}" ]]; then echo "$PG_BIN/$name"; return; fi
  local newest
  newest=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)
  if [[ -n "$newest" && -x "$newest/$name" ]]; then echo "$newest/$name"; else command -v "$name"; fi
}

libpq_url() { # strip Prisma-only query parameters
  local url=$1
  echo "${url%%\?*}"
}

db_name() { local u=${1%%\?*}; echo "${u##*/}"; }
with_db() { local u=${1%%\?*}; echo "${u%/*}/$2"; }

check_versions() { # client major must be >= server major, or pg_dump refuses / restores badly
  local url=$1 client server
  client=$("$(pg_tool pg_dump)" --version | grep -oE '[0-9]+' | head -1)
  server=$("$(pg_tool psql)" "$url" -Atc "SHOW server_version_num" | cut -c1-2)
  if (( client < server )); then
    echo "pg_dump $client is older than the server ($server). Install newer client tools or set PG_BIN." >&2
    exit 1
  fi
}

# Row counts and money totals that a restore must reproduce exactly.
fingerprint() {
  local url=$1
  "$(pg_tool psql)" "$url" -Atc "
    SELECT json_build_object(
      'migration', (SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name DESC LIMIT 1),
      'tables', (SELECT json_object_agg(t, n) FROM (
        SELECT 'users' t, count(*) n FROM users UNION ALL
        SELECT 'organizations', count(*) FROM organizations UNION ALL
        SELECT 'listings', count(*) FROM listings UNION ALL
        SELECT 'units', count(*) FROM units UNION ALL
        SELECT 'bookings', count(*) FROM bookings UNION ALL
        SELECT 'allocations', count(*) FROM allocations UNION ALL
        SELECT 'payments', count(*) FROM payments UNION ALL
        SELECT 'refunds', count(*) FROM refunds UNION ALL
        SELECT 'payouts', count(*) FROM payouts UNION ALL
        SELECT 'evidence', count(*) FROM evidence UNION ALL
        SELECT 'ledger_entries', count(*) FROM ledger_entries UNION ALL
        SELECT 'audit_events', count(*) FROM audit_events) x),
      'ledger', (SELECT json_build_object('debits', COALESCE(SUM(amount) FILTER (WHERE direction = 'DEBIT'), 0), 'credits', COALESCE(SUM(amount) FILTER (WHERE direction = 'CREDIT'), 0)) FROM ledger_entries)
    )"
}
