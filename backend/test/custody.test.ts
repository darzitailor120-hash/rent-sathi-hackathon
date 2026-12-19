import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { ACCOUNTS, balance } from "../src/lib/ledger";
import { MERCHANT_ID, sign, simulatorControls } from "../src/lib/payments";
import { custodyTick } from "../src/lib/custody";
import { app, client, ORIGIN, register, resetRateLimits } from "./helpers";
import { adminClient, approvedOwner, jpeg, PREP, publishedListing, uid, upload } from "./fixtures";

beforeEach(() => resetRateLimits());
afterEach(() => simulatorControls.reset());

type C = ReturnType<typeof client>;
type Owner = Awaited<ReturnType<typeof approvedOwner>>;
const HOUR = 3_600_000;
const idem = (c: C, path: string, body: object = {}, key = randomUUID()) =>
  c.agent.post(`/api/v1${path}`).set("Origin", ORIGIN).set("Idempotency-Key", key).send(body);

/** A window starting soon enough to hand over now (rounded to 30 minutes). */
function soon(hoursFromNow = 2, length = 4) {
  const start = new Date(Math.ceil((Date.now() + hoursFromNow * HOUR) / 1_800_000) * 1_800_000);
  return { start, end: new Date(start.getTime() + length * HOUR) };
}

async function deliver(sessionId: string) {
  const payments = await prisma.payment.findMany({ where: { sessionId }, include: { booking: true } });
  const raw = JSON.stringify({
    id: `evt_${uid()}${uid()}`, type: "checkout.succeeded",
    data: { sessionId, reference: payments[0]!.booking.reference, amount: payments.reduce((s, p) => s + p.amount, 0), currency: "PKR", merchant: MERCHANT_ID },
  });
  return request(app).post("/api/v1/webhooks/payments").set("content-type", "application/json").set("x-sim-signature", sign(raw)).send(raw);
}

async function setup(units = 1, over: Record<string, unknown> = {}) {
  const owner = await approvedOwner();
  const admin = await adminClient();
  const l = await publishedListing(owner, admin, { accessories: ["Remote", "HDMI cable"], ...over });
  for (let i = 1; i < units; i++) await owner.c.post(`/owner/listings/${l.id}/units`, { assetTag: `T-${uid()}` });
  return { owner, admin, l };
}

/** Quote → hold → pay → (ready). Returns the booking id. */
async function paid(renter: C, listingId: string, w = soon(), quantity = 1) {
  const q = await renter.post("/quotes", { items: [{ listingId, quantity }], start: w.start.toISOString(), end: w.end.toISOString() });
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  const b = await idem(renter, "/bookings", { quoteId: q.body.id, policyVersion: q.body.policy.version, acceptPolicy: true });
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  const pay = await idem(renter, `/bookings/${b.body.bookingId}/payment`);
  expect((await deliver(pay.body.sessionId)).body.result).toBe("applied: confirmed");
  return b.body.bookingId as string;
}

async function ready(owner: Owner, renter: C, listingId: string, w = soon(), quantity = 1) {
  const id = await paid(renter, listingId, w, quantity);
  expect((await owner.c.post(`/owner/orders/${id}/ready`).send(PREP)).status).toBe(200);
  const view = await renter.get(`/bookings/${id}`);
  expect(view.body.custody.handoverCode).toMatch(/^\d{6}$/);
  return { id, code: view.body.custody.handoverCode as string, units: view.body.custody.units as { unitId: string }[] };
}

const photo = async (owner: Owner, bookingId: string) => {
  const r = await upload(owner.c, `/owner/orders/${bookingId}/evidence`, await jpeg(), "image/jpeg");
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
};

async function checklist(owner: Owner, bookingId: string, unitIds: string[], condition = "OK") {
  return Promise.all(unitIds.map(async (unitId) => ({ unitId, condition, accessoriesCounted: 2, evidenceIds: [await photo(owner, bookingId)] })));
}

