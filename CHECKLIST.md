# Build checklist

A feature is marked done only when its success and failure paths work against PostgreSQL.

## Phase 1 — Foundation
- [x] Monorepo: `userapp/`, `dashboard/`, `backend/`, `shared/` (pnpm workspaces)
- [x] Local services without Docker: embedded PostgreSQL 17 (`pnpm db:start`, port 5440), dev mailbox, private local storage dir
- [x] Backend skeleton: Express 5, helmet, CORS allowlist, request IDs, structured logs, error format `{code,message,fieldErrors,requestId}`
- [x] `/api/v1/health` reports DB status
- [x] Worker process skeleton polling the outbox
- [x] First migration: users, sessions, verification_tokens, addresses, organizations, memberships, branches, verification_files, audit_events, outbox, idempotency_keys, rate_limit_buckets + check constraints + GiST earthdistance index
- [x] Auth API: register (signs in immediately), login, logout, recover, reset, /me, sessions list/revoke (Argon2id, HttpOnly cookies, rotation, Origin-based CSRF, DB-backed throttling, generic recovery)
- [x] **No email verification / OTP** (product decision 2026-12-17; spec items "verify email" and "verified contacts" intentionally dropped)
- [x] Authorization: platform-role guard; membership + branch-scope check with audited 404 denial (U15 groundwork)
- [x] English and Urdu dictionaries for both apps, with a persistent language switch, document-level RTL and a self-hosted Urdu font
- [x] Renter app: /auth (sign in / register, keeps `next`), /auth/recover, /auth/reset, /account (language, devices, sign out)
- [x] Dashboard: /login, role-aware sidebar and mobile navigation, renter-view switch, admin gate
- [x] Repeatable seed: 8 users for every role, 2 suppliers, branches in Bahawalpur, Lahore, Karachi
- [x] Integration tests on isolated `rentsathi_test` DB
- [ ] MFA (TOTP) for privileged staff — scheduled with the admin workspace (phase 2)

## Phase 2 — Marketplace

### 3a — done
- [x] Supplier onboarding API + /owner/start: draft → submit (needs ≥1 document) → admin approve/reject with reason → resubmit
- [x] Private verification uploads (PDF ≤10 MB / JPEG-PNG ≤8 MB, checked by magic bytes); admin-only download with audit log
- [x] Categories with English, Urdu and Roman Urdu synonyms (10 seeded)
- [x] Listings: draft/in review/published/rejected/paused/archived; create, edit with version check (409), duplicate as draft, pause/resume, archive
- [x] Publication rules (title 5–100, description 30–4000, category, 1–10 photos, ≥1 positive rate, deposit ≥0, pickup or delivery, ≥1 ready unit); only approved, unsuspended suppliers; admin listing review
- [x] Material changes (title, description, category, specs, photos) on a live listing send it back to review; price changes don't
- [x] Photos: real-byte check, resize ≤1600px, WebP, EXIF/GPS stripped; draft photos private
- [x] Units with org-unique asset tags, condition and status; composite FKs enforce same-tenant branch/listing/unit
- [x] Public search: city (no GPS) or GPS radius (earthdistance + GiST), full-text + trigram + category synonyms, optional rental window, max daily rate, max deposit, delivery, sort by relevance/distance/price, keyset cursor (≤50), rounded distances, no private address
- [x] Listing detail, favorites (synced via DB, unavailable items flagged)
- [x] Renter app: home (task and date search, city picker, GPS fallback, categories, nearby listings, kits, recently viewed), /search (URL filters, load more, wider radius, other cities), /equipment/[slug] (accessible swipe gallery, specs, terms, save), /saved
- [x] Dashboard: /owner/start, /owner/inventory, /owner/inventory/[id] (editor, photos, units, checklist, actions), /admin (supplier approvals, listing reviews)
- [x] Seed: 20 published listings across Bahawalpur, Lahore, Karachi with 50 units and illustrative demo photos
- [x] Tests: 14 unit + 34 integration (U01, U03, U15, U17 covered)

