import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { ACCOUNTS, balance } from "../src/lib/ledger";
import { MERCHANT_ID, sign, simulatorControls } from "../src/lib/payments";
import { processRefund, REFUND_MAX_ATTEMPTS } from "../src/lib/booking";
import { tick } from "../src/jobs";
import { app, client, ORIGIN, register, resetRateLimits } from "./helpers";
import { adminClient, approvedOwner, PREP, publishedListing, uid } from "./fixtures";

beforeEach(() => resetRateLimits());
afterEach(() => simulatorControls.reset());

type C = ReturnType<typeof client>;
const idem = (c: C, path: string, body: object = {}, key = randomUUID()) =>
  c.agent.post(`/api/v1${path}`).set("Origin", ORIGIN).set("Idempotency-Key", key).send(body);

// 2031-05-01 10:00–18:00 Pakistan time.
const WINDOW = { start: "2031-05-01T05:00:00.000Z", end: "2031-05-01T13:00:00.000Z" };
let dayOffset = 0;
/** A fresh day per test, so tests sharing listings never collide. */
const day = () => {
  const d = new Date(Date.UTC(2031, 5, 1) + dayOffset++ * 86_400_000).toISOString().slice(0, 10);
  return { start: `${d}T05:00:00.000Z`, end: `${d}T13:00:00.000Z`, date: d };
};

async function setup(over: Record<string, unknown> = {}) {
  const owner = await approvedOwner();
  const admin = await adminClient();
  const l = await publishedListing(owner, admin, over);
  return { owner, admin, l };
}

async function quote(c: C, body: object) {
  return c.post("/quotes", body);
}

async function hold(c: C, listingId: string, w = day(), quantity = 1) {
  const q = await quote(c, { items: [{ listingId, quantity }], start: w.start, end: w.end });
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  const b = await idem(c, "/bookings", { quoteId: q.body.id, policyVersion: q.body.policy.version, acceptPolicy: true });
  return { q, b };
}

/** Delivers a signed simulator event straight to the webhook, as the provider would. */
async function deliver(sessionId: string, type: "checkout.succeeded" | "checkout.failed" = "checkout.succeeded", over: Record<string, unknown> = {}, id = `evt_${uid()}${uid()}`) {
  const payments = await prisma.payment.findMany({ where: { sessionId }, include: { booking: true } });
  const ev = {
    id, type,
    data: { sessionId, reference: payments[0]!.booking.reference, amount: payments.reduce((s, p) => s + p.amount, 0), currency: "PKR", merchant: MERCHANT_ID, ...over },
  };
  const raw = JSON.stringify(ev);
  return request(app).post("/api/v1/webhooks/payments").set("content-type", "application/json").set("x-sim-signature", sign(raw)).send(raw);
}

async function paidBooking(c: C, listingId: string, w = day()) {
  const { b } = await hold(c, listingId, w);
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  const pay = await idem(c, `/bookings/${b.body.bookingId}/payment`);
  expect(pay.status).toBe(200);
  const hook = await deliver(pay.body.sessionId);
  expect(hook.body.result).toBe("applied: confirmed");
  return { bookingId: b.body.bookingId as string, sessionId: pay.body.sessionId as string };
}

async function ledgerBalanced() {
  const rows = await prisma.ledgerEntry.groupBy({ by: ["direction"], _sum: { amount: true } });
  const s = (d: string) => rows.find((r) => r.direction === d)?._sum.amount ?? 0;
  expect(s("DEBIT")).toBe(s("CREDIT"));
}

