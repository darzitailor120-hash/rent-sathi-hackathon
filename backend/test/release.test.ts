// Release checks (phase 5): tenant isolation across every org-scoped route, races on the new money and
// scheduling paths, and recovery after failures and restarts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { ACCOUNTS, balance } from "../src/lib/ledger";
import { MERCHANT_ID, sign, simulatorControls } from "../src/lib/payments";
import { createPayout, reconcile, sendPayout } from "../src/lib/operations";
import { tick } from "../src/jobs";
import { app, client, ORIGIN, PASSWORD, register, resetRateLimits } from "./helpers";
import { adminClient, approvedOwner, jpeg, PREP, publishedListing, uid, upload } from "./fixtures";

beforeEach(() => resetRateLimits());
afterEach(() => simulatorControls.reset());

type C = ReturnType<typeof client>;
type Owner = Awaited<ReturnType<typeof approvedOwner>>;
const HOUR = 3_600_000;
const idem = (c: C, path: string, body: object = {}, key = randomUUID()) =>
  c.agent.post(`/api/v1${path}`).set("Origin", ORIGIN).set("Idempotency-Key", key).send(body);
const send = (c: C, method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object) =>
  c.agent[method](`/api/v1${path}`).set("Origin", ORIGIN).set("Idempotency-Key", randomUUID()).send(body ?? {});

function soon(hoursFromNow = 2, length = 4) {
  const start = new Date(Math.ceil((Date.now() + hoursFromNow * HOUR) / 1_800_000) * 1_800_000);
  return { start, end: new Date(start.getTime() + length * HOUR) };
}
let dayOffset = 0;
const day = () => {
  const d = new Date(Date.UTC(2033, 0, 3) + dayOffset++ * 86_400_000).toISOString().slice(0, 10);
  return { start: `${d}T05:00:00.000Z`, end: `${d}T13:00:00.000Z`, date: d };
};

async function deliver(sessionId: string) {
  const payments = await prisma.payment.findMany({ where: { sessionId }, include: { booking: true } });
  const raw = JSON.stringify({
    id: `evt_${uid()}${uid()}`, type: "checkout.succeeded",
    data: { sessionId, reference: payments[0]!.booking.reference, amount: payments.reduce((s, p) => s + p.amount, 0), currency: "PKR", merchant: MERCHANT_ID },
  });
  return request(app).post("/api/v1/webhooks/payments").set("content-type", "application/json").set("x-sim-signature", sign(raw)).send(raw);
}

async function paid(renter: C, body: Record<string, unknown>) {
  const q = await renter.post("/quotes", body);
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  const b = await idem(renter, "/bookings", { quoteId: q.body.id, policyVersion: q.body.policy.version, acceptPolicy: true });
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  const pay = await idem(renter, `/bookings/${b.body.bookingId}/payment`);
  expect((await deliver(pay.body.sessionId)).body.result).toBe("applied: confirmed");
  return b.body.bookingId as string;
}

const photo = async (owner: Owner, bookingId: string) => (await upload(owner.c, `/owner/orders/${bookingId}/evidence`, await jpeg(), "image/jpeg")).body.id as string;
const checklist = (owner: Owner, bookingId: string, unitIds: string[]) =>
  Promise.all(unitIds.map(async (unitId) => ({ unitId, condition: "OK", accessoriesCounted: 1, evidenceIds: [await photo(owner, bookingId)] })));

/** A booking that is out with the renter: ready, handed over. */
async function active(owner: Owner, renter: C, listingId: string) {
  const w = soon();
  const id = await paid(renter, { items: [{ listingId, quantity: 1 }], start: w.start.toISOString(), end: w.end.toISOString() });
  await owner.c.post(`/owner/orders/${id}/ready`).send(PREP);
  const v = await renter.get(`/bookings/${id}`);
  const units = (v.body.custody.units as { unitId: string }[]).map((u) => u.unitId);
  expect((await idem(owner.c, `/owner/orders/${id}/handover`, { code: v.body.custody.handoverCode, units: await checklist(owner, id, units) })).status).toBe(200);
  return { id, units };
}

