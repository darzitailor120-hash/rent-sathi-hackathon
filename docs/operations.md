# Running RentSathi

Monitoring, alerts, backups, restore and the routine jobs. For installing and releasing, see
[deployment.md](deployment.md).

## Health and status

| Endpoint | Who calls it | Answers |
|---|---|---|
| `GET /api/v1/health` | load balancer, uptime monitor (every minute) | 200 `{status: "ok", db: "up"}`, or 503 when the database is unreachable. |
| `GET /api/v1/health/ops` | uptime monitor (every 5 min), with `Authorization: Bearer $OPS_TOKEN` | The full status: worker heartbeat, counts and alerts. **503 on any critical alert.** Returns 404 when `OPS_TOKEN` is unset. |
| `GET /api/v1/admin/ops` | the dashboard (admin, finance, support) | The same status, shown as **System status** on Admin, Payouts and Failed jobs. |

The worker writes a heartbeat after every tick (every 5 s) into `worker_heartbeats`. A worker that has not ticked for
2 minutes is **stale**. One whose last 3 ticks failed is **failing**. Both are critical alerts, which is how a dead
worker gets noticed: it can't report itself, but the monitor polling `/health/ops` can.

## Logs

The API and worker write JSON lines to stdout (pino):
- Every request logs its method, URL, status, duration and request ID. The `x-request-id` header is accepted from
  the caller (8–64 characters) or generated, and it is returned on every response and included in error bodies.
- Cookies, `Authorization` headers and password fields are redacted.
- Request bodies are not logged.

Ship stdout to your log store. Search by `req.id` (or `requestId`) to follow one request.

## Errors

Every unexpected error (a 500 response, a failed worker tick, an unhandled rejection) is logged at `error` level with
the request ID and the `RELEASE`. When `ERROR_WEBHOOK_URL` is set, a small JSON report is also POSTed to it: name,
message, the top of the stack trace, the route and the request ID, with no request data. Point it at your error
tracker's ingestion endpoint or at a small relay (Sentry, Slack, an incident tool).

## Alerts

| Condition | Where it shows | Severity | What to do |
|---|---|---|---|
| Worker stale, failing or never seen | `/health/ops` 503 | critical | Check the worker's logs (`worker tick failed`) and the database. Restart it. Jobs are idempotent, so nothing runs twice. |
| Expired holds still blocking stock | `/health/ops`, `ops alert` log | critical | The worker isn't expiring holds. Fix the worker. Holds release on the next tick. |
| Refund failed after 5 attempts | `/health/ops`, `finance attention needed` | critical | Finance retries it from **Refunds**. The provider key is reused, so a retry can't pay twice. |
| Refund pending for over an hour | `/health/ops`, `ops alert` | warning | Check the provider's status, then retry. |
| Payout not sent after 15 minutes | `/health/ops`, `finance attention needed` | critical | Finance presses **Retry** on **Payouts** (same provider key, pays once). |
| Reconciliation found issues | `/health/ops`, `finance attention needed` | critical | Open **Payouts → Daily reconciliation**. Each issue names the payment, refund or payout. |
| No reconciliation in the last day | `/health/ops` | warning | The worker runs it once per Pakistan day. Check the worker, or press **Run now**. |
| Background jobs failed (emails, alerts) | `/health/ops`, **Failed jobs** | warning | Fix the cause, then **Replay**. |
| Job backlog over 10 minutes | `/health/ops` | warning | The worker is slow or stopped. |

The worker also writes an `ops.alert` outbox job once an hour for each active alert kind; it shows in the logs as
`ops alert`. Set log alerts on the messages `ops alert`, `finance attention needed`, `worker tick failed` and
`error in api` to page the on-call person.

Payment mismatches are caught by the daily reconciliation. It checks that:
- every succeeded payment, refund and paid payout has its ledger posting
- the ledger balances
- there are no stale refunds, stuck holds or failed jobs

## Backups

```bash
pnpm db:backup      # backend/scripts/backup.sh
```

This writes `BACKUP_DIR/<UTC time>/` (default `backend/.data/backups`) containing:
- `db.dump`: a `pg_dump` custom-format file, taken as a consistent snapshot while the app keeps running
- `uploads.tar.gz`: everything in `UPLOAD_DIR`
- `manifest.json`: SHA-256 of both files, plus a fingerprint (latest migration, row counts of the key tables, and
  ledger debit and credit totals)

It keeps the newest `BACKUP_KEEP` (default 14) and picks PostgreSQL client tools at least as new as the server (or
`PG_BIN`).

**Schedule** it at least daily, for example a cron job at 02:30 Pakistan time. Copy each backup **off the host**
(object storage with versioning). With a managed database, also enable the provider's point-in-time recovery. The
dump is the portable, tested copy; PITR covers the hours in between.

Backups contain encrypted fields. Restoring them is only useful together with the same `SESSION_SECRET`, so store
that separately.

## Restore

```bash
# Restore into a new database and verify it. Never touches the live one.
pnpm db:restore <backup folder> postgresql://user:pass@host:5432/rentsathi_restored [--uploads-to /path]
```

`restore.sh` does the following:
1. Checks both files against their checksums, and refuses a damaged backup.
2. Creates the target database if needed.
3. Restores it with `pg_restore --exit-on-error`.
4. Unpacks the uploads (into `<backup>/restored-uploads` unless `--uploads-to` is given).
5. **Verifies** the restored database against the manifest: same migration, same row counts, same ledger totals, and
   a balanced ledger.

Restoring over the database in `DATABASE_URL` is refused unless you pass `--replace-live`.

**Disaster recovery** (the live database is lost):
1. Stop the API and worker.
2. Restore into a fresh database, either with `--replace-live` or by restoring elsewhere and pointing `DATABASE_URL`
   at it.
3. Restore the uploads into `UPLOAD_DIR`.
4. Start the worker and API.
5. Run reconciliation (**Payouts → Run now**).
6. Compare payments and refunds since the backup with the payment provider's dashboard: anything the provider has
   that the database doesn't must be re-applied from the provider's event history.

**Restore drill:** `pnpm db:restore-check` backs up the current database, restores it into
`<db>_restore_check`, verifies it, checks that every uploaded file came back, and cleans up. Run it weekly against a
copy of a production backup on a separate host. It last passed on the demo data: 12 tables, 51 files, ledger
balanced.

## Routine jobs (worker)

Every 5 seconds the worker runs these steps. Each is idempotent and safe on several workers at once:
1. Expire unpaid holds (releasing stock and van slots).
2. Custody deadlines: due-soon reminders, overdue escalation, claim-window close, extension expiry.
3. Retry due refunds.
4. Reconcile once per Pakistan day.
5. Raise ops alerts once an hour.
6. Deliver outbox jobs (emails, alerts).

Jobs that still fail after 8 attempts (with backoff up to an hour) appear under **Failed jobs** (admin), where they can be replayed.