describe("quotes", () => {
  it("prices on the server, rejects client-sent prices and too-soon starts", async () => {
    const { l } = await setup();
    const r = await register("renter");
    const q = await quote(r.c, { items: [{ listingId: l.id, quantity: 1 }], ...WINDOW });
    expect(q.status).toBe(201);
    // 8 hours: hourly 8 × 500 = 4,000 vs daily 3,000 → daily wins.
    expect(q.body.rent).toBe(300000);
    expect(q.body.deposit).toBe(500000);
    expect(q.body.totalDue).toBe(800000);
    expect(q.body.policy.version).toBe("demo-2026-12");

    const tampered = await quote(r.c, { items: [{ listingId: l.id, quantity: 1 }], ...WINDOW, total: 1 });
    expect(tampered.status).toBe(422);

    const soon = new Date(Math.ceil((Date.now() + 30 * 60_000) / 1_800_000) * 1_800_000);
    const tooSoon = await quote(r.c, { items: [{ listingId: l.id, quantity: 1 }], start: soon.toISOString(), end: new Date(soon.getTime() + 2 * 3_600_000).toISOString() });
    expect(tooSoon.status).toBe(422);
    expect(tooSoon.body.fieldErrors.start).toBeTruthy();
  });

  it("U09: delivery outside the service area is refused with pickup offered", async () => {
    const { l } = await setup({ delivery: true, deliveryFee: 50000 });
    const r = await register("renter");
    const w = day();
    const f = await r.c.get(`/fulfillment?listingId=${l.id}&date=${w.date}`);
    expect(f.body).toMatchObject({ delivery: true, selfPickup: true, deliveryFee: 50000, serviceRadiusKm: 15 });
    expect(f.body.outboundSlots).toHaveLength(6);
    const outboundSlotId = f.body.outboundSlots[0].id; // 08:00–10:00 PKT, before a 10:00 start
    const returnSlotId = f.body.returnSlots.find((s: { startsAt: string }) => s.startsAt === w.end).id; // 18:00 PKT
    const addr = { line: "House 4, Street 9", area: "Gulberg", city: "Lahore", latitude: 31.52, longitude: 74.35, contactName: "Ali", contactPhone: "03001234567" };
    const far = await quote(r.c, { items: [{ listingId: l.id, quantity: 1 }], start: w.start, end: w.end, outbound: "DELIVERY", returnMethod: "COLLECTION", address: addr, outboundSlotId, returnSlotId });
    expect(far.status).toBe(422);
    expect(far.body.fieldErrors.address).toBeTruthy();
    expect(far.body.pickupAvailable).toBe(true);

    const near = await quote(r.c, { items: [{ listingId: l.id, quantity: 1 }], start: w.start, end: w.end, outbound: "DELIVERY", returnMethod: "COLLECTION", address: { ...addr, city: "Bahawalpur", latitude: 29.40, longitude: 71.69 }, outboundSlotId, returnSlotId });
    expect(near.status, JSON.stringify(near.body)).toBe(201);
    expect(near.body.deliveryFee).toBe(50000);
    expect(near.body.collectionFee).toBe(50000);
    expect(near.body.total).toBe(300000 + 100000);
  });

  it("a delivery booking can be paid in cash on delivery", async () => {
    const { l } = await setup({ delivery: true, deliveryFee: 50000 });
    const r = await register("renter");
    const w = day();
    const f = await r.c.get(`/fulfillment?listingId=${l.id}&date=${w.date}`);
    const addr = { line: "House 4, Street 9", area: "Model Town", city: "Bahawalpur", latitude: 29.40, longitude: 71.69, contactName: "Ali", contactPhone: "03001234567" };
    const q = await quote(r.c, { items: [{ listingId: l.id, quantity: 1 }], start: w.start, end: w.end, outbound: "DELIVERY", address: addr, outboundSlotId: f.body.outboundSlots[0].id });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    const b = await idem(r.c, "/bookings", { quoteId: q.body.id, policyVersion: q.body.policy.version, acceptPolicy: true });
    const paid = await idem(r.c, `/bookings/${b.body.bookingId}/pay-on-pickup`);
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body).toMatchObject({ status: "CONFIRMED", paymentMethod: "ON_PICKUP", cash: { dueAtPickup: q.body.totalDue } });
  });

  it("U19: a suspended supplier takes no new bookings", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    await prisma.organization.update({ where: { id: owner.org.id }, data: { suspendedAt: new Date() } });
    const { start, end } = day();
    const q = await quote(r.c, { items: [{ listingId: l.id, quantity: 1 }], start, end });
    expect(q.status, JSON.stringify(q.body)).toBe(409);
  });
});