### 3b — done
- [x] Uploads stored on local disk in `backend/uploads/` (no cloud storage); tests write to `backend/.data/test-uploads/`
- [x] Shared pricing engine (`shared/src/pricing.ts`): minimum period first, cheapest of daily / days+hours / hourly, package discount on rent only, deposits per unit; spec example (7 h → Rs 3,000) tested
- [x] `allocations` table with the exclusion constraint (no overlapping active claims per unit; DB error → 409)
- [x] Packages / kits: owner editor with live price preview (`/owner/packages`), public page with per-item availability and next common free time (`/packages/[slug]`), kits on the home page
- [x] Owner calendar (`/owner/calendar`): day / week / month per unit, holds / rentals / repairs / blocks, conflict check before saving, remove blocks (kept as history)
- [x] Availability check and server price on the equipment page
- [x] Compare up to three listings (`/compare`), archived items flagged
- [x] Assistant (`/assistant`): English / Urdu / Roman Urdu reader, one question at a time (item, day, time, duration, deposit), hard filters, 45/25/20/10 scoring, top 3 + fitting kits with fact-based reasons, anonymous feedback
- [x] Tests: U02, U05, U06 (zero buffer), U16, overlap constraint, package rules, compare, ranking

### Still open from phase 2
- [ ] Map view (needs a map provider; list-only works without one)
- [ ] MFA (TOTP) for admin routes
- [ ] Virus scanning for uploads (no scanner configured locally)
- [ ] Local embedding model for the assistant (keyword + dictionary matching is used and labelled as such)

## Phase 3 — Booking — done
- [x] Schema: policies, delivery slots, quotes, bookings (+ lines, events), payments, refunds, provider events, double-entry ledger (balanced and append-only, enforced by database triggers)
- [x] Quote engine on the server only: cheapest of daily / daily+hourly / hourly, kit discount, deposit, delivery and collection fees; 15-minute quote; clients can't send prices (strict schemas)
- [x] Delivery: service-radius check with pickup offered instead (U09), 2-hour van slots with capacity reserved atomically
- [x] Holds: units locked in a stable order, HELD allocations under the exclusion constraint, 10-minute hold, all-or-nothing (U05); next common free time when short (U04)
- [x] Re-quote on price or policy change; explicit policy acceptance with version stored
- [x] Payment simulator: hosted-checkout stand-in, HMAC-signed webhooks with a 5-minute window, events stored once (U08), merchant/currency/reference/amount checked
- [x] Late payment after expiry is refunded once and never revives the booking (U07)
- [x] Cancellation by renter or owner with an exact refund preview; full refund before pickup (demo policy `demo-2026-12`)
- [x] Refunds: idempotent provider key, exponential backoff, after 5 tries → FAILED, finance alert and manual retry that can't pay twice (U14)
- [x] Idempotency-Key on booking, payment, cancel and refund retry; replay returns the saved response
- [x] Suspended supplier takes no new bookings (U19); pickup address and phone shown only after confirmation
- [x] Worker: expires holds, retries refunds, sends outbox emails (confirmation, cancellation, late-payment refund)
- [x] Renter app: checkout, payment simulator page, Rentals (tabs), booking detail with hold timer, cancel and timeline, printable receipt; Reserve on equipment and kit pages
- [x] Dashboard: Orders list and detail (assigned units, mark ready, cancel with refund), Refunds queue for finance/admin
- [x] Tests: 11 booking integration tests (57 in total), live end-to-end smoke test

### Still open from phase 3
- [ ] Branch opening hours / holiday closures (slots are a fixed 08:00–20:00 grid)
- [ ] Map pin for the delivery address (uses GPS, else the city centre, which is approximate)
- [ ] Partial-refund cancellation tiers (the demo policy always refunds in full before pickup)
- [ ] A real payment provider (JazzCash / Easypaisa / card) behind the same webhook contract

## Phase 4 — Operations

### 4a — custody and settlement — done
- [x] Ready → one-time 6-digit pickup code (encrypted, shown only to the renter while READY, cleared on use)
- [x] Handover: per-unit pickup checklist (condition, accessories, meter, notes) with at least one photo each; the renter's code is their acknowledgment. Wrong, reused or other-booking codes change nothing and are audited; 5 tries per 15 minutes (U10)
- [x] Renter can add a disagreement note to any checklist; checklists themselves can't change (database trigger)
- [x] Evidence: original photo bytes kept with SHA-256, append-only (trigger); served only to the renter, the booking's branch staff and support/admin; others get 404 and an audit record (U15)
- [x] Returns, including partial: each unit closes on its own, the rest stay outstanding (U12); early returns free the rest of the window after turnaround; damaged/missing units are quarantined (MAINTENANCE)
- [x] Inspection window (24 h): owner releases the deposit, or raises a claim with before/after photos; window closes on its own in the worker
- [x] Claims: the covered part of the deposit is held, the rest returned at once; any amount above the deposit is recorded, never deducted. Renter replies or accepts; only an admin (not a member of the supplier) decides otherwise. Award goes to the owner via the ledger, the rest back to the renter (U13)
- [x] Settlement: SETTLING → COMPLETED when every refund has gone through; completion email with review invitation
- [x] Extensions: price preview, extra time held on every unit while paying, overlap rejects the whole extension and keeps the original end (U11); late payment refunded once; worker expires unpaid holds
- [x] Worker: due-soon reminders, overdue escalation to support (once), claim-window closing, extension expiry
- [x] Renter app: pickup code, items and checklists with photos and notes, extend and pay, claim view with reply/accept/photo
- [x] Dashboard: handover and return forms with photo capture, inspection (release or claim), claim replies; admin **Disputes** page with before/after evidence and decision; calendar shows returned units
- [x] Tests: 10 new custody integration tests (67 in total)

