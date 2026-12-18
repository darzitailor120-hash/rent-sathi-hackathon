# RentSathi AI • Product and engineering specification

Build a nationwide equipment rental marketplace for Pakistan. A renter should be able to describe a job, find equipment available nearby, see the full cost, reserve it, collect it and track the deposit through return. Individuals and businesses can supply equipment and manage multiple physical units.

## 1. Implementation contract

Use this document as the coding agent's project brief. Implement working vertical slices with migrations, APIs, screens and tests together. Keep a checklist in the repository. Mark a feature complete only after its success and failure paths work against PostgreSQL.

- Proposed launch defaults are PKR, Asia/Karachi, English and Urdu with RTL support. Keep business policies versioned and configurable. All example prices, limits and timeouts below are demo choices.
- Build a mobile-first installable Next.js App Router web app with TypeScript, Tailwind CSS, accessible components, React Hook Form, Zod and TanStack Query. Include desktop owner and admin workspaces. The versioned API should also support a later React Native client.
- Use Node.js with Express, Prisma, PostgreSQL with PostGIS, private S3-compatible storage and a separate worker backed by a PostgreSQL job queue. Share request schemas and generated API types across the monorepo. Use SQL migrations for spatial indexes and exclusion constraints.
- Provide Docker Compose for PostgreSQL, local object storage and a mail catcher. Include a local payment simulator, real database transactions and an offline recommendation engine. No paid key should be required to run the demo. Clearly label simulated transactions and block simulator activation in production.
- Every button must work. Preserve saved changes across refreshes and restarts. Never use browser storage as the source of truth for bookings, stock, permissions or money. Disable unavailable integrations with an explanation.
- First release supports one owner and pickup branch per checkout. Split mixed carts into separate checkouts before any charge. A bundle can contain multiple items from the same branch.

## 2. Roles and permissions

| Actor | Permitted work | Boundary |
|---|---|---|
| Guest | Search, compare, view approximate locations, try the assistant | Sign in to save, message or reserve |
| Renter | Manage own addresses, reservations, evidence, payments, disputes and reviews | Cannot rent from a business they manage |
| Owner | Manage own organization, branches, staff, listings, calendar, handovers and finances | Cannot determine disputed deductions |
| Branch staff | Handle assigned inventory, schedules and inspections | No payouts, verification documents or role changes |
| Support | View assigned cases and relevant evidence, request information | No money movement or role grants |
| Finance | Review refunds, reconcile transactions, release eligible payouts | Cannot approve own adjustment |
| Admin | Approve suppliers, moderate listings, configure policies and investigate abuse | Sensitive actions require MFA, reason and audit record |

Allow one person to switch between renter and owner views. Check membership and branch scope on every server request. Switching the interface grants no permissions.

## 3. Renter app, page by page

| Route | Interface and behavior | Failure or empty state |
|---|---|---|
| / | City selector, job description, dates, categories, nearby equipment, ready-made kits and recently viewed items | Ask for city when GPS is declined |
| /auth | Register, verify email, sign in, recover account and manage sessions | Preserve intended destination after verification |
| /search | Synchronized list and map, distance, availability, category, price, rating, delivery and deposit filters. Sort by relevance, distance or total cost. Keep filters in URL | Offer wider radius or alternate dates with explicit consent |
| /assistant | Ask about task, budget, location, quantity and duration. Show up to three matched options and reasons | Ask one missing question at a time. Explain unmet constraints |
| /equipment/[slug] | Gallery, specs, owner rating and review count, included accessories, calendar, rate choices, deposit, policies, fulfillment and sticky reserve action | Pause checkout when stock changes and suggest alternatives |
| /packages/[slug] | Itemized components, required quantities, optional extras, discount and shared available dates | Identify unavailable component and next common slot |
| /saved and /compare | Save favorites across devices and compare up to three options by total, deposit, distance and inclusions | Flag archived listings |
| /checkout | Confirm units, start/end, collection and return method, address, price breakdown, policy consent and hold timer | Requote changes and require consent before charging |
| /bookings | Upcoming, active, returned and cancelled tabs with search and receipts | Link first-time renters to discovery |
| /bookings/[id] | Status timeline, directions after confirmation, messages, cancel, extend, pickup code, inspections, return, dispute and refund tracking | Show last verified status and retry on network failure |
| /messages and /notifications | Booking conversations, unread counts, reminders and deep links | Restrict threads to participants and authorized case staff |
| /account | Profile, language, addresses, privacy settings, session revocation and owner onboarding | Explain verification or suspension status |

