# Deploying RentSathi

This guide covers a single-region deployment on Linux hosts or containers you manage. Read
[production-integrations.md](production-integrations.md) first: **online payments are not connected to a
real provider yet, so the API refuses to start in production mode until they are.** Email needs `SMTP_URL`. Everything below has been rehearsed by
`pnpm install-check` (fresh install, production build, start, restart).

## What runs

| Process | Command | Port | Instances |
|---|---|---|---|
| API | `pnpm start:api` (`node backend/dist/server.js`) | `API_PORT` (4000) | 1 or more, stateless |
| Worker | `pnpm start:worker` (`node backend/dist/worker.js`) | none | 1 or more; jobs use `SKIP LOCKED` and are idempotent |
| Web app (renter, `/owner`, `/admin`) | `pnpm start:userapp` (`next start -p 3000`) | 3000 | 1 or more |
| PostgreSQL 17 | managed service recommended | 5432 | primary, plus a standby if available |

Uploaded files (listing photos, verification documents, evidence) live in `UPLOAD_DIR` on local disk. With more
than one API instance, that folder must be shared storage (an NFS or EFS mount, for example) or the API must run on
a single host. See [production-integrations.md](production-integrations.md#file-storage).

Put both web origins under **one registrable domain**, for example `rentsathi.pk` and `api.rentsathi.pk`. The
session cookie is `SameSite=Lax`, so the web app only sends it to the API when it is the same
site.

## Requirements

- Node.js 22.9 or newer, and pnpm 11 (`corepack enable`).
- PostgreSQL 17 with the `pg_trgm`, `btree_gist`, `citext`, `cube`, `earthdistance` and `pgcrypto` extensions
  (all standard contrib modules). Migrations create them, so the
  migration user needs permission to `CREATE EXTENSION`.
- PostgreSQL client tools of the same or a newer major version, for backups.
- A TLS-terminating reverse proxy (nginx, Caddy, or a load balancer) in front of both web processes.

## Configuration

Set these as real environment variables. In production, do not ship a `.env` file.

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | yes | `production` for the API, worker and web app, **at build time and at run time**. A `development` value breaks the Next.js build. |
| `DATABASE_URL` | yes | Application user. Must not be the local demo credentials (the API refuses). |
| `SESSION_SECRET` | yes | At least 32 random characters. **This is also the master key** for encrypted fields (delivery addresses, IBANs, pickup codes) and webhook signatures. Keep it in a secrets manager, separate from backups. Losing it makes that data unreadable, and rotating it requires re-encrypting the data first. |
| `USERAPP_ORIGIN` | yes | Exact `https://` origin of the web app. Used for CORS and for the CSRF Origin check. |
| `DASHBOARD_ORIGIN` | no | A second allowed web origin. Leave it unset: the workspace is part of the web app. |
| `API_PORT` | no | Default 4000. |
| `UPLOAD_DIR` | yes | An absolute path on persistent (and, with several API hosts, shared) storage. |
| `PAYMENT_PROVIDER` | yes | `simulator` is refused in production, and `live` is refused until an adapter exists. |
| `SMTP_URL` | for email | Mail server, e.g. `smtps://user:password@smtp.example.com:465`. Invoices and notices are not delivered without it. |
| `MAIL_FROM` | no | Sender for outgoing email. Use an address your mail server may send from. |
| `RELEASE` | recommended | Git SHA or tag. Appears in logs, error reports and `/health/ops`. |
| `LOG_LEVEL` | no | Default `info`. |
| `OPS_TOKEN` | recommended | At least 24 characters. Enables `GET /api/v1/health/ops` for monitors. |
| `ERROR_WEBHOOK_URL` | recommended | Receives a JSON report for every unexpected error. |
| `NEXT_PUBLIC_API_URL` | yes, **at build time** | For example `https://api.rentsathi.pk/api/v1`. It is baked into the Next build. |

The API validates its configuration at start-up. In production it refuses short secrets, non-https origins, the
demo database credentials, the payment simulator and `PAYMENT_PROVIDER=live` without an adapter.

## Build

```bash
pnpm install --frozen-lockfile
NODE_ENV=production pnpm build          # backend/dist/{server,worker}.js + userapp/.next
```

The backend build bundles the API and worker with esbuild, compiles `@rentsathi/shared` in, and leaves npm packages
external. Ship `node_modules` from the same install: Prisma, argon2 and sharp have native parts, so build on the
same OS and CPU as production. Fonts are self-hosted, so the build makes no network calls beyond `pnpm install`.

Never run `next build` in a folder where `next dev` is running: both write to `.next`. CI and `install-check` build
in a clean checkout.

## Deploying a release

1. **Back up:** `pnpm db:backup` (see [operations.md](operations.md#backups)).
2. **Migrate:** `pnpm db:deploy` runs `prisma migrate deploy`. It applies pending migrations only and never resets
   anything. Run it once per release, from one place, before starting new processes.
3. **Start the new processes, then stop the old ones.** API, worker and apps shut down gracefully on `SIGTERM`: the
   API stops accepting connections and finishes in-flight requests (at most 20 s), and the worker finishes its
   current tick. Give each process at least 25 s to stop.
4. **Verify:**
   - `GET /api/v1/health` returns 200.
   - `GET /api/v1/health/ops` with the ops token returns `"status": "ok"`, and `worker.version` shows the new
     `RELEASE`.
   - Sign in as an owner and open an order.

Example systemd unit for the API (the worker and apps follow the same pattern):

```ini
[Unit]
Description=RentSathi API
After=network-online.target

[Service]
WorkingDirectory=/srv/rentsathi/current
EnvironmentFile=/etc/rentsathi/api.env
ExecStart=/usr/bin/node --enable-source-maps backend/dist/server.js
Restart=always
KillSignal=SIGTERM
TimeoutStopSec=30
User=rentsathi

[Install]
WantedBy=multi-user.target
```

## Migrations and rollback

Migrations are forward-only. Some contain hand-written SQL (exclusion constraints, triggers, checks and extra
foreign keys) that `prisma migrate diff` does not know about. When generating a new migration, review the SQL and
drop any statement that removes those objects.

To keep rollback cheap, write every schema change as **expand, then contract**:

1. Expand: add columns, tables or enum values in a way the previous release can ignore. Deploy.
2. Deploy code that uses the new schema.
3. Contract: remove the old columns in a later release, once rollback to the old code is no longer needed.

**Rolling back a release:**

1. Re-point `current` at the previous release folder (keep at least the last two) and restart the processes. The
   database stays as it is: an expanded schema is compatible with the previous code.
2. If a migration was not backward compatible, write a new forward migration that repairs the schema. Do not edit
   or delete applied migrations.
3. Restoring a backup is the last resort, because it loses every booking, payment and refund since the backup.
   Follow [operations.md](operations.md#restore) and reconcile payments with the provider afterwards.

## Before go-live checklist

- [ ] The integrations in [production-integrations.md](production-integrations.md) are built and tested (payments,
      email, file storage).
- [ ] TLS on all three origins, all under one registrable domain.
- [ ] Secrets are in a secrets manager, and `SESSION_SECRET` is stored separately from backups.
- [ ] Backups are scheduled, copied off-site, and `pnpm db:restore-check` passes against a production backup.
- [ ] An uptime monitor checks `/health` (every minute) and `/health/ops` (every 5 minutes) and pages someone.
- [ ] `ERROR_WEBHOOK_URL` reaches error tracking, and log alerts are set for `ops alert`, `finance attention needed`
      and `worker tick failed` (see [operations.md](operations.md#alerts)).
- [ ] The demo seed has **not** been run. It refuses `NODE_ENV=production`; keep it that way.
- [ ] CI is green on the release commit.