### 4b — operations and money — done
- [x] Prep checklist (units checked, accessories packed, cleaned) required to mark an order ready; kept on the booking history
- [x] Branch settings: weekly opening hours (Pakistan time) and delivery radius, with version check; closed days (holidays). Pickup/return times and van slots outside hours or on closed days are refused (422) and hidden from slot lists; closing a day lists the bookings already on it
- [x] Staff: owner adds an existing account by email to chosen branches, changes their branches, removes them (immediate); all audited. No invite emails
- [x] Payout account: owner only, password re-entered, IBAN encrypted, only the last 4 digits ever returned; every owner is emailed on change
- [x] Owner overview: today's pickups/deliveries and returns, overdue, units available/in repair, utilization (booked ÷ rentable unit-hours, repairs/blocks/closed days excluded, N/A when nothing is rentable), net earnings, pending payouts; van runs today
- [x] Statements from the ledger only: rental, fees, extensions, damage awards, refunds, adjustments, payouts; deposits listed separately (not earnings); CSV with the same lines and totals, formula-safe, audited (U18)
- [x] Payouts: finance releases everything eligible (COMPLETED, no open dispute, not yet paid) per supplier; idempotent, serialized per supplier, a booking can only be paid once; refused without a payout account or if the finance user belongs to that supplier; ledger DR owner payable / CR provider clearing
- [x] Daily reconciliation (worker + "Run now"): unposted payments/refunds/payouts, ledger balance, delayed refunds, stuck holds, failed jobs → one row per day and a finance alert
- [x] Admin failed-jobs view with replay (payloads never shown)
- [x] Van tasks created on confirmation: assign, dispatch (only when ready / out), arrive, complete (delivery needs the handover code first), fail (custody stays with the supplier, renter emailed); reschedule takes the new slot before releasing the old one and widens the hold only if the units are free; no-show records with no money movement
- [x] Seed: an overdue rental, a disputed deposit, a completed rental waiting for payout, and a payout account (built with the real library functions at past times; safe to re-run). Seed opening hours moved to the new format
- [x] Dashboard: **Overview**, **Finance** (statement + CSV + payouts), **Settings** (hours, closed days, staff, payout account), van panel + prep checklist + no-show on the order page, **Payouts** (finance) and **Failed jobs** (admin)
- [x] Renter app: van status on the booking page and picking a new time
- [x] Tests: 5 new integration tests (72 in total) and opening-hours unit tests (35 shared)

## Phase 5 — Release

### 5a — release tests — done
- [x] Tenant isolation: another supplier gets 404 (and an `access.denied` record) on all 34 routes that take a supplier's ids, and nothing changes; another renter (or an owner) gets 404 on all 11 renter booking routes; renter/support/finance/admin roles stay in their lane
- [x] Concurrency: parallel payouts pay once; two bookings racing for the last van place (one moves, one keeps its time); the same pickup code sent twice hands over once; duplicate staff adds add once. Any unique-constraint or write-conflict race now answers 409, never 500
- [x] Recovery: a payout whose provider call failed stays PENDING, alerts finance, blocks double payment, and a retry (also two at once) pays exactly once; finance can retry it from **Payouts**; worker ticks repeated after a "restart" change nothing; reconciliation is repeatable
- [x] Playwright e2e (`pnpm test:e2e`) on a separate stack (database `rentsathi_e2e` recreated and seeded each run, ports 4100/3100/3101, Next builds in `.next-e2e`): renter at 360 px (browse, sign up, reserve, pay, booking), supplier (overview, finance + CSV, settings, prep checklist), branch staff isolation (U15), finance payout + reconciliation, admin disputes and failed jobs
- [x] Accessibility: axe (WCAG 2.1 A/AA, serious and critical) on 14 renter and dashboard screens; no horizontal scroll at 360 px (U20)
- [x] Bugs found and fixed: sign-up refused an empty optional phone; search bar overflowed 360 px screens (home, search, assistant); evidence photo links had no accessible name; the extend form's date and time had no labels; statement CSV lost its file name (header not exposed via CORS); a too-long statement range showed the wrong message; two simultaneous payout retries could fail
- [x] Totals: 82 integration, 35 shared unit, 7 e2e — all passing

