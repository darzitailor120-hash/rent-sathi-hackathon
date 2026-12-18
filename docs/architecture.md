# Architecture notes

- **One web app, one API.** `userapp` holds the renter pages, the owner workspace (`/owner`) and the admin workspace (`/admin`), with one sign-in. It talks to `backend` over `/api/v1` with an HttpOnly session cookie. The same API will serve a future React Native client.
- **Shared contracts.** Request schemas live in `shared/` and are used for form validation in the apps and repeated on the server (`.strict()` rejects unexpected fields such as client-supplied roles).
- **Database is the source of truth** for sessions, bookings, stock, permissions and money. Concurrency is guarded by a PostgreSQL exclusion constraint on `allocations` (phase 3).
- **Jobs** use the `outbox` table as a PostgreSQL job queue; outbox rows are written in the same transaction as the state change.
- **Money** is integer paisa everywhere.

## Deviations from the spec (local, no Docker)

| Spec | Local implementation | Why |
|---|---|---|
| PostgreSQL + PostGIS in Docker | PostgreSQL 17 via `embedded-postgres`; radius search with `cube` + `earthdistance` and a GiST index on `ll_to_earth(lat, lng)` | No Docker on the dev machine; PostGIS isn't bundled. Indexed radius search and exact distance ordering still work. Switching to PostGIS later only changes the spatial SQL. |
| S3-compatible private storage | `backend/uploads/` on the server's disk (`UPLOAD_DIR`): `listing-photos/` and `verification/` | Product decision: files stay on the server, no cloud storage. Verification documents are only served to admins through the API; back up this folder together with the database. |
| Mail catcher | JSON files in `MAIL_DIR`, listed at `GET /api/v1/dev/mail` (non-production only) | Production mail transport must be configured before launch. |

## Auth and security (phase 1)

- Passwords: Argon2id (`@node-rs/argon2`, OWASP parameters). Unknown emails still run a dummy verify, so timing doesn't reveal accounts.
- Sessions: 256-bit random token in an `HttpOnly; SameSite=Lax` cookie (`Secure` in production); only its SHA-256 digest is stored. Rotated on login, revoked on logout and on password reset (all sessions).
- No email verification (product decision): registering signs the user in. Password-reset tokens are single-use, digest stored, consumed atomically (`UPDATE … RETURNING`), 1 h expiry.
- CSRF: every non-GET request must carry an `Origin` in the allowlist.
- Throttling: fixed-window counters in PostgreSQL (`rate_limit_buckets`), per IP and per account.
- Authorization: `assertOrgAccess` checks membership, role and branch scope on the server. Denials return 404 and are written to `audit_events`. The renter/owner UI switch grants nothing.

## Marketplace (phase 2a)

- **Listing lifecycle:** `DRAFT → IN_REVIEW → PUBLISHED`, with `REJECTED`, `PAUSED`, `ARCHIVED`. Publication rules live in `shared/publicationIssues` so the editor checklist and the API agree. A DB check also forbids a published listing without a rate.
- **Tenant matching in the database:** `listings(organization_id, branch_id)` references `branches(organization_id, id)`, and `units(organization_id, listing_id)` references `listings(organization_id, id)`, so a listing can never point at another supplier's branch.
- **Search:** one SQL query with a GIN full-text index (`'simple'` config, so Urdu and Roman Urdu work), a trigram index for typos, category synonyms, and `earth_box` + `earth_distance` for radius. Every sort is "ascending sort key, then id", which makes keyset cursors stable. Public distances are rounded up to 0.5 km.
- **Uploads:** sent as the raw request body; the server issues the object key. Photos are re-encoded (metadata stripped); verification documents are stored unmodified and never served publicly.

## Packages, calendar and assistant (phase 2b)

- **One availability source:** `backend/src/lib/availability.ts` reads the `allocations` table. A rental `[start, end)` occupies a unit from `start − prep buffer` to `end + turnaround`. The listing page, packages, compare and the assistant all use it, and checkout (phase 3) will too.
- **Overlap guard in the database:** `EXCLUDE USING gist (unit_id WITH =, tstzrange(occupied_from, occupied_until, '[)') WITH &&) WHERE state <> 'RELEASED'`. Half-open ranges, so back-to-back bookings are allowed. Maintenance and manual blocks use the same table. Removing a block sets it to `RELEASED` (history is kept). The API turns the constraint error into 409.
- **Pricing in `shared/`:** `quoteItem` and `quotePackage` run on the server and in the owner's package preview, so the numbers always match. Clients never send totals.
- **Packages:** one branch per package, one row per listing (unique), 2+ required items to publish, required items must be live. A package disappears from public pages as soon as a required item stops being public. Availability reports which item is short and the next start time when every item fits.
- **Assistant:** `shared/src/assistant.ts` reads English, Urdu and Roman Urdu (days, times, durations, budgets with k / hazar / lakh, deposit wording, delivery, city). The server asks one missing question at a time, then filters hard (match, city, delivery, availability, budget) before scoring 45% task / 25% price / 20% distance / 10% rating (neutral until reviews exist). Ranking favours the listing whose title (or first description sentence) names what was asked for, so a projector beats a cheaper projector screen. Reasons are built from catalog facts only. Logs keep structured filters, result ids and feedback, never the message text, user or location.