### Design system

Use a warm off-white canvas, dark ink text, deep teal primary actions and amber for pending states. Use real equipment photography with consistent 4:3 crops. Show a compact card with item name, area, distance, hourly/daily rate, estimated total and refundable deposit on separate lines. Never imply availability until dates are selected.

Use bottom navigation on phones for Explore, Saved, Rentals, Inbox and Account. Use a sidebar for dashboards, collapsible filters, a sticky mobile price summary and calendar agenda view on small screens. Test at 360, 768 and 1440 px. Provide visible focus, keyboard calendar navigation, 44 px touch targets, labeled errors, text alongside status colors, reduced motion and accessible tables for charts. Include loading skeletons, clear empty states and retry actions. Mirror layouts in Urdu while preserving phone and reference number order.

## 4. Owner and operations dashboards

| Page | Actions and data |
|---|---|
| /owner/start | Choose individual or business, supply contact details, branch location, service radius and private verification documents. Save draft, submit, view rejection reason and resubmit |
| /owner | Date and branch filters, today's pickups and returns, overdue units, available stock, net earnings and pending payouts. Each metric opens its filtered records |
| /owner/inventory | Create, duplicate as draft, edit, pause or archive listings. Assign unique asset tags, condition, serial, photos, rates, minimum duration, turnaround buffer, accessories and maintenance windows |
| /owner/packages | Select components, quantities, extras, package discount and preview pricing. Prevent nested bundles and duplicate quantities caused by repeated rows |
| /owner/calendar | Day, week and month views per unit. Distinguish holds, rentals, blocked time and repairs. Preview conflicts before saving |
| /owner/orders | Filter by branch, date and status. Prepare orders, schedule delivery, record custody, reconcile missing accessories and review extension requests |
| /owner/finance | Separate rental revenue, deposits, fees, refunds, adjustments and payouts. Download scoped CSV statements and open transaction details |
| /owner/settings | Branch hours, holiday closures, delivery zones, staff invitations, permissions and payout details with reauthentication |
| /admin | Supplier approval, category controls, listing moderation, abuse reports, disputed returns, payment exceptions, payout review, policy versions and searchable audit history |

Use draft → submitted → approved or rejected for verification. Only approved suppliers can publish reviewed listings. Re-review material changes. Preserve existing booking terms when a listing changes or is paused. Block deletion of assets with outstanding obligations.

Calculate utilization as booked unit-hours divided by rentable unit-hours in the selected period, excluding maintenance and closed periods from both. Show N/A for zero capacity. Derive earnings from settled ledger entries, excluding refundable deposits. Export the same filtered totals shown on screen.

## 5. Discovery and recommendations

1. Store branch coordinates as geography points. Use indexed radius search and exact distance ordering. Public responses expose neighborhood and rounded distance only. Support manual district/city selection nationwide and list-only operation without map credentials.
2. Interpret English, Urdu and Roman Urdu prompts using a curated category and synonym dictionary. Example prompt is “Bahawalpur mein kal 4 ghantay ke liye projector chahiye, budget 3000.” Resolve tomorrow in branch local time and ask for start time. Clarify whether the budget includes the refundable deposit.
3. Implement local semantic matching with a bundled multilingual embedding model where available. Cache listing vectors by content hash and model version. Use dictionary and full-text matching when the model is absent. Label the fallback accurately.
4. Filter published listings by date, actual unit count, service area, required accessories and hard budget before ranking. Normalize each score to 0–1. Start with 45% task match, 25% affordability, 20% proximity and 10% review quality. Use a neutral rating for new owners and stable ID tie-breaking.
5. Fetch prices and availability from the same services as checkout. Explain each match using catalog facts. Offer a package only if all components fit. Record anonymous feedback and measure clicks, confirmed bookings and zero-result searches.
6. Optional hosted AI may extract structured filters with user consent. Validate output against an allowlist. Exclude personal documents, addresses and payment details. Treat listing text as untrusted data. The assistant cannot authorize actions, invent listings or change prices.

## 6. Availability, pricing and reservations