describe("holds and payment", () => {
  it("holds, pays and confirms; the webhook is idempotent (U08) and the ledger balances", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const { b } = await hold(r.c, l.id);
    expect(b.status).toBe(201);
    expect(b.body.status).toBe("HELD");
    expect(await prisma.allocation.count({ where: { bookingId: b.body.bookingId, state: "HELD" } })).toBe(1);

    // Before confirmation the exact pickup address stays hidden.
    const before = await r.c.get(`/bookings/${b.body.bookingId}`);
    expect(before.body.supplier.addressLine).toBeUndefined();

    const key = randomUUID();
    const pay1 = await idem(r.c, `/bookings/${b.body.bookingId}/payment`, {}, key);
    const pay2 = await idem(r.c, `/bookings/${b.body.bookingId}/payment`, {}, key);
    expect(pay2.body).toEqual(pay1.body); // replayed
    expect(pay1.body.checkoutUrl).toContain("/checkout/pay?session=");

    const evId = `evt_${uid()}${uid()}`;
    const first = await deliver(pay1.body.sessionId, "checkout.succeeded", {}, evId);
    expect(first.body.result).toBe("applied: confirmed");
    const dup = await deliver(pay1.body.sessionId, "checkout.succeeded", {}, evId);
    expect(dup.body.duplicate).toBe(true);
    expect(await prisma.ledgerTransaction.count({ where: { bookingId: b.body.bookingId } })).toBe(1);

    const after = await r.c.get(`/bookings/${b.body.bookingId}`);
    expect(after.body.status).toBe("CONFIRMED");
    expect(after.body.supplier.addressLine).toBeTruthy();
    expect(await prisma.allocation.count({ where: { bookingId: b.body.bookingId, state: "RESERVED" } })).toBe(1);

    await prisma.$transaction(async (tx) => {
      expect(await balance(tx, ACCOUNTS.ownerPayable(owner.org.id))).toBe(-300000);
      expect(await balance(tx, ACCOUNTS.depositsHeld(b.body.bookingId))).toBe(-500000);
    });
    await ledgerBalanced();
    expect(await prisma.outbox.count({ where: { dedupeKey: `booking-confirmed:${b.body.bookingId}` } })).toBe(1);

    const receipt = await r.c.get(`/bookings/${b.body.bookingId}/receipt`);
    expect(receipt.status).toBe(200);
    expect(receipt.body.money.totalDue).toBe(800000);

    // Owner sees the order and can mark it ready.
    const orders = await owner.c.get(`/owner/orders?organizationId=${owner.org.id}`);
    expect(orders.body.items.map((o: { id: string }) => o.id)).toContain(b.body.bookingId);
    expect((await owner.c.post(`/owner/orders/${b.body.bookingId}/ready`).send(PREP)).body.status).toBe("READY");
  });

  it("rejects bad signatures and mismatched amounts without confirming", async () => {
    const { l } = await setup();
    const r = await register("renter");
    const { b } = await hold(r.c, l.id);
    const pay = await idem(r.c, `/bookings/${b.body.bookingId}/payment`);
    const raw = JSON.stringify({ id: "evt_forged1", type: "checkout.succeeded", data: { sessionId: pay.body.sessionId, reference: "x", amount: 1, currency: "PKR", merchant: MERCHANT_ID } });
    const forged = await request(app).post("/api/v1/webhooks/payments").set("content-type", "application/json").set("x-sim-signature", "t=1,v1=abc").send(raw);
    expect(forged.status).toBe(400);
    const wrong = await deliver(pay.body.sessionId, "checkout.succeeded", { amount: 1 });
    expect(wrong.body.result).toBe("rejected: amount mismatch");
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.body.bookingId } })).status).toBe("HELD");
  });

  it("U04: the last unit can't be double-booked; the loser gets the next free time", async () => {
    const { l } = await setup();
    const [a, z] = [await register("renter"), await register("renter")];
    const w = day();
    const [qa, qz] = [
      await quote(a.c, { items: [{ listingId: l.id, quantity: 1 }], start: w.start, end: w.end }),
      await quote(z.c, { items: [{ listingId: l.id, quantity: 1 }], start: w.start, end: w.end }),
    ];
    const res = await Promise.all([
      idem(a.c, "/bookings", { quoteId: qa.body.id, policyVersion: "demo-2026-12", acceptPolicy: true }),
      idem(z.c, "/bookings", { quoteId: qz.body.id, policyVersion: "demo-2026-12", acceptPolicy: true }),
    ]);
    expect(res.map((x) => x.status).sort()).toEqual([201, 409]);
    const loser = res.find((x) => x.status === 409)!;
    expect(loser.body.unavailable?.[0]?.listingId).toBe(l.id);
    expect(loser.body.alternative?.start).toBeTruthy();
    // U05: the failed attempt left nothing behind.
    const held = await prisma.allocation.count({ where: { unit: { listingId: l.id }, state: { not: "RELEASED" } } });
    expect(held).toBe(1);
  });

  it("re-quotes when the price changed, and refuses an unaccepted policy", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const { start, end } = day();
    const q = await quote(r.c, { items: [{ listingId: l.id, quantity: 1 }], start, end });
    const noPolicy = await idem(r.c, "/bookings", { quoteId: q.body.id, policyVersion: "demo-2026-12", acceptPolicy: false });
    expect(noPolicy.status).toBe(422);
    await prisma.listing.update({ where: { id: l.id }, data: { dailyRate: 350000 } });
    const stale = await idem(r.c, "/bookings", { quoteId: q.body.id, policyVersion: "demo-2026-12", acceptPolicy: true });
    expect(stale.status, JSON.stringify(stale.body)).toBe(409);
    expect(stale.body.requote).toBe(true);
    void owner;
  });

  it("U07: a payment after the hold expired is refunded and never revives the booking", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const { b } = await hold(r.c, l.id);
    const pay = await idem(r.c, `/bookings/${b.body.bookingId}/payment`);
    await prisma.booking.update({ where: { id: b.body.bookingId }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    await tick();
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.body.bookingId } })).status).toBe("EXPIRED");
    expect(await prisma.allocation.count({ where: { bookingId: b.body.bookingId, state: "RELEASED" } })).toBe(1);

    const late = await deliver(pay.body.sessionId);
    expect(late.body.result).toBe("applied: late payment refunded");
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: b.body.bookingId }, include: { refunds: true } });
    expect(booking.status).toBe("EXPIRED");
    expect(booking.refunds.every((x) => x.status === "SUCCEEDED")).toBe(true);
    expect(booking.refunds.reduce((s, x) => s + x.amount, 0)).toBe(800000);
    await prisma.$transaction(async (tx) => {
      expect(await balance(tx, ACCOUNTS.refundsDue(b.body.bookingId))).toBe(0);
      expect(await balance(tx, ACCOUNTS.ownerPayable(owner.org.id))).toBe(0);
    });
    await ledgerBalanced();
  });
});

