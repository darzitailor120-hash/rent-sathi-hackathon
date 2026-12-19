// Platform commission: a percentage of each rented item's rent, by the item's price, owed by the owner once the cash is taken.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { ACCOUNTS, balance } from "../src/lib/ledger";
import { commissionTiers, dueLimit, tierFor, type Tier } from "../src/lib/commission";
import { statement } from "../src/lib/operations";
import { client, ORIGIN, register, resetRateLimits } from "./helpers";
import { adminClient, approvedOwner, jpeg, PREP, publishedListing, upload } from "./fixtures";

type C = ReturnType<typeof client>;
type Owner = Awaited<ReturnType<typeof approvedOwner>>;
const HOUR = 3_600_000;
const idem = (c: C, path: string, body: object = {}) =>
  c.agent.post(`/api/v1${path}`).set("Origin", ORIGIN).set("Idempotency-Key", randomUUID()).send(body);
const put = (c: C, path: string, body: object) => c.agent.put(`/api/v1${path}`).set("Origin", ORIGIN).send(body);
const bal = (account: string) => prisma.$transaction((tx) => balance(tx, account));

let original: Tier[] = [];
let originalLimit = 0;
beforeEach(async () => {
  await resetRateLimits();
  if (!original.length) { original = await commissionTiers(); originalLimit = await dueLimit(); }
});
afterAll(async () => {
  await prisma.commissionSettings.update({ where: { id: 1 }, data: { dueLimit: originalLimit } });
  await prisma.commissionTier.deleteMany({});
  await prisma.commissionTier.createMany({ data: original });
});

function soon(hours = 2) {
  const start = new Date(Math.ceil((Date.now() + hours * HOUR) / 1_800_000) * 1_800_000);
  return { start: start.toISOString(), end: new Date(start.getTime() + 4 * HOUR).toISOString() };
}

async function units(owner: Owner, id: string) {
  const order = await owner.c.get(`/owner/orders/${id}`);
  return Promise.all(order.body.custody.units.map(async (u: { unitId: string }) => {
    const p = await upload(owner.c, `/owner/orders/${id}/evidence`, await jpeg(), "image/jpeg");
    return { unitId: u.unitId, condition: "OK", accessoriesCounted: 0, evidenceIds: [p.body.id] };
  }));
}

/** Books one item with cash on pickup. */
async function book(renter: { c: C }, listingId: string) {
  const q = await renter.c.post("/quotes", { items: [{ listingId, quantity: 1 }], ...soon() });
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  const b = await idem(renter.c, "/bookings", { quoteId: q.body.id, policyVersion: q.body.policy.version, acceptPolicy: true });
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  expect((await idem(renter.c, `/bookings/${b.body.bookingId}/pay-on-pickup`)).status).toBe(200);
  return { id: b.body.bookingId as string, rent: q.body.rent as number };
}

async function handOver(owner: Owner, renter: { c: C }, id: string) {
  expect((await owner.c.post(`/owner/orders/${id}/ready`, PREP)).status).toBe(200);
  const code = (await renter.c.get(`/bookings/${id}`)).body.custody.handoverCode as string;
  const r = await idem(owner.c, `/owner/orders/${id}/handover`, { code, units: await units(owner, id), cashCollected: true });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}