async function financeClient() {
  const f = await register("finance");
  await prisma.user.update({ where: { id: f.id }, data: { platformRoles: ["FINANCE"] } });
  await f.c.post("/auth/login", { email: f.email, password: PASSWORD });
  return f;
}

describe("tenant isolation", () => {
  it("another supplier gets 404 on every route that takes this supplier's ids, and each denial is recorded", async () => {
    const admin = await adminClient();
    const a = await approvedOwner();
    const l = await publishedListing(a, admin, { accessories: ["Remote"] });
    const renter = await register("renter");
    const { id: orderId } = await active(a, renter.c, l.id);
    const evidenceId = (await prisma.evidence.findFirstOrThrow({ where: { bookingId: orderId } })).id;
    const unitId = (await prisma.unit.findFirstOrThrow({ where: { listingId: l.id } })).id;
    const blockRes = await a.c.post("/owner/blocks", { unitIds: [unitId], from: "2034-01-01T00:00:00.000Z", until: "2034-01-02T00:00:00.000Z", kind: "MAINTENANCE", reason: "Repair" });
    expect(blockRes.status, JSON.stringify(blockRes.body)).toBe(201);
    const block = await prisma.allocation.findFirstOrThrow({ where: { unitId, state: "MAINTENANCE" } });
    const task = await prisma.fulfillmentTask.create({ data: { bookingId: orderId, organizationId: a.org.id, direction: "RETURN" } });
    const intruder = await approvedOwner();
    const org = a.org.id;
    const range = `from=${encodeURIComponent(new Date(Date.now() - HOUR).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + HOUR).toISOString())}`;

    const routes: [Parameters<typeof send>[1], string, object?][] = [
      ["patch", `/owner/organizations/${org}`, { name: "Taken over", version: 1 }],
      ["post", `/owner/organizations/${org}/submit`],
      ["get", `/owner/listings/${l.id}`],
      ["patch", `/owner/listings/${l.id}`, { titleEn: "Hijacked listing", version: 1 }],
      ["post", `/owner/listings/${l.id}/duplicate`],
      ["post", `/owner/listings/${l.id}/units`, { assetTag: `X-${uid()}` }],
      ["patch", `/owner/units/${unitId}`, { status: "RETIRED" }],
      ["get", `/owner/calendar?organizationId=${org}&${range}`],
      ["delete", `/owner/blocks/${block.id}`],
      ["get", `/owner/packages?organizationId=${org}`],
      ["get", `/owner/orders?organizationId=${org}`],
      ["get", `/owner/orders/${orderId}`],
      ["get", `/owner/orders/${orderId}/cancel-preview`],
      ["post", `/owner/orders/${orderId}/cancel`, { reason: "Not mine to cancel" }],
      ["post", `/owner/orders/${orderId}/return`, { units: [] }],
      ["post", `/owner/orders/${orderId}/inspection/clear`],
      ["get", `/owner/orders/${orderId}/tasks`],
      ["post", `/owner/orders/${orderId}/no-show`, { party: "RENTER", note: "Trying to meddle" }],
      ["post", `/owner/orders/${orderId}/reschedule`, { direction: "RETURN", slotId: randomUUID() }],
      ["get", `/owner/orders/${orderId}/reschedule-options?direction=RETURN&date=2033-01-01`],
      ["post", `/owner/tasks/${task.id}`, { action: "dispatch" }],
      ["get", `/evidence/${evidenceId}`],
      ["get", `/owner/branches/${a.branch.id}/settings`],
      ["put", `/owner/branches/${a.branch.id}/settings`, { openingHours: {}, serviceRadiusKm: 5, version: 1 }],
      ["post", `/owner/branches/${a.branch.id}/closures`, { date: "2033-05-05" }],
      ["get", `/owner/organizations/${org}/staff`],
      ["post", `/owner/organizations/${org}/staff`, { email: intruder.email, branchIds: [a.branch.id] }],
      ["get", `/owner/organizations/${org}/payout-account`],
      ["put", `/owner/organizations/${org}/payout-account`, { accountTitle: "Thief", bankName: "Bank", iban: "PK36SCBL0000001123456702", password: PASSWORD }],
      ["get", `/owner/organizations/${org}/payouts`],
      ["get", `/owner/metrics?organizationId=${org}&${range}`],
      ["get", `/owner/statements?organizationId=${org}&${range}`],
      ["get", `/owner/statements.csv?organizationId=${org}&${range}`],
      ["get", `/owner/tasks?organizationId=${org}&date=2033-01-01`],
    ];
    const before = await prisma.auditEvent.count({ where: { actorId: intruder.id, action: "access.denied" } });
    const leaks: string[] = [];
    for (const [method, path, body] of routes) {
      const r = await send(intruder.c, method, path, body);
      if (r.status !== 404) leaks.push(`${method.toUpperCase()} ${path} → ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
      else expect(JSON.stringify(r.body)).not.toContain(a.org.name);
    }
    expect(leaks).toEqual([]);
    // Every check that reached an org or branch was recorded.
    expect(await prisma.auditEvent.count({ where: { actorId: intruder.id, action: "access.denied" } }) - before).toBeGreaterThanOrEqual(routes.length - 3);

    // Nothing changed.
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: orderId } });
    expect(b.status).toBe("ACTIVE");
    expect(await prisma.membership.count({ where: { organizationId: org } })).toBe(1);
    expect(await prisma.payoutAccount.count({ where: { organizationId: org } })).toBe(0);
    expect(await prisma.branchClosure.count({ where: { branchId: a.branch.id } })).toBe(0);
    expect((await prisma.listing.findUniqueOrThrow({ where: { id: l.id } })).titleEn).not.toBe("Hijacked listing");
  });

  it("another renter gets 404 on every booking route; owners can't act as the renter", async () => {
    const admin = await adminClient();
    const a = await approvedOwner();
    const l = await publishedListing(a, admin, { accessories: ["Remote"] });
    const renter = await register("renter");
    const other = await register("renter");
    const { id, units } = await active(a, renter.c, l.id);
    const paths: [Parameters<typeof send>[1], string, object?][] = [
      ["get", `/bookings/${id}`],
      ["get", `/bookings/${id}/receipt`],
      ["get", `/bookings/${id}/cancel-preview`],
      ["post", `/bookings/${id}/cancel`, {}],
      ["post", `/bookings/${id}/payment`],
      ["get", `/bookings/${id}/van`],
      ["get", `/bookings/${id}/reschedule-options?direction=RETURN&date=2033-01-01`],
      ["post", `/bookings/${id}/reschedule`, { direction: "RETURN", slotId: randomUUID() }],
      ["get", `/bookings/${id}/extend-preview?newEnd=${encodeURIComponent(new Date(Date.now() + 30 * HOUR).toISOString())}`],
      ["post", `/bookings/${id}/extend`, { newEnd: new Date(Date.now() + 30 * HOUR).toISOString() }],
      ["post", `/bookings/${id}/inspections/${units[0]}/pickup/note`, { note: "Not my booking at all" }],
    ];
    for (const who of [other.c, a.c]) {
      for (const [method, path, body] of paths) {
        const r = await send(who, method, path, body);
        expect(r.status, `${method} ${path}`).toBe(404);
      }
    }
    const list = await other.c.get("/bookings");
    expect(JSON.stringify(list.body)).not.toContain(id);
  });

  it("platform roles stay in their lane", async () => {
    const renter = await register("renter");
    const fin = await financeClient();
    const support = await register("support");
    await prisma.user.update({ where: { id: support.id }, data: { platformRoles: ["SUPPORT"] } });
    await support.c.post("/auth/login", { email: support.email, password: PASSWORD });
    for (const c of [renter.c, support.c]) {
      expect((await c.get("/finance/payouts/eligible")).status).toBe(403);
      expect((await c.get("/finance/refunds")).status).toBe(403);
      expect((await send(c, "post", "/finance/reconciliation/run")).status).toBe(403);
    }
    for (const c of [renter.c, support.c, fin.c]) {
      expect((await c.get("/admin/jobs")).status).toBe(403);
      expect((await c.get("/admin/verifications")).status).toBe(403);
    }
    expect((await renter.c.get("/admin/disputes")).status).toBe(403);
    expect((await request(app).get("/api/v1/owner/metrics")).status).toBe(401);
  });
});

describe("concurrency", () => {
  it("parallel payout requests pay a supplier once", async () => {
    const admin = await adminClient();
    const a = await approvedOwner();
    const l = await publishedListing(a, admin, { accessories: ["Remote"] });
    const renter = await register("renter");
    const { id, units } = await active(a, renter.c, l.id);
    await idem(a.c, `/owner/orders/${id}/return`, { units: await checklist(a, id, units) });
    await idem(a.c, `/owner/orders/${id}/inspection/clear`);
    await prisma.payoutAccount.create({ data: { organizationId: a.org.id, accountTitle: "T", bankName: "B", ibanEnc: "x", last4: "6702", updatedById: a.id } });
    const fin = await financeClient();
    const res = await Promise.all(Array.from({ length: 5 }, () => idem(fin.c, "/finance/payouts", { organizationId: a.org.id })));
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(res.filter((r) => r.status !== 201).every((r) => r.status === 409)).toBe(true);
    expect(await prisma.payout.count({ where: { organizationId: a.org.id } })).toBe(1);
    await prisma.$transaction(async (tx) => expect(await balance(tx, ACCOUNTS.ownerPayable(a.org.id))).toBe(0));
  });

  it("two bookings racing for the last van place: one moves, the other keeps its time", async () => {
    const admin = await adminClient();
    const a = await approvedOwner();
    const l = await publishedListing(a, admin, { accessories: ["Remote"], delivery: true, deliveryFee: 50000 });
    await a.c.post(`/owner/listings/${l.id}/units`, { assetTag: `T-${uid()}` });
    const r1 = await register("renter");
    const r2 = await register("renter");
    const w = day();
    const f = await r1.c.get(`/fulfillment?listingId=${l.id}&date=${w.date}`);
    const [first, second] = f.body.outboundSlots as { id: string }[];
    const addr = { line: "House 4, Street 9", area: "Model Town", city: "Bahawalpur", latitude: 29.40, longitude: 71.69, contactName: "Ali", contactPhone: "03001234567" };
    const body = { items: [{ listingId: l.id, quantity: 1 }], start: w.start, end: w.end, outbound: "DELIVERY", address: addr, outboundSlotId: first!.id };
    const b1 = await paid(r1.c, body);
    const b2 = await paid(r2.c, body);
    // Leave exactly one place in the second slot.
    await prisma.deliverySlot.update({ where: { id: second!.id }, data: { reserved: 2, capacity: 3 } });
    const res = await Promise.all([
      idem(r1.c, `/bookings/${b1}/reschedule`, { direction: "OUTBOUND", slotId: second!.id }),
      idem(r2.c, `/bookings/${b2}/reschedule`, { direction: "OUTBOUND", slotId: second!.id }),
    ]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await prisma.deliverySlot.findUniqueOrThrow({ where: { id: second!.id } })).reserved).toBe(3);
    const bookings = await prisma.booking.findMany({ where: { id: { in: [b1, b2] } } });
    expect(bookings.filter((b) => b.outboundSlotId === second!.id)).toHaveLength(1);
    expect(bookings.filter((b) => b.outboundSlotId === first!.id)).toHaveLength(1);
    expect((await prisma.deliverySlot.findUniqueOrThrow({ where: { id: first!.id } })).reserved).toBe(1);
  });

  it("the same pickup code sent twice at once hands over once", async () => {
    const admin = await adminClient();
    const a = await approvedOwner();
    const l = await publishedListing(a, admin, { accessories: ["Remote"] });
    const renter = await register("renter");
    const w = soon();
    const id = await paid(renter.c, { items: [{ listingId: l.id, quantity: 1 }], start: w.start.toISOString(), end: w.end.toISOString() });
    await a.c.post(`/owner/orders/${id}/ready`).send(PREP);
    const v = await renter.c.get(`/bookings/${id}`);
    const units = (v.body.custody.units as { unitId: string }[]).map((u) => u.unitId);
    const res = await Promise.all([0, 1].map(async () => idem(a.c, `/owner/orders/${id}/handover`, { code: v.body.custody.handoverCode, units: await checklist(a, id, units) })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.inspection.count({ where: { bookingId: id, stage: "PICKUP" } })).toBe(1);
  });

  it("adding the same staff member twice at once adds them once", async () => {
    const a = await approvedOwner();
    const staff = await register("staff");
    const res = await Promise.all([0, 1, 2].map(() => a.c.post(`/owner/organizations/${a.org.id}/staff`, { email: staff.email, branchIds: [a.branch.id] })));
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(res.every((r) => [201, 409].includes(r.status))).toBe(true);
    expect(await prisma.membership.count({ where: { userId: staff.id } })).toBe(1);
  });
});

describe("recovery", () => {
  it("a payout whose provider call failed stays pending and is sent once on retry", async () => {
    const admin = await adminClient();
    const a = await approvedOwner();
    const l = await publishedListing(a, admin, { accessories: ["Remote"] });
    const renter = await register("renter");
    const { id, units } = await active(a, renter.c, l.id);
    await idem(a.c, `/owner/orders/${id}/return`, { units: await checklist(a, id, units) });
    await idem(a.c, `/owner/orders/${id}/inspection/clear`);
    await prisma.payoutAccount.create({ data: { organizationId: a.org.id, accountTitle: "T", bankName: "B", ibanEnc: "x", last4: "6702", updatedById: a.id } });
    const fin = await financeClient();
    simulatorControls.failPayouts(1);
    await expect(createPayout(a.org.id, fin.id)).rejects.toThrow(/could not be sent/);
    const pending = await prisma.payout.findFirstOrThrow({ where: { organizationId: a.org.id } });
    expect(pending.status).toBe("PENDING");
    expect(await prisma.ledgerTransaction.count({ where: { eventKey: `payout:${pending.id}` } })).toBe(0);
    expect(await prisma.outbox.count({ where: { dedupeKey: `finance-alert:payout:${pending.id}` } })).toBe(1);
    // The booking is already claimed by the pending payout: no second payout can include it.
    await expect(createPayout(a.org.id, fin.id)).rejects.toThrow(/Nothing is eligible/);

    const [x, y] = await Promise.all([sendPayout(pending.id), sendPayout(pending.id)]);
    expect([x.status, y.status]).toEqual(["PAID", "PAID"]);
    expect(await prisma.ledgerTransaction.count({ where: { eventKey: `payout:${pending.id}` } })).toBe(1);
    await prisma.$transaction(async (tx) => expect(await balance(tx, ACCOUNTS.ownerPayable(a.org.id))).toBe(0));
  });

  it("a worker restarted mid-day repeats nothing: ticks are idempotent", async () => {
    const admin = await adminClient();
    const a = await approvedOwner();
    const l = await publishedListing(a, admin, { accessories: ["Remote"] });
    const renter = await register("renter");
    const { id } = await active(a, renter.c, l.id);
    const overdueAt = new Date(Date.now() + 10 * HOUR);
    const counts = async () => ({
      outbox: await prisma.outbox.count({ where: { OR: [{ dedupeKey: { contains: id } }, { payload: { path: ["bookingId"], equals: id } }] } }),
      ledger: await prisma.ledgerTransaction.count({ where: { bookingId: id } }),
      events: await prisma.bookingEvent.count({ where: { bookingId: id } }),
      recon: await prisma.reconciliationRun.count(),
    });
    await tick(overdueAt);
    const once = await counts();
    // "Restart": run the same tick again, twice, as a fresh worker would.
    await tick(overdueAt);
    await tick(overdueAt);
    expect(await counts()).toEqual(once);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id } })).status).toBe("ACTIVE");
  });

  it("reconciliation is clean after a full rental and repeatable", async () => {
    const run1 = await reconcile();
    const run2 = await reconcile();
    expect(run2.id).toBe(run1.id);
    const kinds = (run2.issues as { kind: string }[]).map((i) => i.kind);
    // Other tests leave deliberate failures (failed refunds, failed jobs); payments, refunds, payouts and the ledger must always match.
    expect(kinds).not.toContain("ledger_unbalanced");
    expect(kinds).not.toContain("payment_not_posted");
    expect(kinds).not.toContain("refund_not_posted");
    expect(kinds).not.toContain("payout_not_posted");
  });
});