async function handedOver(owner: Owner, renter: C, listingId: string, w = soon(), quantity = 1) {
  const r = await ready(owner, renter, listingId, w, quantity);
  const res = await idem(owner.c, `/owner/orders/${r.id}/handover`, { code: r.code, units: await checklist(owner, r.id, r.units.map((u) => u.unitId)) });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.status).toBe("ACTIVE");
  return r;
}

async function ledgerBalanced() {
  const rows = await prisma.ledgerEntry.groupBy({ by: ["direction"], _sum: { amount: true } });
  const s = (d: string) => rows.find((r) => r.direction === d)?._sum.amount ?? 0;
  expect(s("DEBIT")).toBe(s("CREDIT"));
}

describe("owner pickup changes", () => {
  it("allows pickup in exactly five minutes and rejects shorter notice", async () => {
    const { owner, l } = await setup();
    const renter = await register("renter");
    const id = await paid(renter.c, l.id, soon(24));
    const url = `/owner/orders/${id}/change-pickup`;
    const { version } = await prisma.booking.findUniqueOrThrow({ where: { id } });
    expect((await idem(owner.c, url, { version, startAt: new Date(Date.now() + 240000).toISOString() })).status).toBe(422);
    const before = Date.now();
    const result = await idem(owner.c, url, { version, startAt: "earliest" });
    expect(result.status).toBe(200);
    expect(Date.parse(result.body.startAt)).toBeGreaterThanOrEqual(before + 300000);
    expect(Date.parse(result.body.startAt)).toBeLessThanOrEqual(Date.now() + 300000);
  });

  it("moves ready reservations together, rejecting past, unauthorized, overlapping and stale changes", async () => {
    const { owner, l } = await setup();
    const renter = await register("renter");
    const old = soon(48);
    const { id } = await ready(owner, renter.c, l.id, old);
    const url = `/owner/orders/${id}/change-pickup`;
    const before = (await owner.c.get(`/owner/orders/${id}`)).body;
    const next = soon(1.2);
    const input = { version: before.version, startAt: next.start.toISOString() };
    expect((await idem(renter.c, url, input)).status).toBe(404);
    expect((await idem(owner.c, url, { ...input, startAt: soon(-24).start.toISOString() })).status).toBe(422);
    const busy = soon(24);
    await paid(renter.c, l.id, busy);
    expect((await idem(owner.c, url, { ...input, startAt: busy.start.toISOString() })).status).toBe(409);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id } })).startAt).toEqual(old.start);
    const key = randomUUID();
    const result = await idem(owner.c, url, input, key);
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect((await idem(owner.c, url, input, key)).status).toBe(200);
    expect((await idem(owner.c, url, input)).status).toBe(409);
    expect(result.body).toMatchObject({ status: "READY", startAt: input.startAt, endAt: next.end.toISOString(), money: before.money });
    expect((await renter.c.get(`/bookings/${id}`)).body.startAt).toBe(input.startAt);
    const reserved = await prisma.allocation.findFirstOrThrow({ where: { bookingId: id, state: "RESERVED" } });
    expect(+reserved.occupiedFrom).toBeLessThanOrEqual(+next.start);
    expect(+reserved.occupiedUntil).toBeGreaterThanOrEqual(+next.end);
  });
});

