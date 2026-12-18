# Production integrations

What RentSathi needs from outside services before real customers can use it, and what is simulated today.
**Nothing in this release moves real money online. Real email is sent only when `SMTP_URL` is set.**

| Area | Today | Needed for go-live | Code seam |
|---|---|---|---|
| Payments (checkout, refunds, payouts) | **Simulator.** Hosted checkout page, signed webhooks, refund and payout calls, failure switches for tests. Refused when `NODE_ENV=production`. | A Pakistani payment provider adapter and a payout (bank transfer) adapter. | `backend/src/lib/payments.ts` |
| Outgoing email | **SMTP when `SMTP_URL` is set** (nodemailer), with invoice PDFs attached. Otherwise a dev mailbox: messages are written to `MAIL_DIR` and listed at `/dev/mail`. | An SMTP account and its `SMTP_URL`. | `backend/src/lib/mailer.ts` (`sendMail`) |
| File storage | **Local disk** (`UPLOAD_DIR`), as requested for this project. | A persistent volume (shared if there are several API hosts), backed up with the database. Object storage is optional later. | `backend/src/lib/storage.ts` |
| Maps and geocoding | **None.** Customers choose a city (stored city centre) or share browser GPS. Distances are computed in PostgreSQL. | Nothing required. An address search or geocoder would improve delivery-radius checks. | `backend/src/routes/bookings.ts` (fulfillment), `shared/src/cities.ts` |
| Assistant | **Local matching** (Roman Urdu and English rules over the catalog). No external AI service. Works with no network. | Nothing required. An AI model could be added behind the same endpoint. | `shared/src/assistant.ts`, `backend/src/routes/planning.ts` |
| SMS / WhatsApp | None. | Optional. | — |
| Error tracking | A webhook (`ERROR_WEBHOOK_URL`) gets a JSON report for each unexpected error. | Point it at your tracker or a relay. | `backend/src/lib/monitoring.ts` |

## Payments

The rest of the system already treats the provider as an external party. These parts work today:
- Checkout is hosted by the provider: the renter is redirected and never enters card data on RentSathi.
- The booking is confirmed only by a **signed webhook** (HMAC, timestamped, rejected when stale). Webhooks are
  idempotent by event ID, and the money is checked against the booking.
- Refunds and payouts are called **after** the database transaction commits, with a stable idempotency key
  (`refund:{id}`, `payout:{id}`), so a retry can never pay twice.
- A payment that arrives after the hold expired is refunded once. Failed refunds and payouts stay visible to
  finance, with retry buttons.
- Every movement is posted to the double-entry ledger and checked daily by reconciliation.

A live adapter must provide:
1. `createCheckout(booking, amount, returnUrl)` → the provider's session ID and checkout URL. This replaces
   `newSessionId`/`checkoutUrl`.
2. Webhook verification in the provider's own format. This replaces `verify` in `payments.ts`. Map the provider's
   events to `checkout.succeeded` and `checkout.failed`.
3. `refund(idempotencyKey, amount)`: partial refunds against the original capture, idempotent by key.
4. `payout(idempotencyKey, amount, account)`: a bank transfer to the supplier's IBAN. The IBAN is stored encrypted
   (`payout_accounts.iban_enc`); decrypt it only inside the adapter.
5. A way to list the provider's settled transactions per day, so reconciliation can compare the provider against the
   ledger and not only the ledger against itself. This is the one reconciliation check still missing.

Until the adapter exists, `PAYMENT_PROVIDER=live` is refused at start-up, so the simulator can never be presented as
live. Also decide on deposit handling: either an authorization hold (if the provider supports holds for the full
rental period) or a separate refundable charge disclosed before payment (the current behaviour).

## Email

Email is used for:
- password reset links
- booking confirmed (with the invoice PDF), ready, cancelled and completed
- due-soon and overdue reminders
- claims and dispute decisions
- payout-account changes (sent to every owner)
- staff and owner notices

Following this project's decision, there is **no** sign-up verification email and no OTP.

Messages are queued in the outbox inside the same transaction as the change that triggers them. They are retried with
backoff and appear under **Failed jobs** if they keep failing. A transport only has to implement `sendMail({ to,
subject, text })` and throw on failure. Use a domain with SPF, DKIM and DMARC set up, and set `MAIL_FROM`.

## File storage

Photos and documents are checked by their real bytes (sharp for images; PDFs checked separately). Listing photos are
re-encoded without EXIF data. Evidence is stored unmodified with its SHA-256. Private files (verification documents
and evidence) are only served through authorized API routes, never directly by the web server.

In production, `UPLOAD_DIR` must be:
- on persistent storage
- shared if more than one API host runs
- included in backups (`backup.sh` already archives it)

To move to object storage later, replace `putObject`/`getObject`/`deleteObject` in `storage.ts`. Keep the files
private and keep serving them through the API.