Store timestamps in UTC and display branch-local times. Use half-open intervals [start, end). The occupied interval includes preparation and turnaround buffers. Verify opening hours for each handoff. Allow rentals across closed nights. A calendar day with partial availability must show actual selectable slots.

- Hourly mode rounds up to the next hour. Daily mode rounds up to the next 24 hours. For automatic selection compare a full daily quote with full 24-hour blocks plus hourly remainder, and an all-hourly quote. Skip unsupported options. Apply minimum periods first and show the chosen calculation.
- Multiply by quantity, apply package discount to eligible rent only, then add delivery, return collection, disclosed fees and configured taxes. Calculate deposits separately per unit. Use integer paisa and round percentage lines half up. Never accept totals from the client.
- Example with no tax or service fee. A projector costs PKR 500/hour or 3,000/day. Seven hours costs 3,000 on automatic pricing. Add 400 delivery and 5,000 refundable deposit. Show rental plus delivery of 3,400 and total due of 8,400. A clean return releases or refunds 5,000.
- Save immutable quote lines, currency, selected methods, policy version and expiry. A quote alone reserves nothing. At checkout lock requested units in stable order, revalidate the quote, expire stale holds, allocate every unit and delivery slot in one transaction and create a 10-minute hold. Roll back the entire package on conflict.
- Use a database exclusion constraint as the final concurrency guard. Maintenance uses the same allocation table. Run expiry jobs and recheck expiry during checkout. Never wait for a payment network call inside a database transaction.

~~~sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE allocations
  ADD CONSTRAINT valid_window CHECK (occupied_from < occupied_until),
  ADD CONSTRAINT no_unit_overlap EXCLUDE USING gist (
    unit_id WITH =,
    tstzrange(occupied_from, occupied_until, '[)') WITH &&
  ) WHERE (state IN ('HELD','RESERVED','OUT','MAINTENANCE'));
~~~

Make both bounds, unit ID and state non-null. Translate overlap errors to HTTP 409. Track physical custody independently. An overdue unit cannot be handed out again. Flag affected future bookings, offer an equivalent unit with consent or arrange cancellation and refund. Never silently replace an item.

## 7. Booking, custody and money

| Current state | Trigger and required checks | Result |
|---|---|---|
| HELD | Verified payment and deposit coverage before expiry | CONFIRMED and reserved units |
| HELD | Timeout or abandonment | EXPIRED, release capacity and void pending authorization |
| CONFIRMED | Staff complete prep checklist | READY and notify renter |
| READY | Both parties acknowledge pickup evidence and one-time handover code | ACTIVE, record custodian and timestamp |
| ACTIVE | Return received and unit checklist recorded | INSPECTION, quarantine any damaged unit |
| INSPECTION | Clean return or review deadline with no claim | SETTLING, initiate deposit release |
| INSPECTION | Evidence-backed claim | DISPUTED, isolate disputed amount |
| DISPUTED | Recorded agreement or authorized resolution | SETTLING with itemized decision |
| SETTLING | Required refunds and deposit actions verified | COMPLETED, receipt and review invitation |
| CONFIRMED or READY | Valid cancellation before handover | CANCELLED, release stock and track refund independently |

### Fulfillment and returns

- Support self-pickup, owner delivery, self-return and owner collection. Select separate outbound and return slots. Validate address within zone, branch hours, capacity and fees. Reserve slot capacity atomically. Reschedule by securing the new slot before releasing the old one.
- For delivery, record dispatch, assigned staff, arrival and recipient confirmation. Failed handoff keeps custody with the supplier and opens rescheduling or cancellation. Record no-shows for review without automatically forfeiting deposits.
- Capture before and after photos per tagged unit, existing defects, accessory counts, meter readings when applicable, comments and acknowledgments. Keep originals immutable with timestamps and hashes. Allow disagreement before pickup and a documented staff-assisted exception if a party is absent.
- Permit extensions only after checking the additional interval, deposit coverage and new total. Hold the incremental time during payment. Failure preserves the original end time. Send reminders before due time and escalate overdue rentals to support.
- For partial returns keep missing units active, close returned lines separately and show outstanding items. Allow a 24-hour demo inspection window per returned unit. A claim requires before/after evidence, an amount and reason. Notify both parties, allow responses and record the decision. Never auto-charge damage based on an image.

### Payment and refund rules