### 5b — deployment and operations — done
- [x] Production build: API and worker bundled with esbuild (`backend/dist`), self-hosted fonts, `NODE_ENV=production` builds; `start:*` scripts; graceful `SIGTERM` shutdown for API and worker
- [x] Deployment guide ([docs/deployment.md](docs/deployment.md)): process layout, env vars, build, `db:deploy`, systemd example, expand/contract migrations, rollback, go-live checklist. Production start-up refuses weak secrets, http origins, demo database credentials, the simulator and `PAYMENT_PROVIDER=live` without an adapter
- [x] Backups: `db:backup` (dump + uploads + checksummed manifest with fingerprint, retention), `db:restore` (into a new database, verified; live database only with `--replace-live`), `db:restore-check` drill — passed (12 tables, ledger balanced, 51/51 files)
- [x] Monitoring: worker heartbeat, `/health/ops` (ops token, 503 when critical), **System status** card for admin/finance/support, hourly `ops.alert` jobs, `ERROR_WEBHOOK_URL` error reports, request IDs in logs; runbooks in [docs/operations.md](docs/operations.md)
- [x] CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)): migrations, typecheck, lint, OpenAPI check, unit, integration, build, e2e
- [x] OpenAPI 3 document ([docs/openapi.json](docs/openapi.json), 125 operations) generated from routes and shared schemas, with a contract test (stale file, 401 signed out, 403 wrong role)
- [x] Fresh-install drill `pnpm install-check`: clean copy → frozen install → production build → new database → book and pay → restart → same state — passed (it found and fixed: Google Fonts fetch at build time, phone field type error, dev `NODE_ENV` at build)
- [x] Production integration requirements ([docs/production-integrations.md](docs/production-integrations.md)) and final report ([docs/release-report.md](docs/release-report.md))
- [x] Totals: 90 integration, 35 shared unit, 7 e2e — all passing
- [ ] Not run (blocked by the safety review): restore over the live database without `--replace-live`, and restore from a corrupted backup. Run them on a disposable host

## UI and localization refresh

- [x] Shared visual tokens, reusable shadcn controls, keyboard-operable filter and date sheets, reduced-motion behavior and a development-only component preview.
- [x] PostgreSQL-backed task and date search, favorite rollback and persistence, assistant recommendations, and Urdu checkout with verified simulated payment.
- [x] Marketplace reflow at 320, 360, 390, 768, 1024 and 1440 px in English and Urdu, including 200% zoom emulation. The owner agenda and order list were verified at 360 px.
- [x] Typecheck, lint, production builds, 35 unit tests, 90 PostgreSQL integration tests and 12 Playwright journeys passed. The throttled 360 px production home check measured 1.48 seconds LCP and zero CLS in one local lab run.

## One web app
- [x] Moved the dashboard into `userapp/` under the same `/owner` and `/admin` addresses; `dashboard/` is no longer a project
- [x] One sign-in at `/auth` that opens the right place for each role; `/login` redirects to it
- [x] Renter page layouts updated to one shared page frame

## Two roles, pay on pickup, invoices and new layouts
- [x] Sign-up offers two roles, User and Owner; the admin back office can't be chosen
- [x] Pay on pickup: confirmed at once, cash confirmed by the owner before handover, deposit returned in cash and recorded, cash rent left out of payouts
- [x] Invoice PDF created once per confirmed booking, emailed to the renter, and downloadable by the renter and the owner
- [x] Real email over SMTP when `SMTP_URL` is set
- [x] New layouts for every page in `userapp/`, in light and dark, checked at 360 and 1440 px with no serious accessibility problems
- [x] Typecheck, lint, 35 unit tests, 98 integration tests, 34 browser tests and the install check passed