| Spec | Local implementation | Why |
|---|---|---|
| Local multilingual embedding model | Category dictionary + keyword matching, labelled "keyword" in the API and UI | No model is bundled yet. The spec allows this fallback when it is labelled accurately (U16). |
| Branch-local time | Pakistan time (UTC+5) for parsing "kal 6 baje" and for owner calendar input | All branches are in Pakistan, which has no daylight saving. |


## Booking (phase 3)

**Flow.** `POST /quotes` prices the request on the server and stores a quote for 15 minutes. `POST /bookings` (with `Idempotency-Key`) re-prices it, checks the policy version the renter accepted, then in one transaction locks the candidate units (`SELECT … FOR UPDATE ORDER BY id`), inserts HELD allocations and takes van-slot capacity with `UPDATE … WHERE reserved < capacity`. Any failure rolls back everything. The `allocations_no_overlap` exclusion constraint is the last guard. The hold lasts 10 minutes.

**Payment.** `POST /bookings/:id/payment` opens a simulator session (one RENTAL and one DEPOSIT payment). The simulator page asks the API (`/dev/payments/:session/complete`, dev only) to send a signed event to `POST /webhooks/payments`, exactly as a real provider would. The webhook is mounted before the JSON parser and CSRF guard so it can check the HMAC over the raw body. Each event id is stored once, so repeats change nothing. A success on a live hold confirms the booking, turns allocations to RESERVED and posts the ledger entry. A success after expiry or cancellation is refunded and never revives the booking.

**Ledger.** Double entry in integer paisa, one transaction per event key. Payment: DR `asset:provider_clearing` / CR `liability:owner_payable:{org}` (rent and fees) and CR `liability:deposits_held:{booking}`. A refund reverses from the matching account. A deferred trigger rejects any transaction that does not balance, and triggers make entries append-only.

**Refunds.** Created inside the cancellation or webhook transaction, sent to the provider after commit with the refund's own idempotency key. Failures back off (30 s doubling, up to 1 h). After 5 attempts the refund is FAILED, audited and queued as a `finance.alert`. Finance can retry it from **Refunds** in the dashboard. It reuses the same key, so it can't pay twice.

**Privacy.** The delivery address is stored encrypted (AES-256-GCM, key derived from `SESSION_SECRET`). The owner sees it only once the booking is confirmed; the renter sees the exact pickup address and phone only after payment.

**Worker** (`pnpm worker`): every 5 s it expires holds, retries due refunds and delivers outbox jobs (`FOR UPDATE SKIP LOCKED`). Emails go to the dev mailbox (`GET /api/v1/dev/mail`).

## Custody and settlement (phase 4a)

**States.** CONFIRMED → READY (pickup code issued) → ACTIVE (handover) → INSPECTION (all units back) → SETTLING → COMPLETED, or INSPECTION → DISPUTED → SETTLING. Every transition locks the booking row first.

**Allocations.** Handover turns RESERVED rows into OUT. A return turns them into RETURNED and cuts the window to `now + turnaround`, or releases it entirely if the return is before the window starts. RETURNED still counts in the exclusion constraint, so the turnaround buffer is protected. An extension adds separate allocation rows (`extension_id`) for the extra time: HELD while paying, then OUT/RESERVED. If they overlap anything, the database rejects them and the whole request rolls back.

**Evidence.** `POST …/evidence` takes raw image bytes, checks them with sharp, and stores the original unmodified (`backend/uploads/evidence/`) with its SHA-256. Rows are append-only. A trigger only allows a photo to be attached once to its inspection or claim. `GET /evidence/:id` serves the bytes to the renter, the booking's branch staff and support/admin. Platform views are audited; everyone else gets 404 and an `access.denied` audit record.

**Deposit math.** Deposit balance = paid deposit − non-failed deposit refunds. A claim holds `min(claim, balance)` and refunds the rest at once (`deposit:{dispute}:initial`). The decision posts `DR deposits_held / CR owner_payable` for the award and refunds `held − award` (`deposit:{dispute}:final`). A clean inspection refunds the whole balance (`deposit:{booking}:release`). Example from the spec: 5,000 deposit, 1,200 claim → 3,800 back now; award 700 → 500 more back, 700 to the owner.