describe("handover (U10)", () => {
  it("needs the right one-time code; wrong, other-booking and reused codes change nothing", async () => {
    const { owner, l } = await setup(2);
    const r1 = await register("renter");
    const r2 = await register("renter");
    const a = await ready(owner, r1.c, l.id);
    const b = await ready(owner, r2.c, l.id);
    const units = await checklist(owner, a.id, a.units.map((u) => u.unitId));

    const wrong = await idem(owner.c, `/owner/orders/${a.id}/handover`, { code: b.code === "000000" ? "111111" : "000000", units });
    expect(wrong.status).toBe(422);
    const other = await idem(owner.c, `/owner/orders/${a.id}/handover`, { code: b.code, units });
    expect([422, 409]).toContain(other.status);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("READY");
    expect(await prisma.inspection.count({ where: { bookingId: a.id } })).toBe(0);
    expect(await prisma.auditEvent.count({ where: { action: "handover.code_rejected", targetId: a.id } })).toBeGreaterThanOrEqual(1);

    const ok = await idem(owner.c, `/owner/orders/${a.id}/handover`, { code: a.code, units });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("ACTIVE");
    expect(await prisma.allocation.count({ where: { bookingId: a.id, state: "OUT" } })).toBe(1);
    // The renter no longer sees a code, and reusing it fails.
    expect((await r1.c.get(`/bookings/${a.id}`)).body.custody.handoverCode).toBeNull();
    const reuse = await idem(owner.c, `/owner/orders/${a.id}/handover`, { code: a.code, units: await checklist(owner, a.id, a.units.map((u) => u.unitId)) });
    expect(reuse.status).toBe(409);
    expect(await prisma.inspection.count({ where: { bookingId: a.id } })).toBe(1);
  });

  it("requires a photo for every unit and the renter can note disagreement", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const a = await ready(owner, r.c, l.id);
    const noPhoto = await idem(owner.c, `/owner/orders/${a.id}/handover`, { code: a.code, units: [{ unitId: a.units[0]!.unitId, condition: "OK", accessoriesCounted: 2, evidenceIds: [] }] });
    expect(noPhoto.status).toBe(422);
    await idem(owner.c, `/owner/orders/${a.id}/handover`, { code: a.code, units: await checklist(owner, a.id, [a.units[0]!.unitId]) });
    const note = await r.c.post(`/bookings/${a.id}/inspections/${a.units[0]!.unitId}/pickup/note`, { note: "Scratch on the lens was already there" });
    expect(note.status).toBe(201);
    expect(note.body.custody.inspections[0].renterNote).toContain("Scratch");
  });
});

describe("returns and settlement", () => {
  it("U12: two of three units return; the third stays outstanding, then a clean inspection releases the deposit", async () => {
    const { owner, l } = await setup(3);
    const r = await register("renter");
    const a = await handedOver(owner, r.c, l.id, soon(), 3);
    const ids = a.units.map((u) => u.unitId);
    expect(ids).toHaveLength(3);

    const part = await idem(owner.c, `/owner/orders/${a.id}/return`, { units: await checklist(owner, a.id, ids.slice(0, 2)) });
    expect(part.status, JSON.stringify(part.body)).toBe(200);
    expect(part.body.status).toBe("ACTIVE");
    expect(part.body.custody.outstanding).toBe(1);
    const allocs = await prisma.allocation.findMany({ where: { bookingId: a.id } });
    expect(allocs.filter((x) => x.returnedAt)).toHaveLength(2);
    expect(allocs.filter((x) => x.state === "OUT")).toHaveLength(1);
    expect(part.body.custody.units.filter((u: { state: string }) => u.state === "RETURNED")).toHaveLength(2);

    // A unit can't come back twice.
    const again = await idem(owner.c, `/owner/orders/${a.id}/return`, { units: await checklist(owner, a.id, [ids[0]!]) });
    expect(again.status).toBe(422);

    const last = await idem(owner.c, `/owner/orders/${a.id}/return`, { units: await checklist(owner, a.id, [ids[2]!]) });
    expect(last.body.status).toBe("INSPECTION");
    expect(last.body.custody.claimDeadline).toBeTruthy();

    const clear = await idem(owner.c, `/owner/orders/${a.id}/inspection/clear`);
    expect(clear.status).toBe(200);
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: a.id }, include: { refunds: true } });
    expect(b.status).toBe("COMPLETED");
    expect(b.refunds.reduce((s, x) => s + x.amount, 0)).toBe(b.deposit);
    await prisma.$transaction(async (tx) => expect(await balance(tx, ACCOUNTS.depositsHeld(a.id))).toBe(0));
    await ledgerBalanced();
  });

  it("a damaged unit is quarantined, and the claim window closes on its own", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const a = await handedOver(owner, r.c, l.id);
    await idem(owner.c, `/owner/orders/${a.id}/return`, { units: await checklist(owner, a.id, [a.units[0]!.unitId], "DAMAGED") });
    expect((await prisma.unit.findUniqueOrThrow({ where: { id: a.units[0]!.unitId } })).status).toBe("MAINTENANCE");
    await custodyTick(new Date(Date.now() + 25 * HOUR));
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("COMPLETED");
  });

  it("overdue rentals alert support once", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const a = await handedOver(owner, r.c, l.id);
    const later = new Date(Date.now() + 10 * HOUR);
    await custodyTick(later);
    await custodyTick(later);
    expect(await prisma.outbox.count({ where: { topic: "support.alert", payload: { path: ["bookingId"], equals: a.id } } })).toBe(1);
  });
});