describe("cancellation and refunds", () => {
  it("renter cancels a paid booking: full refund, units and slots released, replay-safe", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const { bookingId } = await paidBooking(r.c, l.id);
    const preview = await r.c.get(`/bookings/${bookingId}/cancel-preview`);
    expect(preview.body).toMatchObject({ allowed: true, refundTotal: 800000 });

    const key = randomUUID();
    const c1 = await idem(r.c, `/bookings/${bookingId}/cancel`, { reason: "Event moved" }, key);
    const c2 = await idem(r.c, `/bookings/${bookingId}/cancel`, { reason: "Event moved" }, key);
    expect(c1.status).toBe(200);
    expect(c2.body).toEqual(c1.body);
    expect(c1.body.status).toBe("CANCELLED");
    expect(c1.body.refunds.every((x: { status: string }) => x.status === "SUCCEEDED")).toBe(true);
    expect(await prisma.allocation.count({ where: { bookingId, state: { not: "RELEASED" } } })).toBe(0);
    expect(await prisma.refund.count({ where: { bookingId } })).toBe(2);
    await prisma.$transaction(async (tx) => {
      expect(await balance(tx, ACCOUNTS.ownerPayable(owner.org.id))).toBe(0);
      expect(await balance(tx, ACCOUNTS.depositsHeld(bookingId))).toBe(0);
    });
    await ledgerBalanced();

    // The freed time can be booked again.
    const again = await register("renter");
    const q = await quote(again.c, { items: [{ listingId: l.id, quantity: 1 }], start: c1.body.startAt, end: c1.body.endAt });
    expect((await idem(again.c, "/bookings", { quoteId: q.body.id, policyVersion: "demo-2026-12", acceptPolicy: true })).status).toBe(201);
  });

  it("U14: a refund that keeps failing goes to finance, and a retry never pays twice", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const { bookingId } = await paidBooking(r.c, l.id);
    simulatorControls.failRefunds(100);
    const cancel = await idem(owner.c, `/owner/orders/${bookingId}/cancel`, { reason: "Projector damaged" });
    expect(cancel.status).toBe(200);
    expect(cancel.body.cancelledByRole).toBe("OWNER");

    const refunds = await prisma.refund.findMany({ where: { bookingId } });
    let later = Date.now();
    for (let i = 1; i < REFUND_MAX_ATTEMPTS; i++) {
      later += 2 * 3_600_000;
      for (const x of refunds) await processRefund(x.id, new Date(later));
    }
    const failed = await prisma.refund.findMany({ where: { bookingId } });
    expect(failed.every((x) => x.status === "FAILED" && x.attempts === REFUND_MAX_ATTEMPTS)).toBe(true);
    expect(await prisma.outbox.count({ where: { topic: "finance.alert", dedupeKey: { in: failed.map((x) => `finance-alert:refund:${x.id}`) } } })).toBe(2);

    // Finance only; renters can't.
    expect((await idem(r.c, `/finance/refunds/${failed[0]!.id}/retry`)).status).toBe(403);
    simulatorControls.failRefunds(0);
    const admin = await adminClient();
    for (const x of failed) {
      const retry = await idem(admin.c, `/finance/refunds/${x.id}/retry`);
      expect(retry.body.status).toBe("SUCCEEDED");
    }
    expect((await idem(admin.c, `/finance/refunds/${failed[0]!.id}/retry`)).status).toBe(409);
    await prisma.$transaction(async (tx) => {
      expect(await balance(tx, ACCOUNTS.ownerPayable(owner.org.id))).toBe(0);
    });
    await ledgerBalanced();
  });

  it("other people's bookings are invisible", async () => {
    const { l } = await setup();
    const r = await register("renter");
    const { bookingId } = await paidBooking(r.c, l.id);
    const stranger = await register("renter");
    expect((await stranger.c.get(`/bookings/${bookingId}`)).status).toBe(404);
    expect((await idem(stranger.c, `/bookings/${bookingId}/cancel`)).status).toBe(404);
    const otherOwner = await approvedOwner();
    expect((await otherOwner.c.get(`/owner/orders/${bookingId}`)).status).toBe(404);
  });
});