**Who decides.** Owners raise claims but never decide them. The renter can accept (award = held). Otherwise an admin decides: `POST /admin/disputes/:id/resolve`, ADMIN only, never a member of the supplier or the renter, with a reason, audited.

## Operations and money (phase 4b)

**Opening hours.** `branches.opening_hours` is `{mon: {open, close} | null, …}` in Pakistan time. Empty means open any time; once any day is set, unset days are closed. `branch_closures` adds closed dates, which always win. `isOpenAt` (shared) is used by the price check (pickup start, self-return end) and by slot listing (van window start and end).

**Statements and metrics.** Every money figure comes from `ledger_entries` on `liability:owner_payable:{org}`, classified by event key (`payment:`, `refund:`, `dispute-award:`, `payout:`). The booking payment is split into rent and van fees. Deposit accounts are listed separately and never counted as earnings. The CSV is built from the same object as the JSON, so the two always agree. Branch staff see only their branches, and payouts (which belong to the whole organization) show only when no branch filter applies.

**Payouts.** Eligible = COMPLETED, no OPEN dispute, no `payout_items` row, positive owner balance for that booking. `createPayout` takes a per-organization advisory lock, writes the payout and its items (`booking_id` unique), then calls the provider after commit with key `payout:{id}` and posts `DR owner_payable / CR provider_clearing`. If the provider fails, the payout stays PENDING and finance is alerted.

**Reconciliation.** Once per Pakistan day (worker), or on demand: checks every SUCCEEDED payment, refund and PAID payout has its ledger transaction, that debits equal credits, and that there are no old pending refunds, stuck holds or failed jobs. One `reconciliation_runs` row per day; issues raise a `finance.alert`.

**Van tasks.** One `fulfillment_tasks` row per booking and direction, created in the confirmation transaction. SCHEDULED → DISPATCHED → ARRIVED → COMPLETED, or → FAILED; optimistic `version`. A failure never changes the booking or the allocations. Rescheduling locks the booking, reserves the new slot (`reserved < capacity`), widens the allocation window only if the new slot needs more time (the exclusion constraint turns an overlap into 409), and only then releases the old slot.

## Release and operations (phase 5b)

**Build.** `backend/scripts/build.mjs` bundles `server.ts` and `worker.ts` with esbuild (ESM, node22, source maps). `@rentsathi/shared` is compiled in; npm packages stay external. `env.ts` finds the repo root by walking up to `pnpm-workspace.yaml` (override: `RENTSATHI_ROOT`), so relative paths work from `dist/`. Next apps use the self-hosted Geist font and build only with `NODE_ENV=production`.

**Shutdown.** The API stops accepting connections on `SIGTERM`/`SIGINT` and exits when in-flight requests finish (20 s limit). The worker finishes the running tick, then exits. Every tick is idempotent, so a kill mid-tick is also safe.

**Monitoring.** The worker upserts `worker_heartbeats` after each tick (last tick, last success, consecutive failures, release). `opsStatus` combines that with counts (stuck holds, delayed/failed refunds, stuck payouts, failed/backlogged jobs, overdue rentals, last reconciliation) into ok / warning / critical. It is served at `GET /health/ops` (Bearer `OPS_TOKEN`, timing-safe, 503 when critical) and `GET /admin/ops`. Once an hour the worker turns active alerts into `ops.alert` outbox jobs (one per kind per hour). Unexpected errors go through `reportError` (log + optional `ERROR_WEBHOOK_URL`).

**Backups.** `backup.sh` writes `pg_dump -Fc`, the uploads archive and a manifest with SHA-256 and a fingerprint (latest migration, row counts, ledger totals). `restore.sh` verifies checksums, restores into a target database (the live one only with `--replace-live`) and compares the fingerprint. `restore-check.sh` runs the whole drill.

**API contract.** `scripts/openapi.ts` lists the Express routes and builds `docs/openapi.json` from the shared Zod schemas. `test/api-contract.test.ts` fails when the file is stale and checks that every non-public route answers 401 signed out and every role-gated route 403 to a renter.

**Migration caveat.** Some migrations contain hand-written SQL Prisma does not model: the `listings_title_trgm_idx` index, exclusion constraints, triggers, and the foreign keys `fulfillment_tasks_org_fk`, `payout_accounts_org_fk` and `payouts_org_fk`. `prisma migrate diff` proposes dropping them, so always delete those statements from a generated migration before applying it.

## Interface language

The apps are English only. The assistant and search still understand Roman Urdu and Urdu words that renters type (for example "kal 4 ghantay projector chahiye"), because that is how people describe what they need. Listings keep an optional `title_ur` column in the database, but nothing in the interface reads or edits it.
