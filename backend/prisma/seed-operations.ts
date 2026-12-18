// Demo rentals that exercise phase 4: one overdue return, one disputed deposit, one completed rental ready for
// payout, and a payout account. Built with the real library functions and a past "now", so every row, ledger
// posting and event is exactly what the app would have produced. Safe to run again: each scenario runs once.
import type { PrismaClient } from "@prisma/client";
import sharp from "sharp";
import { createHash, randomUUID } from "node:crypto";
import { quoteRequestSchema } from "@rentsathi/shared";
import { activePolicy, applyProviderEvent, createBooking, createQuote, startPayment } from "../src/lib/booking";
import { handover, handoverCodeOf, markReady, openClaim, recordReturn, settleClean } from "../src/lib/custody";
import { MERCHANT_ID } from "../src/lib/payments";
import { newKey, putObject } from "../src/lib/storage";
import { encryptJson } from "../src/lib/secure";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PK = 5 * HOUR;
/** Pakistan midnight `daysAgo` days before today. */
const pkMidnight = (daysAgo: number) => {
  const local = Date.now() + PK;
  return new Date(local - (local % DAY) - PK - daysAgo * DAY);
};

type Scenario = { name: string; listing: string; start: Date; end: Date; bookedAt: Date };

export async function seedOperations(prisma: PrismaClient, renterEmail: string, ownerEmail: string, orgId: string) {
  const renter = await prisma.user.findUniqueOrThrow({ where: { email: renterEmail } });
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail } });
  const done: string[] = [];

  const photo = async (bookingId: string, uploaderId: string, role: "RENTER" | "OWNER", caption: string) => {
    const buf = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 120, g: 130, b: 140 } } }).jpeg().toBuffer();
    const key = newKey("evidence", "jpg");
    await putObject(key, buf);
    const e = await prisma.evidence.create({
      data: { bookingId, uploaderId, uploaderRole: role, objectKey: key, mimeType: "image/jpeg", sizeBytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex"), caption },
    });
    return e.id;
  };

  /** Quote → hold → pay → ready → handover, all at past times. Returns the booking and its units. */
  const rentOut = async (s: Scenario) => {
    const listing = await prisma.listing.findUnique({ where: { slug: s.listing } });
    if (!listing) throw new Error(`listing ${s.listing} not seeded`);
    const input = quoteRequestSchema.parse({ items: [{ listingId: listing.id, quantity: 1 }], start: s.start.toISOString(), end: s.end.toISOString() });
    const q = await createQuote(input, renter.id, s.bookedAt);
    const policy = await activePolicy();
    const { id: bookingId } = await createBooking(q.id, renter.id, policy.version, s.bookedAt);
    const pay = await startPayment(bookingId, renter.id, s.bookedAt);
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    await applyProviderEvent({ id: `evt_seed_${randomUUID()}`, type: "checkout.succeeded", data: { sessionId: pay.sessionId, reference: b.reference, amount: pay.amount, currency: "PKR", merchant: MERCHANT_ID } }, new Date(s.bookedAt.getTime() + 60_000));
    await markReady(bookingId, owner.id, { unitsChecked: true, accessoriesPacked: true, cleaned: true, note: "Demo seed" });
    const allocs = await prisma.allocation.findMany({ where: { bookingId }, select: { unitId: true } });
    const ready = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    const check = async (condition: "OK" | "DAMAGED", caption: string) => Promise.all(allocs.map(async (a) => ({
      unitId: a.unitId, condition, accessoriesCounted: listing.accessories.length, evidenceIds: [await photo(bookingId, owner.id, "OWNER", caption)],
    })));
    await handover(bookingId, owner.id, { code: handoverCodeOf(ready)!, units: await check("OK", "At pickup") }, s.start);
    await prisma.bookingEvent.create({ data: { bookingId, type: "demo_seed", data: { scenario: s.name } } });
    return { bookingId, check, unitIds: allocs.map((a) => a.unitId) };
  };

  const seeded = async (name: string) =>
    !!(await prisma.bookingEvent.findFirst({ where: { type: "demo_seed", data: { path: ["scenario"], equals: name } } }));
  const run = async (name: string, fn: () => Promise<void>) => {
    if (await seeded(name)) return;
    try {
      await fn();
      done.push(name);
    } catch (e) {
      console.warn(`Skipped demo scenario "${name}": ${(e as Error).message}`);
    }
  };

  // Out since three days ago, due back two days ago: shows as overdue on the dashboard and alerts support.
  await run("overdue", async () => {
    const base = pkMidnight(3);
    await rentOut({ name: "overdue", listing: "epson-3500-projector-bwp", bookedAt: new Date(base.getTime() + 8 * HOUR), start: new Date(base.getTime() + 11 * HOUR), end: new Date(base.getTime() + DAY + 15 * HOUR) });
  });

  // Returned damaged yesterday; the supplier claimed part of the deposit and the renter has three days to respond.
  await run("disputed", async () => {
    const base = pkMidnight(2);
    const s = { name: "disputed", listing: "honda-generator-3kva-bwp", bookedAt: new Date(base.getTime() + 8 * HOUR), start: new Date(base.getTime() + 11 * HOUR), end: new Date(base.getTime() + DAY + 11 * HOUR) };
    const r = await rentOut(s);
    await recordReturn(r.bookingId, owner.id, { units: await r.check("DAMAGED", "Cracked fuel cap at return") }, s.end);
    await openClaim(r.bookingId, owner.id, {
      unitIds: r.unitIds, amount: 250000, reason: "Fuel cap cracked and the pull-start cord is frayed. Replacement parts cost Rs 2,500.",
      evidenceIds: [await photo(r.bookingId, owner.id, "OWNER", "Close-up of the cracked cap")],
    }, new Date(s.end.getTime() + HOUR));
  });

  // Returned clean last week: completed, deposit refunded, and waiting for finance to pay the supplier.
  await run("completed", async () => {
    const base = pkMidnight(7);
    const s = { name: "completed", listing: "jbl-partybox-pair-bwp", bookedAt: new Date(base.getTime() + 8 * HOUR), start: new Date(base.getTime() + 11 * HOUR), end: new Date(base.getTime() + 18 * HOUR) };
    const r = await rentOut(s);
    await recordReturn(r.bookingId, owner.id, { units: await r.check("OK", "At return") }, s.end);
    await settleClean(r.bookingId, owner.id, new Date(s.end.getTime() + HOUR));
  });

  // So finance can try a payout straight away. The IBAN is a made-up demo number.
  const iban = "PK36SCBL0000001123456702";
  await prisma.payoutAccount.upsert({
    where: { organizationId: orgId },
    update: {},
    create: { organizationId: orgId, accountTitle: "Sana's Projector & Sound", bankName: "Demo Bank", ibanEnc: encryptJson(iban), last4: iban.slice(-4), updatedById: owner.id },
  });
  return { scenarios: done };
}