describe("claims and disputes (U13)", () => {
  it("claim 1,200 on a 5,000 deposit, award 700: renter gets 4,300 back and the ledger balances", async () => {
    const { owner, admin, l } = await setup();
    const r = await register("renter");
    const a = await handedOver(owner, r.c, l.id);
    await idem(owner.c, `/owner/orders/${a.id}/return`, { units: await checklist(owner, a.id, [a.units[0]!.unitId], "DAMAGED") });

    const claim = await idem(owner.c, `/owner/orders/${a.id}/claim`, { unitIds: [a.units[0]!.unitId], amount: 120000, reason: "Cracked lens housing on return" });
    expect(claim.status, JSON.stringify(claim.body)).toBe(201);
    expect(claim.body.status).toBe("DISPUTED");
    const d = claim.body.custody.disputes[0];
    expect(d).toMatchObject({ requestedAmount: 120000, heldAmount: 120000, excessAmount: 0 });
    let refunds = await prisma.refund.findMany({ where: { bookingId: a.id, status: "SUCCEEDED" } });
    expect(refunds.reduce((s, x) => s + x.amount, 0)).toBe(380000);

    // The owner can't decide their own claim, and the renter replies without accepting.
    expect((await idem(owner.c, `/admin/disputes/${d.id}/resolve`, { awardedAmount: 120000, reason: "I say so, it is damaged" })).status).toBe(403);
    expect((await idem(r.c, `/disputes/${d.id}/responses`, { message: "It was cracked at pickup, see my note" })).status).toBe(201);
    expect((await idem(admin.c, `/admin/disputes/${d.id}/resolve`, { awardedAmount: 130000, reason: "More than held" })).status).toBe(422);

    const list = await admin.c.get("/admin/disputes");
    expect(list.body.items.find((x: { id: string }) => x.id === d.id).inspections.length).toBe(2);
    const decide = await idem(admin.c, `/admin/disputes/${d.id}/resolve`, { awardedAmount: 70000, reason: "Partial damage shown in photos" });
    expect(decide.status).toBe(200);

    refunds = await prisma.refund.findMany({ where: { bookingId: a.id, status: "SUCCEEDED" } });
    expect(refunds.reduce((s, x) => s + x.amount, 0)).toBe(430000);
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: a.id } });
    expect(b.status).toBe("COMPLETED");
    await prisma.$transaction(async (tx) => {
      expect(await balance(tx, ACCOUNTS.depositsHeld(a.id))).toBe(0);
      expect(await balance(tx, ACCOUNTS.ownerPayable(owner.org.id))).toBe(-(b.total + 70000));
    });
    const view = await r.c.get(`/bookings/${a.id}`);
    expect(view.body.custody.disputes[0]).toMatchObject({ status: "RESOLVED", awardedAmount: 70000, resolution: "DECIDED" });
    await ledgerBalanced();
  });

  it("a claim above the deposit holds only the deposit and records the excess; the renter may accept", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const a = await handedOver(owner, r.c, l.id);
    await idem(owner.c, `/owner/orders/${a.id}/return`, { units: await checklist(owner, a.id, [a.units[0]!.unitId], "MISSING") });
    const claim = await idem(owner.c, `/owner/orders/${a.id}/claim`, { unitIds: [a.units[0]!.unitId], amount: 900000, reason: "Projector never came back" });
    expect(claim.body.custody.disputes[0]).toMatchObject({ heldAmount: 500000, excessAmount: 400000 });
    const accept = await idem(r.c, `/disputes/${claim.body.custody.disputes[0].id}/responses`, { message: "Agreed, I lost it", accept: true });
    expect(accept.body.custody.disputes[0]).toMatchObject({ status: "RESOLVED", awardedAmount: 500000, resolution: "AGREED" });
    expect(accept.body.status).toBe("COMPLETED");
    await ledgerBalanced();
  });
});