- Use provider-hosted checkout. Track rental payment, deposit, refunds and owner payout independently. Use authorization only when supported for the full required period. Otherwise disclose a separate refundable charge before consent. Show authorization release and cash refund as distinct events.
- Verify signed provider events, event uniqueness, merchant, amount, currency and booking reference. A browser redirect cannot confirm payment. On late success after expiry, void or refund and notify the renter. Never revive expired inventory.
- Demo cancellation policy gives a full refund before pickup and for owner cancellation. After pickup use the return workflow. Show the exact refund preview before cancellation. Keep a pending status until verified. Retry transient failures with the same idempotency key and route persistent failures to finance.
- For a PKR 5,000 deposit and a PKR 1,200 claim, return 3,800 immediately where supported. If the final award is 700, return another 500 and credit 700 to the owner. Never deduct beyond the covered balance. Record any excess as a separate unresolved claim.
- Post balanced, append-only ledger transactions. Reverse errors with compensating entries. Hold owner payout until settlement and dispute clearance. Reconcile provider balances daily. Confirm production provider capabilities and local business policies before enabling live money movement.

## 8. PostgreSQL data model

Use UUID primary keys, foreign keys, creation and update timestamps, and version numbers for concurrent edits. Preserve historical booking snapshots. Restrict deletion of referenced financial and custody records.

| Tables | Required fields and constraints |
|---|---|
| users, sessions, verification_tokens, addresses | Unique normalized email, verified contacts, password hash, account status, token digest, expiry, revocation, address owner |
| organizations, memberships, branches, verification_files | Owner type, approval status, unique user and organization membership, role, branch scope, coordinates, timezone, hours, private file reference |
| categories, listings, listing_media, units | Category, branch, unique slug, localized title, specs JSON, hourly and daily rates, deposit, buffers, publication status, unique organization asset tag, custody and condition |
| packages, package_items, favorites | Branch, discount basis points, unique package and listing pair, required quantity, optional flag, unique user and saved item |
| quotes, quote_lines, policies | Renter, branch, interval, expiration, line amounts, total, currency, policy snapshot and consent timestamp |
| bookings, booking_lines, allocations, booking_events | Unique booking reference, renter, owner, status, quoted price snapshot, assigned units, occupied bounds, hold expiry, actor and event history |
| delivery_slots, fulfillment_tasks | Branch, direction, start, end, capacity, reserved count, booking, encrypted address snapshot, assignee, status and proof |
| inspections, inspection_items, evidence, disputes | Booking line, unit, stage, actor, checklist, evidence keys, hashes, response deadline, requested and awarded amounts, decision maker |
| payments, deposits, refunds, payouts, provider_events | Booking, purpose, amount, currency, provider ID, unique provider event ID, status and retry metadata |
| ledger_transactions, ledger_entries | Unique business event, account, currency, debit or credit, amount. Enforce balance per transaction and currency before commit |
| conversations, messages, notifications, reviews | Participants, booking, sender, read time, delivery state, rating 1–5, one review per renter and completed booking |
| audit_events, outbox, idempotency_keys | Actor, action, redacted change, correlation ID, job state, attempts, unique actor plus action plus key, request hash and saved response |

Index branch coordinates with GiST, listing search text with GIN, bookings by renter/status/date and owner/status/date, allocations by unit/time, holds by expiry, and pending jobs by next attempt. Include tenant matching constraints for unit, branch and booking ownership. Use database checks for nonnegative amounts and valid quantities. Use transactions for cross-row invariants.

## 9. API contract

Prefix routes with /api/v1. Publish OpenAPI definitions and examples. Return stable machine-readable errors with code, message, fieldErrors and requestId. Use cursor pagination with a maximum of 50 records. Require Idempotency-Key on booking, payment, inspection submission, refund and payout actions. Replaying identical input returns the original result. Reject changed input under the same key.

