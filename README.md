# RentSathi

Equipment rental marketplace for Pakistan. Full product spec: [RentSathi-AI.md](RentSathi-AI.md). Progress: [CHECKLIST.md](CHECKLIST.md). Design notes: [docs/architecture.md](docs/architecture.md).

## Layout

| Folder | What | Port |
|---|---|---|
| `userapp/` | The web app (Next.js App Router, English and Urdu): renter pages, `/owner` and `/admin` | 3000 |
| `backend/` | Express API (`/api/v1`), background worker, Prisma, migrations, seed | 4000 |
| `shared/` | Zod schemas, money/phone helpers, shared types | — |

**No Docker needed.** PostgreSQL 17 runs from `node_modules` (`embedded-postgres`) on port **5440**, with data in `backend/.data/postgres`. Emails go to a dev mailbox (`backend/.data/mail`, also at `GET /api/v1/dev/mail`). Uploaded photos and documents are saved in `backend/uploads/` (local disk, no cloud storage).

## Setup

Requires Node 22+ and pnpm 11 (`corepack enable`).

```bash
cp .env.example .env
pnpm install
pnpm db:start       # terminal 1: local PostgreSQL (leave running)
pnpm db:migrate     # apply migrations
pnpm db:seed        # demo data (local only, safe to re-run)
pnpm dev            # terminal 2: API + web app
pnpm worker         # terminal 3: background jobs
```

Open http://localhost:3000. Everyone signs in at `/auth`.

**Roles.** People choose one of two roles when they sign up: **User** (rents equipment) or **Owner** (rents out equipment, and goes on to set up their business at `/owner`). A user can become an owner later. An owner can give branch staff access to chosen branches. The `/admin` back office (approvals, disputes, refunds, payouts) has its own accounts and can't be chosen at sign-up.

**Paying.** At checkout the renter pays online, or chooses **Pay on pickup**: the booking is confirmed at once, and the owner must confirm the cash before handing the items over. Pay on pickup needs self-pickup, and a renter can have at most 3 unpaid ones.

**Invoices.** Confirming a booking creates an invoice PDF, emails it to the renter (needs `pnpm worker`) and puts a download link on the booking page. To send real email, set `SMTP_URL` (for example `smtps://user:password@smtp.example.com:465`) and `MAIL_FROM` in `.env`. Without `SMTP_URL`, emails are saved in the dev mailbox.

Use the language switch to toggle English and Urdu. There is a development-only component preview at `/ui-preview`. For an existing demo database, rerun `pnpm db:seed` to update the original seeded placeholders to illustrative equipment photos. Owner-uploaded photos are preserved.

### Demo accounts

All use the password `rentsathi-demo-123` (local seed only):

| Email | Role |
|---|---|
| renter@demo.rentsathi.pk | Renter |
| renter2@demo.rentsathi.pk | Renter |
| owner.lahore@demo.rentsathi.pk | Owner — Lahore Event Rentals (Lahore + Karachi) |
| owner.bwp@demo.rentsathi.pk | Owner — Sana's Projector & Sound (Bahawalpur) |
| staff.gulberg@demo.rentsathi.pk | Branch staff — Gulberg only |
| support@ / finance@ / admin@demo.rentsathi.pk | Platform roles |

### What to try