describe("extensions", () => {
  it("U11: an extension that overlaps another booking is rejected and changes nothing", async () => {
    const { owner, l } = await setup();
    const [r1, r2] = [await register("renter"), await register("renter")];
    const w = soon();
    const a = await handedOver(owner, r1.c, l.id, w);
    await paid(r2.c, l.id, { start: new Date(w.end.getTime() + HOUR), end: new Date(w.end.getTime() + 5 * HOUR) });

    const before = await prisma.booking.findUniqueOrThrow({ where: { id: a.id } });
    const ext = await idem(r1.c, `/bookings/${a.id}/extend`, { newEnd: new Date(w.end.getTime() + 2 * HOUR).toISOString() });
    expect(ext.status).toBe(409);
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: a.id } });
    expect(after.endAt).toEqual(before.endAt);
    expect(after.totalDue).toBe(before.totalDue);
    expect(await prisma.extension.count({ where: { bookingId: a.id } })).toBe(0);
    expect(await prisma.payment.count({ where: { bookingId: a.id, extensionId: { not: null } } })).toBe(0);
  });

  it("a paid extension moves the end, adds the charge and books it to the owner", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const w = soon(2, 2);
    const a = await handedOver(owner, r.c, l.id, w);
    const newEnd = new Date(w.end.getTime() + 2 * HOUR).toISOString();
    const preview = await r.c.get(`/bookings/${a.id}/extend-preview?newEnd=${encodeURIComponent(newEnd)}`);
    expect(preview.status).toBe(200);
    expect(preview.body.amount).toBe(100000); // 2 h → 4 h at Rs 500/h
    const ext = await idem(r.c, `/bookings/${a.id}/extend`, { newEnd });
    expect(ext.status, JSON.stringify(ext.body)).toBe(201);
    const session = new URL(ext.body.checkoutUrl).searchParams.get("session")!;
    expect((await deliver(session)).body.result).toBe("applied: extension paid");
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: a.id } });
    expect(b.endAt.toISOString()).toBe(newEnd);
    expect(b.total).toBe(200000);
    expect(await prisma.allocation.count({ where: { bookingId: a.id, extensionId: { not: null }, state: "OUT" } })).toBe(1);
    await ledgerBalanced();
  });
});

describe("evidence privacy (U15)", () => {
  it("strangers and staff of another branch get 404 and the attempt is audited", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const a = await ready(owner, r.c, l.id);
    const id = await photo(owner, a.id);
    expect((await owner.c.get(`/evidence/${id}`)).status).toBe(200);
    expect((await r.c.get(`/evidence/${id}`)).headers["x-content-sha256"]).toMatch(/^[0-9a-f]{64}$/);

    const staff = await register("staff");
    await prisma.membership.create({ data: { userId: staff.id, organizationId: owner.org.id, role: "BRANCH_STAFF", branchIds: [] } });
    expect((await staff.c.get(`/evidence/${id}`)).status).toBe(404);
    expect((await staff.c.get(`/owner/orders/${a.id}`)).status).toBe(404);
    expect(await prisma.auditEvent.count({ where: { actorId: staff.id, action: "access.denied" } })).toBeGreaterThanOrEqual(2);
    const stranger = await register("renter");
    expect((await stranger.c.get(`/evidence/${id}`)).status).toBe(404);
  });
});
