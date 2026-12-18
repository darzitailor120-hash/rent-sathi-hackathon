# RentSathi release report

Date: 2026-12-17. Scope: phases 1–5 of [RentSathi-AI.md](../RentSathi-AI.md), with the project's own decisions:
- no Docker (embedded PostgreSQL on port 5440)
- no email verification or OTP
- uploads on local disk (`backend/uploads`)
- English-only interface (the assistant still understands Roman Urdu)

## Built

| Area | Contents |
|---|---|
| Renter app | browse and search by city; assistant; kits; availability; compare; reserve with a 10-minute hold; hosted payment (simulator); rentals; receipts; pickup code; extend; change van time; disputes |
| Dashboard (supplier) | overview; orders and handover/return with photo evidence; claims; packages; calendar and repair blocks; finance statement + CSV; settings (hours, closed days, staff, payout account) |
| Dashboard (platform) | disputes (admin decides); refunds; payouts; daily reconciliation; failed-job replay; system status |
| Backend | Express API (`/api/v1`, 125 operations in [openapi.json](openapi.json)); worker; double-entry ledger; idempotency keys; CSRF Origin check; tenant isolation with audit; encrypted sensitive fields |
| Release (5b) | production bundle; graceful shutdown; worker heartbeat; `/health/ops` and alerts; error webhook; backup, restore and restore drill; OpenAPI document and contract test; CI workflow; fresh-install drill; deployment, operations and integration guides |

## Test results (final run, 2026-12-17)

| Suite | Result |
|---|---|
| Lint (userapp, dashboard, backend) | clean |
| Typecheck (all packages, including backend tests and scripts) | clean |
| Shared unit tests | 35 / 35 |
| Backend integration tests (`rentsathi_test`) | 90 / 90 |
| Playwright e2e (360 px renter, 1440 px supplier/finance/admin, axe on 14 screens) | 7 / 7 |
| OpenAPI check | up to date (it caught a stale schema during this run; regenerated) |
| `pnpm db:restore-check` | passed: migration, 12 table counts and ledger totals (14,300,000 paisa, balanced) matched; 51 / 51 uploaded files restored |
| `pnpm install-check` | passed: fresh copy, frozen install, production build, new database, booking paid, process restart, booking state identical, worker heartbeat present |
| Production bundle smoke test | `/health` 200; API and worker exit cleanly on `SIGTERM` |

## Not run, or only partly run

- **Two negative restore checks were not run** because the safety review blocked them:
  - running `restore.sh` against the live dev database, to show it refuses without `--replace-live`
  - restoring a deliberately corrupted backup, to show the checksum check refuses it
  
  Both refusals exist in the script but have not been run. Run them on a disposable host before go-live.
- The CI workflow is written but has not run on GitHub: this folder is not a git repository yet.
- The install drill ran before the last small changes (the `PAYMENT_PROVIDER=live` guard and the dashboard status card). Since then the bundle builds and all suites pass, but the drill itself was not repeated.
- No load test or penetration test has been done.

## Needed before real customers

See [production-integrations.md](production-integrations.md):
1. **Payment provider adapter** (checkout, webhooks, refunds, payouts, settlement report). Today only the simulator exists, and production start-up refuses both the simulator and `live`.
2. **Email transport** (SMTP or an email API). Production sending is refused today.
3. **Persistent and shared storage** for `UPLOAD_DIR`, included in backups.
4. **Hosting:** HTTPS on one registrable domain, a secrets manager (`SESSION_SECRET` is also the encryption master key), scheduled off-site backups, and an uptime monitor on `/health` and `/health/ops`.

Open question: should password reset by email also be removed, in line with the no-email-verification decision?