| Method and path | Behavior |
|---|---|
| POST /auth/register, /auth/login, /auth/verify, /auth/logout, /auth/recover, /auth/reset | Create or revoke sessions and verify single-use tokens |
| GET /listings, /listings/{slug}, /packages/{slug}, /availability | Public catalog, filtered search, unit counts and bookable slots |
| POST /recommendations | Return interpreted filters, clarification, ranked catalog IDs and reasons |
| POST /quotes | Validate item IDs, quantity, dates, fulfillment and branch. Return itemized totals, policy and expiry |
| POST /bookings | Accept quoteId and policyVersion. Return bookingId, HELD status and expiresAt |
| POST /bookings/{id}/payment, /webhooks/payments | Start checkout and separately process verified provider events |
| GET /bookings, /bookings/{id}, /bookings/{id}/receipt | Scoped history, timeline, financial status and receipt |
| POST /bookings/{id}/cancel, /bookings/{id}/extend, /bookings/{id}/reschedule | Preview changes first, then commit using accepted quote or policy version |
| POST /bookings/{id}/inspections, /bookings/{id}/handover, /bookings/{id}/return | Validate custody, tagged units, evidence and acknowledgments |
| POST /bookings/{id}/disputes, /disputes/{id}/responses, /bookings/{id}/reviews | Enforce eligibility, deadlines and participant checks |
| GET, POST, PATCH /owner/listings, /owner/units, /owner/packages, /owner/blocks | Scoped collection reads and creates, ID-based updates with version checks |
| GET /owner/calendar, /owner/metrics, /owner/statements | Branch and date scoped aggregates with drill-down |
| POST /admin/verifications/{id}/decision, /admin/disputes/{id}/resolve, /finance/refunds/{id}/retry | Role-scoped, audited decisions with reasons |

Add corresponding endpoints for addresses, favorites, staff, branch settings, upload signing, conversations, notification preferences, fulfillment status, moderation and payouts. Map invalid fields to 422, expired sessions to 401, denied actions to 403, inaccessible private records to 404, state conflicts to 409 and throttling to 429.

## 10. Validation and security requirements

Apply shared validation in forms and repeat on the server. Enforce critical invariants in PostgreSQL. Reject unexpected fields, including client-supplied roles, owner IDs, payment status and calculated totals.

| Input | Validation and recovery |
|---|---|
| Identity | Trim email, normalize Pakistani phone numbers to +92 format, verify changed contacts and prevent duplicate verified identifiers |
| Listing | Title 5–100 characters, description 30–4,000, approved category, 1–10 photos, at least one positive rate, nonnegative deposit and one ready unit before publication |
| Booking | Future start, end after start, 30-minute increments, 1 hour to 30 days by default, positive integer quantities within stock, compatible branch and valid slot |
| Bundle | At least two distinct required listings, positive quantities, discount 0–10,000 basis points and no self-reference |
| Location | Latitude −90 to 90, longitude −180 to 180, valid city, street and contact for delivery. Recheck zone on server |
| Evidence | JPEG, PNG or WebP up to 8 MB each. Accept PDF only for private verification up to 10 MB. Inspect actual bytes, scan, limit decoded dimensions and strip metadata from display copies |
| Refund | Positive integer minor units within remaining refundable balance. Lock balance during approval. Include pending refunds in the limit |
| Review | Completed booking, integer rating 1–5, plain text up to 1,000 characters. Allow reporting and moderation |

### Security checklist

- Hash passwords with Argon2id. Use secure HttpOnly SameSite cookies, rotate sessions on login and privilege changes, revoke on reset and protect mutations against CSRF. Require MFA for staff with privileged access.
- Throttle login, reset, OTP, AI, upload and checkout requests by account and IP. Use generic recovery responses. Scope pickup codes to booking and action, hash them, expire after five minutes and invalidate after five failed attempts or successful use.
- Authorize every object lookup and export. Test cross-tenant access. Use parameterized queries, escaped output, restrictive CSP, explicit CORS origins, TLS and separate database credentials for runtime and migrations.
- Keep verification files and evidence private. Issue short-lived authorized download links. Log access without storing document contents. Protect originals from edits. Encrypt sensitive fields, redact logs and keep secrets exclusively on the server.
- Avoid raw card data. Process webhooks from the raw signed body, reject stale or invalid signatures and deduplicate events. Apply valid transitions only. Reconcile out-of-order events against provider state.
- Prevent CSV formula injection, sanitize user content and restrict uploads to server-issued object keys. Require fresh authentication and notify the owner on payout destination changes.
- Define retention periods for identity documents, messages and evidence before launch. Support data export and deletion requests with recorded exceptions for open disputes or required records. Never send private evidence to the recommendation model.

## 11. Acceptance scenarios

Run these against an isolated PostgreSQL database with seeded users and a controllable clock. Verify UI, API, persisted state and relevant ledger entries.