- Renter app: **/assistant** (try "Bahawalpur mein kal 4 ghantay ke liye projector chahiye, budget 3000"), the kits on the home page, **/packages/seminar-kit-bwp**, the availability check on any equipment page, and **/compare**.
- Book something: on any equipment page choose a time, press **Reserve**, choose how to pay, review the price, accept the policy and continue to the **payment simulator** (no real money). Try **Simulate a failed payment** too, or wait 10 minutes to see the hold expire (run `pnpm worker`). Your bookings are under **Rentals**, with cancel and a printable receipt.
- After paying, the full rental: as the owner open the order in **Orders** → *Mark ready*; the renter's booking page now shows a 6-digit pickup code. Back in the order, photograph each unit and enter the code to hand over. Later record the return (units can come back one at a time), then either release the deposit or raise a claim. The renter can reply or accept on their booking page; otherwise sign in as admin and decide it under **Disputes**. The renter can also **extend** an active rental from the booking page.
- `/owner` (as an owner): **Orders** shows paid bookings with the assigned units; mark one ready or cancel it with a full refund. As admin, **Refunds** lists refunds that need a manual retry.
- Operations (phase 4b), signed in as `owner.bwp@demo.rentsathi.pk`: **Overview** shows the seeded overdue rental, **Finance** the statement with **Download CSV**, **Settings** the opening hours, closed days, staff and payout account (needs your password). As `finance@demo.rentsathi.pk`, **Payouts** pays the seeded completed rental and runs reconciliation; as admin, **Failed jobs** replays failed emails. Book with delivery to see the van panel on the order (dispatch, arrive, fail) and **Change time** on the renter's booking page.
- `/owner` (as an owner): **Packages** to build a kit with a live price preview, **Calendar** to see units and block time for repairs. The seed adds 3 kits, a repair block on one Bahawalpur projector and a blocked chair set.

## Scripts

`dev`, `worker`, `db:start`, `db:migrate`, `db:seed`, `lint`, `typecheck`, `test`, `test:integration`, `test:e2e`, `build`.

`test:integration` runs against the separate `rentsathi_test` database (needs `pnpm db:start`).

`test:e2e` runs Playwright journeys against its own stack: it recreates and seeds the `rentsathi_e2e` database, then starts the API on 4100, the web app on 3100 (Next builds go to `.next-e2e`). It never touches `pnpm dev` or your dev data; only `pnpm db:start` must be running. First time only: `npx playwright install chromium`. Failed runs leave traces in `test-results/`; `npx playwright show-report` opens the report.
To finish sooner, run parts side by side with `E2E_SLOT` (1 to 9), which gives each run its own ports, database and folders: `E2E_SLOT=1 pnpm test:e2e e2e/renter.spec.ts` next to `E2E_SLOT=2 pnpm test:e2e e2e/owner.spec.ts e2e/admin.spec.ts`.

Payments run on a **simulator** locally. The API refuses to start with the simulator when `NODE_ENV=production`.

## Release, operations and backups (phase 5b)

| Command | Does |
|---|---|
| `NODE_ENV=production pnpm build` | Bundles the API and worker into `backend/dist/` and builds the web app. |
| `pnpm start:api` / `start:worker` / `start:userapp` | Runs the production builds. All stop gracefully on `SIGTERM`. |
| `pnpm db:deploy` | Applies pending migrations (`migrate deploy`, never resets). |
| `pnpm db:backup` | Database dump + uploads + checksummed manifest in `backend/.data/backups/<time>/`. |
| `pnpm db:restore <dir> <url>` | Restores a backup into a **new** database and verifies it (refuses the live database). |
| `pnpm db:restore-check` | Backup → restore into a scratch database → verify → clean up. |
| `pnpm install-check` | Fresh copy of the repo → frozen install → production build → new database → start, book, pay, restart, compare. |
| `pnpm openapi` / `openapi:check` | Writes / checks [docs/openapi.json](docs/openapi.json) (OpenAPI 3, generated from the routes and shared schemas). |

New optional settings: `OPS_TOKEN` (enables `GET /api/v1/health/ops` for uptime monitors), `ERROR_WEBHOOK_URL` (receives a JSON report of each unexpected error), `RELEASE` (version label in logs and status). Admins see the same status as a **System status** card in the dashboard.

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs typecheck, lint, the OpenAPI check, unit, integration and e2e tests, and the production build on every push.

Before going live read [docs/deployment.md](docs/deployment.md), [docs/operations.md](docs/operations.md) and [docs/production-integrations.md](docs/production-integrations.md): a real payment provider and an email transport still have to be connected.
# rent-sathi-hackathon