describe("commission tiers", () => {
  it("picks the highest tier whose minimum the price reaches", () => {
    const tiers = [{ minRate: 0, percentBps: 1000 }, { minRate: 200_000, percentBps: 800 }, { minRate: 1_000_000, percentBps: 500 }];
    expect(tierFor(tiers, 0)).toBe(1000);
    expect(tierFor(tiers, 199_999)).toBe(1000);
    expect(tierFor(tiers, 200_000)).toBe(800);
    expect(tierFor(tiers, 5_000_000)).toBe(500);
    expect(tierFor([], 5_000_000)).toBe(0);
  });

  it("only admins change them, and the first range must start at Rs 0", async () => {
    const admin = await adminClient();
    const user = await register("renter");
    expect((await put(user.c, "/admin/settings/commission", { tiers: [{ minRate: 0, percentBps: 500 }] })).status).toBe(403);
    expect((await put(admin.c, "/admin/settings/commission", { tiers: [{ minRate: 100, percentBps: 500 }] })).status).toBe(422);
    expect((await put(admin.c, "/admin/settings/commission", { tiers: [{ minRate: 0, percentBps: 6000 }] })).status).toBe(422);
    const ok = await put(admin.c, "/admin/settings/commission", { tiers: [{ minRate: 500_000, percentBps: 500 }, { minRate: 0, percentBps: 1200 }] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.tiers).toEqual([{ minRate: 0, percentBps: 1200 }, { minRate: 500_000, percentBps: 500 }]);
    expect(await prisma.auditEvent.count({ where: { action: "settings.commission_tiers" } })).toBeGreaterThan(0);
  });
});

describe("charging owners", () => {
  it("charges a higher rate on cheap items, at handover, and the owner pays it off", async () => {
    const admin = await adminClient();
    await put(admin.c, "/admin/settings/commission", { tiers: [{ minRate: 0, percentBps: 1000 }, { minRate: 500_000, percentBps: 500 }] });
    const owner = await approvedOwner();
    const renter = await register("renter");
    const cheap = await publishedListing(owner, admin, { hourlyRate: 50_000, dailyRate: 300_000 }); // Rs 3,000/day → 10%
    const dear = await publishedListing(owner, admin, { hourlyRate: 200_000, dailyRate: 800_000 }); // Rs 8,000/day → 5%
    const a = await book(renter, cheap.id);
    const b = await book(renter, dear.id);

    // Locked in at booking: changing the tiers later doesn't touch these bookings.
    await put(admin.c, "/admin/settings/commission", { tiers: [{ minRate: 0, percentBps: 2500 }] });
    const lineA = await prisma.bookingLine.findFirstOrThrow({ where: { bookingId: a.id } });
    const lineB = await prisma.bookingLine.findFirstOrThrow({ where: { bookingId: b.id } });
    expect(lineA).toMatchObject({ commissionBps: 1000, commission: Math.round(a.rent * 0.1) });
    expect(lineB).toMatchObject({ commissionBps: 500, commission: Math.round(b.rent * 0.05) });

    // Nothing is owed until the cash changes hands.
    const due = ACCOUNTS.commissionDue(owner.org.id);
    expect(await bal(due)).toBe(0);
    await handOver(owner, renter, a.id);
    await handOver(owner, renter, b.id);
    const total = lineA.commission + lineB.commission;
    expect(await bal(due)).toBe(total);
    expect(await bal(ACCOUNTS.commissionRevenue)).toBeLessThanOrEqual(-total);

    // The owner sees it as a cost on their statement and as what they owe.
    const s = await statement(owner.org.id, null, new Date(Date.now() - HOUR), new Date(Date.now() + HOUR));
    expect(s.lines.filter((l) => l.type === "COMMISSION").map((l) => l.amount).sort()).toEqual([-lineA.commission, -lineB.commission].sort());
    expect(s.totals.commission).toBe(-total);
    expect(s.totals.earnings).toBe(s.totals.rental + s.totals.fees + s.totals.extensions - total);
    const mine = await owner.c.get(`/owner/organizations/${owner.org.id}/commission`);
    expect(mine.body).toMatchObject({ owed: total, tiers: [{ minRate: 0, percentBps: 2500 }] });

    // The admin sees what each owner owes and records what they paid in.
    const list = await admin.c.get("/admin/commission");
    expect(list.body.owners.find((o: { organizationId: string }) => o.organizationId === owner.org.id)).toMatchObject({ charged: total, paid: 0, owed: total, bookings: 2 });
    const pay = (amount: number, paymentId = randomUUID()) => admin.c.post(`/admin/commission/${owner.org.id}/payments`, { amount, paymentId });
    expect((await pay(total + 1)).status).toBe(409);
    const paymentId = randomUUID();
    expect((await pay(lineA.commission, paymentId)).body).toMatchObject({ owed: lineB.commission });
    expect((await pay(lineA.commission, paymentId)).body).toMatchObject({ owed: lineB.commission }); // a retried click counts once
    expect((await pay(lineB.commission)).body).toMatchObject({ owed: 0 });
    expect(await bal(due)).toBe(0);
    expect((await owner.c.get(`/owner/organizations/${owner.org.id}/commission`)).body.owed).toBe(0);
    expect((await owner.c.post(`/admin/commission/${owner.org.id}/payments`, { amount: 1, paymentId: randomUUID() })).status).toBe(403);
  });

  it("charges nothing on a booking cancelled before handover", async () => {
    const admin = await adminClient();
    await put(admin.c, "/admin/settings/commission", { tiers: [{ minRate: 0, percentBps: 1000 }] });
    const owner = await approvedOwner();
    const renter = await register("renter");
    const l = await publishedListing(owner, admin);
    const b = await book(renter, l.id);
    expect((await idem(renter.c, `/bookings/${b.id}/cancel`)).status).toBe(200);
    expect(await bal(ACCOUNTS.commissionDue(owner.org.id))).toBe(0);
  });
});

describe("unpaid dues", () => {
  it("suspends an owner over the limit until they pay it down, without stopping bookings already made", async () => {
    const admin = await adminClient();
    await put(admin.c, "/admin/settings/commission", { tiers: [{ minRate: 0, percentBps: 1000 }] });
    const owner = await approvedOwner();
    const renter = await register("renter");
    const l = await publishedListing(owner, admin);
    const l2 = await publishedListing(owner, admin);
    const a = await book(renter, l.id);
    const b = await book(renter, l2.id);
    const fee = (await prisma.bookingLine.findFirstOrThrow({ where: { bookingId: a.id } })).commission;
    expect(fee).toBeGreaterThan(0);
    // The limit sits between one and two bookings' commission.
    expect((await admin.c.patch("/admin/settings/commission-limit", { dueLimit: fee + Math.floor(fee / 2) })).status).toBe(200);
    expect((await renter.c.patch("/admin/settings/commission-limit", { dueLimit: 0 })).status).toBe(403);

    const org = () => prisma.organization.findUniqueOrThrow({ where: { id: owner.org.id } });
    await handOver(owner, renter, a.id);
    expect((await org()).suspendedAt).toBeNull(); // within the limit

    await handOver(owner, renter, b.id); // bookings already made carry on while over
    expect(await org()).toMatchObject({ suspendedForDues: true });
    expect((await org()).suspendedAt).not.toBeNull();
    expect(await prisma.outbox.count({ where: { dedupeKey: { startsWith: `dues-suspended:${owner.org.id}` } } })).toBe(1);
    expect((await client().get(`/listings/${l.slug}`)).status).toBe(404);
    const q = await renter.c.post("/quotes", { items: [{ listingId: l.id, quantity: 1 }], ...soon(30) });
    expect(q.status).toBe(409);
    expect((await owner.c.get(`/owner/organizations/${owner.org.id}/commission`)).body).toMatchObject({ owed: 2 * fee, suspendedForDues: true });
    expect((await admin.c.get("/admin/commission")).body.owners.find((o: { organizationId: string }) => o.organizationId === owner.org.id)).toMatchObject({ suspendedForDues: true });

    // Paying only part of it while still over the limit keeps the suspension.
    const pay = (amount: number) => admin.c.post(`/admin/commission/${owner.org.id}/payments`, { amount, paymentId: randomUUID() });
    expect((await pay(1)).body).toMatchObject({ reactivated: false });
    expect((await org()).suspendedForDues).toBe(true);
    // Back within the limit: live again.
    expect((await pay(fee)).body).toMatchObject({ owed: fee - 1, reactivated: true });
    expect(await org()).toMatchObject({ suspendedAt: null, suspendedForDues: false });
    expect((await client().get(`/listings/${l.slug}`)).status).toBe(200);
    expect(await prisma.outbox.count({ where: { dedupeKey: { startsWith: `dues-cleared:${owner.org.id}` } } })).toBe(1);
  });

  it("applies a new limit at once, and never lifts an admin's own suspension", async () => {
    const admin = await adminClient();
    await put(admin.c, "/admin/settings/commission", { tiers: [{ minRate: 0, percentBps: 1000 }] });
    await admin.c.patch("/admin/settings/commission-limit", { dueLimit: 0 }); // off
    const owner = await approvedOwner();
    const renter = await register("renter");
    const l = await publishedListing(owner, admin);
    const a = await book(renter, l.id);
    await handOver(owner, renter, a.id);
    const org = () => prisma.organization.findUniqueOrThrow({ where: { id: owner.org.id } });
    expect((await org()).suspendedAt).toBeNull(); // limit 0 never suspends

    const tighten = await admin.c.patch("/admin/settings/commission-limit", { dueLimit: 1 });
    expect(tighten.body).toMatchObject({ dueLimit: 1 });
    expect(tighten.body.suspended).toBeGreaterThanOrEqual(1);
    expect((await org()).suspendedForDues).toBe(true);
    const relax = await admin.c.patch("/admin/settings/commission-limit", { dueLimit: 1_000_000_000 });
    expect(relax.body.reactivated).toBeGreaterThanOrEqual(1);
    expect(await org()).toMatchObject({ suspendedAt: null, suspendedForDues: false });

    // A manual suspension stays when the owner is within the limit.
    expect((await admin.c.post(`/admin/suppliers/${owner.org.id}/suspend`, { reason: "Repeated complaints from renters" })).status).toBe(200);
    await admin.c.patch("/admin/settings/commission-limit", { dueLimit: 2_000_000 });
    expect((await org()).suspendedAt).not.toBeNull();
  });
});