| ID | Scenario | Expected result |
|---|---|---|
| U01 | Guest declines GPS and selects Bahawalpur | Results use selected city. Exact pickup address stays private |
| U02 | Renter requests a projector under PKR 3,000 in Roman Urdu | Assistant clarifies missing time and shows only eligible catalog items within the agreed budget |
| U03 | Owner submits incomplete listing | Field errors appear, draft remains saved and public search excludes it |
| U04 | Two renters reserve the last unit simultaneously | Exactly one hold succeeds. Other receives 409 and alternate dates |
| U05 | Kit needs two speakers but one is blocked | Entire kit fails without orphan holds or delivery reservations |
| U06 | One booking ends at noon and the next starts at noon | Allowed with zero buffer, rejected with a 30-minute turnaround |
| U07 | Payment succeeds after hold expiry | No duplicate reservation. Refund or void is queued once |
| U08 | Same payment event arrives three times | One confirmation, one ledger posting and one notification |
| U09 | Delivery address moves outside the service area | Show pickup option and retain prior booking until accepted |
| U10 | Pickup code is reused or belongs to another booking | Reject and leave custody unchanged |
| U11 | Extension overlaps another booking | Reject extension, retain original dates and collect no extra charge |
| U12 | Two of three units return clean | Returned units close independently. Third unit remains outstanding |
| U13 | Owner requests 1,200 against 5,000 and receives 700 | Renter receives 4,300 in total. Ledger balances and decision is visible |
| U14 | Owner cancels before pickup and provider refund fails | Release stock, show refund pending, retry safely and alert finance |
| U15 | Staff from another branch requests evidence or statement | No private data returned. Record denied access |
| U16 | AI service and external maps are unavailable | Local matching and city-based list search still work |
| U17 | Renter edits total or submits a negative deposit | Server rejects tampering and makes no financial change |
| U18 | Owner dashboard is refreshed after settlement | Earnings match ledger and CSV. Deposits excluded |
| U19 | Suspended owner has active rentals | Block new reservations while preserving return and support paths |
| U20 | User completes checkout on a 360 px Urdu screen | No clipped totals, inaccessible controls or reversed phone numbers |

## 12. Delivery plan and definition of done

1. **Foundation.** Set up workspace, database migrations, local services, auth, roles, design system, localization and seed data.
2. **Marketplace.** Build supplier approval, inventory, packages, search, assistant, listing details, calendar and favorites.
3. **Booking.** Implement quote engine, concurrency controls, payment simulator, delivery slots, cancellation and receipts.
4. **Operations.** Implement handovers, evidence, extensions, returns, disputes, refunds, payout reconciliation and both dashboards.
5. **Release.** Run accessibility, tenant isolation, concurrency, recovery and end-to-end tests. Document deployment, rollback, monitoring and production integration requirements.

### Required repository handoff

- README with exact setup commands, .env.example without secrets, Docker Compose, lockfile, migrations, repeatable seed script, OpenAPI document and architecture notes.
- Provide npm scripts for dev, worker, db:migrate, db:seed, lint, typecheck, test, test:integration, test:e2e and build. Test a fresh install and a restart with persisted bookings.
- Seed fictional renters, two independent suppliers, branch staff, support, finance and admin. Include Bahawalpur, Lahore and Karachi, 20 listings, three packages, blocked dates, an overdue return and a disputed deposit. Generate demo credentials only in local environments.
- Use Vitest for pricing and transitions, real PostgreSQL integration tests for locks and ledger balances, and Playwright for renter, owner and admin journeys. CI must fail on migration errors, type errors or failing tests.
- Run expiry, reminders, inspection deadlines, refund retries and reconciliation as idempotent jobs. Write outbox events in the same transaction as state changes. Provide a failed-job view and replay controls.
- Configure health checks, structured logs, request IDs, error tracking, database backups and a tested restore procedure. Alert on payment mismatches, stuck holds, delayed refunds and worker failures.
- Report completed features, test results, skipped checks and remaining integration dependencies. Never represent a simulated payment or untested workflow as live.

### Five-minute demo

Sign in as an owner and publish a projector kit. Switch to a renter in another browser, ask for a presentation setup in Bahawalpur, check the matched kit and reserve it. Attempt the same slot from a second account to demonstrate conflict protection. Complete simulated payment, record collection and return, then show the deposit refund and owner statement. Refresh both dashboards to demonstrate database persistence.
