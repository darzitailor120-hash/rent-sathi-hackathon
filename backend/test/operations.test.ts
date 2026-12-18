import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { ACCOUNTS, balance } from "../src/lib/ledger";
import { MERCHANT_ID, sign, simulatorControls } from "../src/lib/payments";
import { reconcile } from "../src/lib/operations";
import { app, client, ORIGIN, PASSWORD, register, resetRateLimits } from "./helpers";
import { adminClient, approvedOwner, jpeg, PREP, publishedListing, uid, upload } from "./fixtures";

beforeEach(() => resetRateLimits());
afterEach(() => simulatorControls.reset());

type C = ReturnType<typeof client>;
type Owner = Awaited<ReturnType<typeof approvedOwner>>;
const HOUR = 3_600_000;
const IBAN = "PK36SCBL0000001123456702";
const idem = (c: C, path: string, body: object = {}, key = randomUUID()) =>
  c.agent.post(`/api/v1${path}`).set("Origin", ORIGIN).set("Idempotency-Key", key).send(body);
const put = (c: C, path: string, body: object) => c.agent.put(`/api/v1${path}`).set("Origin", ORIGIN).send(body);

function soon(hoursFromNow = 2, length = 4) {
  const start = new Date(Math.ceil((Date.now() + hoursFromNow * HOUR) / 1_800_000) * 1_800_000);
  return { start, end: new Date(start.getTime() + length * HOUR) };
}
let dayOffset = 0;
/** A far-future day, 10:00–18:00 Pakistan time. */
const day = () => {
  const d = new Date(Date.UTC(2032, 2, 1) + dayOffset++ * 86_400_000).toISOString().slice(0, 10);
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

async function setup(over: Record<string, unknown> = {}) {
  const owner = await approvedOwner();
  const admin = await adminClient();
  const l = await publishedListing(owner, admin, { accessories: ["Remote"], ...over });
  return { owner, admin, l };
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

async function checklist(owner: Owner, bookingId: string, unitIds: string[]) {
  return Promise.all(unitIds.map(async (unitId) => {
    const r = await upload(owner.c, `/owner/orders/${bookingId}/evidence`, await jpeg(), "image/jpeg");
    return { unitId, condition: "OK", accessoriesCounted: 1, evidenceIds: [r.body.id] };
  }));
}

/** Books, hands over, returns and clears a rental: a COMPLETED booking with the deposit refunded. */
async function completed(owner: Owner, renter: C, listingId: string) {
  const w = soon();
  const id = await paid(renter, { items: [{ listingId, quantity: 1 }], start: w.start.toISOString(), end: w.end.toISOString() });
  expect((await owner.c.post(`/owner/orders/${id}/ready`).send(PREP)).status).toBe(200);
  const view = await renter.get(`/bookings/${id}`);
  const units = (view.body.custody.units as { unitId: string }[]).map((u) => u.unitId);
  expect((await idem(owner.c, `/owner/orders/${id}/handover`, { code: view.body.custody.handoverCode, units: await checklist(owner, id, units) })).status).toBe(200);
  expect((await idem(owner.c, `/owner/orders/${id}/return`, { units: await checklist(owner, id, units) })).body.status).toBe("INSPECTION");
  expect((await idem(owner.c, `/owner/orders/${id}/inspection/clear`)).status).toBe(200);
  expect((await prisma.booking.findUniqueOrThrow({ where: { id } })).status).toBe("COMPLETED");
  return id;
}

async function financeClient() {
  const f = await register("finance");
  await prisma.user.update({ where: { id: f.id }, data: { platformRoles: ["FINANCE"] } });
  await f.c.post("/auth/login", { email: f.email, password: PASSWORD });
  return f;
}

const range = (from = new Date(Date.now() - 2 * HOUR), to = new Date(Date.now() + HOUR)) =>
  `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;

async function ledgerBalanced() {
  const rows = await prisma.ledgerEntry.groupBy({ by: ["direction"], _sum: { amount: true } });
  const s = (d: string) => rows.find((r) => r.direction === d)?._sum.amount ?? 0;
  expect(s("DEBIT")).toBe(s("CREDIT"));
}

describe("branch hours and closures", () => {
  it("quotes outside opening hours or on a closed day are refused; staff can't change settings", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const settings = await owner.c.get(`/owner/branches/${owner.branch.id}/settings`);
    expect(settings.status).toBe(200);
    const hours = Object.fromEntries(["sun", "mon", "tue", "wed", "thu", "fri", "sat"].map((d) => [d, { open: "09:00", close: "19:00" }]));
    const saved = await put(owner.c, `/owner/branches/${owner.branch.id}/settings`, { openingHours: hours, serviceRadiusKm: 20, version: settings.body.version });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.serviceRadiusKm).toBe(20);
    // A stale version is refused.
    expect((await put(owner.c, `/owner/branches/${owner.branch.id}/settings`, { openingHours: {}, serviceRadiusKm: 20, version: settings.body.version })).status).toBe(409);

    const w = day();
    const early = `${w.date}T02:00:00.000Z`; // 07:00 PKT, before opening
    const bad = await r.c.post("/quotes", { items: [{ listingId: l.id, quantity: 1 }], start: early, end: w.end });
    expect(bad.status).toBe(422);
    expect(bad.body.fieldErrors.start).toBeTruthy();
    expect((await r.c.post("/quotes", { items: [{ listingId: l.id, quantity: 1 }], start: w.start, end: w.end })).status).toBe(201);

    const closed = day();
    const c = await owner.c.post(`/owner/branches/${owner.branch.id}/closures`, { date: closed.date, reason: "Eid holiday" });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect((await owner.c.post(`/owner/branches/${owner.branch.id}/closures`, { date: closed.date })).status).toBe(409);
    expect((await r.c.post("/quotes", { items: [{ listingId: l.id, quantity: 1 }], start: closed.start, end: closed.end })).status).toBe(422);
    const f = await r.c.get(`/fulfillment?listingId=${l.id}&date=${closed.date}`);
    expect(f.body.outboundSlots ?? []).toHaveLength(0);

    // Branch staff can read their branch but not change it.
    const staff = await register("staff");
    expect((await owner.c.post(`/owner/organizations/${owner.org.id}/staff`, { email: staff.email, branchIds: [owner.branch.id] })).status).toBe(201);
    expect((await staff.c.get(`/owner/branches/${owner.branch.id}/settings`)).status).toBe(200);
    expect((await put(staff.c, `/owner/branches/${owner.branch.id}/settings`, { openingHours: {}, serviceRadiusKm: 5, version: saved.body.version })).status).toBe(404);
    expect((await staff.c.del(`/owner/branches/${owner.branch.id}/closures/${c.body.id}`)).status).toBe(404);
    expect((await owner.c.del(`/owner/branches/${owner.branch.id}/closures/${c.body.id}`)).status).toBe(204);
  });
});

describe("staff", () => {
  it("adds an existing account to chosen branches, scopes what they see, and removal takes effect at once", async () => {
    const { owner } = await setup();
    const other = await prisma.branch.create({ data: { organizationId: owner.org.id, name: "Second", city: "Bahawalpur", area: "Satellite Town", addressLine: "Plot 9", latitude: 29.39, longitude: 71.67 } });
    const staff = await register("staff");
    expect((await owner.c.post(`/owner/organizations/${owner.org.id}/staff`, { email: "nobody.here@example.test", branchIds: [owner.branch.id] })).status).toBe(422);
    const foreign = await approvedOwner();
    expect((await owner.c.post(`/owner/organizations/${owner.org.id}/staff`, { email: staff.email, branchIds: [foreign.branch.id] })).status).toBe(422);
    const add = await owner.c.post(`/owner/organizations/${owner.org.id}/staff`, { email: staff.email, branchIds: [other.id] });
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    expect((await owner.c.post(`/owner/organizations/${owner.org.id}/staff`, { email: staff.email, branchIds: [other.id] })).status).toBe(409);

    // Staff can't manage staff or payout details, and only see their branch.
    expect((await staff.c.get(`/owner/organizations/${owner.org.id}/staff`)).status).toBe(404);
    expect((await staff.c.get(`/owner/organizations/${owner.org.id}/payout-account`)).status).toBe(404);
    expect((await staff.c.get(`/owner/branches/${owner.branch.id}/settings`)).status).toBe(404);
    expect((await staff.c.get(`/owner/metrics?organizationId=${owner.org.id}&branchId=${owner.branch.id}&${range()}`)).status).toBe(404);
    const m = await staff.c.get(`/owner/metrics?organizationId=${owner.org.id}&${range()}`);
    expect(m.status).toBe(200);
    expect(m.body.pendingPayouts).toBeNull();

    const scoped = await owner.c.patch(`/owner/organizations/${owner.org.id}/staff/${add.body.id}`, { branchIds: [owner.branch.id] });
    expect(scoped.body.branchIds).toEqual([owner.branch.id]);
    expect((await staff.c.get(`/owner/branches/${owner.branch.id}/settings`)).status).toBe(200);

    const list = await owner.c.get(`/owner/organizations/${owner.org.id}/staff`);
    const ownerRow = list.body.items.find((x: { role: string }) => x.role === "OWNER");
    expect((await owner.c.del(`/owner/organizations/${owner.org.id}/staff/${ownerRow.id}`)).status).toBe(409);
    expect((await owner.c.del(`/owner/organizations/${owner.org.id}/staff/${add.body.id}`)).status).toBe(204);
    expect((await staff.c.get(`/owner/branches/${owner.branch.id}/settings`)).status).toBe(404);
    expect(await prisma.auditEvent.count({ where: { action: { in: ["staff.add", "staff.scope", "staff.remove"] }, targetId: owner.org.id } })).toBe(3);
  });
});

describe("statements and payouts (U18)", () => {
  it("statement, CSV and metrics agree; finance pays out once, never to their own org, and only with an account", async () => {
    const { owner, l } = await setup();
    const r = await register("renter");
    const id = await completed(owner, r.c, l.id);
    const b = await prisma.booking.findUniqueOrThrow({ where: { id } });

    const s = await owner.c.get(`/owner/statements?organizationId=${owner.org.id}&${range()}`);
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body.totals.rental + s.body.totals.fees).toBe(b.total);
    expect(s.body.totals.earnings).toBe(b.total);
    expect(s.body.totals.depositsReceived).toBe(b.deposit);
    expect(s.body.totals.depositsReturned).toBe(b.deposit);
    expect(s.body.lines.every((x: { type: string }) => x.type !== "PAYOUT")).toBe(true);

    const csv = await owner.c.get(`/owner/statements.csv?organizationId=${owner.org.id}&${range()}`);
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text).toContain(b.reference);
    expect(csv.text).toContain(`"Net earnings","","","","${(b.total / 100).toFixed(2)}"`);
    const m = await owner.c.get(`/owner/metrics?organizationId=${owner.org.id}&${range()}`);
    expect(m.body.netEarnings).toBe(s.body.totals.earnings);
    expect(m.body.pendingPayouts).toBe(b.total);
    expect(m.body.utilization === null || (m.body.utilization >= 0 && m.body.utilization <= 1)).toBe(true);

    const fin = await financeClient();
    expect((await r.c.get("/finance/payouts/eligible")).status).toBe(403);
    const elig = await fin.c.get("/finance/payouts/eligible");
    expect(elig.body.items.find((x: { organizationId: string }) => x.organizationId === owner.org.id)?.total).toBe(b.total);
    // No payout account yet.
    expect((await idem(fin.c, "/finance/payouts", { organizationId: owner.org.id })).status).toBe(409);

    // Changing where money goes needs the password; only the last four digits come back.
    expect((await put(owner.c, `/owner/organizations/${owner.org.id}/payout-account`, { accountTitle: "Rentals Pvt Ltd", bankName: "Standard Chartered", iban: IBAN, password: "wrong-password" })).status).toBe(422);
    const acct = await put(owner.c, `/owner/organizations/${owner.org.id}/payout-account`, { accountTitle: "Rentals Pvt Ltd", bankName: "Standard Chartered", iban: "pk36 scbl 0000 0011 2345 6702", password: PASSWORD });
    expect(acct.status, JSON.stringify(acct.body)).toBe(200);
    expect(acct.body.last4).toBe("6702");
    expect(JSON.stringify(acct.body)).not.toContain("SCBL");
    expect((await prisma.payoutAccount.findUniqueOrThrow({ where: { organizationId: owner.org.id } })).ibanEnc).not.toContain("SCBL");

    // Finance staff who belong to the organization can't pay it.
    await prisma.membership.create({ data: { userId: fin.id, organizationId: owner.org.id, role: "BRANCH_STAFF", branchIds: [owner.branch.id] } });
    expect((await idem(fin.c, "/finance/payouts", { organizationId: owner.org.id })).status).toBe(403);
    await prisma.membership.deleteMany({ where: { userId: fin.id } });

    const key = randomUUID();
    const p = await idem(fin.c, "/finance/payouts", { organizationId: owner.org.id }, key);
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(p.body).toMatchObject({ amount: b.total, status: "PAID", accountLast4: "6702" });
    expect((await idem(fin.c, "/finance/payouts", { organizationId: owner.org.id }, key)).body.id).toBe(p.body.id);
    expect((await idem(fin.c, "/finance/payouts", { organizationId: owner.org.id })).status).toBe(409);
    expect(await prisma.payout.count({ where: { organizationId: owner.org.id } })).toBe(1);
    await prisma.$transaction(async (tx) => expect(await balance(tx, ACCOUNTS.ownerPayable(owner.org.id))).toBe(0));
    await ledgerBalanced();

    const after = await owner.c.get(`/owner/statements?organizationId=${owner.org.id}&${range()}`);
    expect(after.body.totals.payouts).toBe(-b.total);
    expect(after.body.totals.earnings).toBe(b.total);
    expect((await owner.c.get(`/owner/organizations/${owner.org.id}/payouts`)).body.pending).toBe(0);
  });
});

describe("delivery tasks", () => {
  it("tasks follow the van; a failed delivery keeps custody and the renter picks a new time", async () => {
    const { owner, l } = await setup({ delivery: true, deliveryFee: 50000 });
    const r = await register("renter");
    const w = day();
    const f = await r.c.get(`/fulfillment?listingId=${l.id}&date=${w.date}`);
    const out = f.body.outboundSlots as { id: string; startsAt: string }[];
    const addr = { line: "House 4, Street 9", area: "Model Town", city: "Bahawalpur", latitude: 29.40, longitude: 71.69, contactName: "Ali", contactPhone: "03001234567" };
    const id = await paid(r.c, {
      items: [{ listingId: l.id, quantity: 1 }], start: w.start, end: w.end, outbound: "DELIVERY", returnMethod: "COLLECTION", address: addr,
      outboundSlotId: out[0]!.id, returnSlotId: f.body.returnSlots.find((s: { startsAt: string }) => s.startsAt === w.end).id,
    });
    const tasks = await owner.c.get(`/owner/orders/${id}/tasks`);
    expect(tasks.body.items.map((t: { direction: string }) => t.direction).sort()).toEqual(["OUTBOUND", "RETURN"]);
    const outTask = tasks.body.items.find((t: { direction: string }) => t.direction === "OUTBOUND");
    expect(outTask.status).toBe("SCHEDULED");
    const run = await owner.c.get(`/owner/tasks?organizationId=${owner.org.id}&date=${w.date}`);
    expect(run.body.items.some((t: { id: string }) => t.id === outTask.id)).toBe(true);

    expect((await owner.c.post(`/owner/tasks/${outTask.id}`, { action: "dispatch" })).status).toBe(409); // not ready yet
    expect((await owner.c.post(`/owner/tasks/${outTask.id}`, { action: "assign", assigneeId: owner.id })).status).toBe(200);
    expect((await owner.c.post(`/owner/orders/${id}/ready`).send({ unitsChecked: true })).status).toBe(422); // checklist incomplete
    expect((await owner.c.post(`/owner/orders/${id}/ready`).send(PREP)).status).toBe(200);
    expect((await owner.c.post(`/owner/tasks/${outTask.id}`, { action: "dispatch" })).body.status).toBe("DISPATCHED");
    expect((await owner.c.post(`/owner/tasks/${outTask.id}`, { action: "arrive" })).body.status).toBe("ARRIVED");
    expect((await owner.c.post(`/owner/tasks/${outTask.id}`, { action: "complete", recipientName: "Ali" })).status).toBe(409); // no handover yet
    const fail = await owner.c.post(`/owner/tasks/${outTask.id}`, { action: "fail", reason: "Nobody answered the door" });
    expect(fail.body.status).toBe("FAILED");
    expect((await prisma.booking.findUniqueOrThrow({ where: { id } })).status).toBe("READY");
    expect(await prisma.allocation.count({ where: { bookingId: id, state: "OUT" } })).toBe(0);
    const me = await prisma.user.findUniqueOrThrow({ where: { id: r.id } });
    expect((await prisma.outbox.findMany({ where: { topic: "email" } })).some((j) => (j.payload as { to: string }).to === me.email && String((j.payload as { subject: string }).subject).includes("couldn't complete"))).toBe(true);

    // Reschedule: the new slot is taken first; a full slot changes nothing.
    const opts = await r.c.get(`/bookings/${id}/reschedule-options?direction=OUTBOUND&date=${w.date}`);
    expect(opts.status, JSON.stringify(opts.body)).toBe(200);
    const target = opts.body.slots.find((s: { id: string }) => s.id !== out[0]!.id);
    expect(target).toBeTruthy();
    const full = await prisma.deliverySlot.update({ where: { id: target.id }, data: { reserved: 3 } });
    expect((await idem(r.c, `/bookings/${id}/reschedule`, { direction: "OUTBOUND", slotId: full.id })).status).toBe(409);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id } })).outboundSlotId).toBe(out[0]!.id);
    await prisma.deliverySlot.update({ where: { id: target.id }, data: { reserved: 0 } });
    const before = await prisma.deliverySlot.findUniqueOrThrow({ where: { id: out[0]!.id } });
    const moved = await idem(r.c, `/bookings/${id}/reschedule`, { direction: "OUTBOUND", slotId: target.id });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect((await prisma.deliverySlot.findUniqueOrThrow({ where: { id: out[0]!.id } })).reserved).toBe(before.reserved - 1);
    expect((await prisma.deliverySlot.findUniqueOrThrow({ where: { id: target.id } })).reserved).toBe(1);
    const van = await r.c.get(`/bookings/${id}/van`);
    expect(van.body.items.find((t: { direction: string }) => t.direction === "OUTBOUND").status).toBe("SCHEDULED");
    expect(van.body.items[0].assigneeId).toBeUndefined();

    // A slot outside the rental is refused, and another renter can't touch this booking.
    const other = await register("renter");
    expect((await idem(other.c, `/bookings/${id}/reschedule`, { direction: "OUTBOUND", slotId: out[0]!.id })).status).toBe(404);

    const ns = await owner.c.post(`/owner/orders/${id}/no-show`, { party: "RENTER", note: "Renter not home at delivery" });
    expect(ns.status).toBe(201);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id } })).status).toBe("READY");
    expect(await prisma.refund.count({ where: { bookingId: id } })).toBe(0);
  });
});

describe("reconciliation and failed jobs", () => {
  it("flags unposted payments and failed jobs, alerts finance, and admins can replay a failed job", async () => {
    const { l } = await setup();
    const r = await register("renter");
    const w = day();
    const q = await r.c.post("/quotes", { items: [{ listingId: l.id, quantity: 1 }], start: w.start, end: w.end });
    const b = await idem(r.c, "/bookings", { quoteId: q.body.id, policyVersion: q.body.policy.version, acceptPolicy: true });
    const pay = await idem(r.c, `/bookings/${b.body.bookingId}/payment`);
    // A payment marked paid without a ledger posting: the kind of drift reconciliation exists to catch.
    await prisma.payment.updateMany({ where: { sessionId: pay.body.sessionId }, data: { status: "SUCCEEDED" } });
    const job = await prisma.outbox.create({ data: { topic: "email", payload: { to: "x@example.test", subject: "s", text: "t" }, state: "FAILED", attempts: 5, lastError: "SMTP down" } });

    const run = await reconcile();
    expect(run.ok).toBe(false);
    const issues = run.issues as { kind: string; ref?: string }[];
    expect(issues.some((i) => i.kind === "payment_not_posted" && i.ref === pay.body.sessionId)).toBe(true);
    expect(issues.some((i) => i.kind === "failed_jobs")).toBe(true);
    expect(await prisma.outbox.count({ where: { topic: "finance.alert", dedupeKey: `finance-alert:recon:${run.day}` } })).toBe(1);

    const fin = await financeClient();
    expect((await fin.c.get("/finance/reconciliation")).body.items.some((x: { day: string }) => x.day === run.day)).toBe(true);

    const admin = await adminClient();
    expect((await fin.c.get("/admin/jobs")).status).toBe(403);
    const jobs = await admin.c.get("/admin/jobs?state=FAILED");
    const row = jobs.body.items.find((j: { id: string }) => j.id === job.id);
    expect(row).toMatchObject({ topic: "email", lastError: "SMTP down" });
    expect(row.payload).toBeUndefined();
    expect((await admin.c.post(`/admin/jobs/${job.id}/replay`)).body.state).toBe("PENDING");
    expect((await admin.c.post(`/admin/jobs/${job.id}/replay`)).status).toBe(409);

    // Clean up the drift so other tests' reconciliation runs aren't affected.
    await prisma.payment.updateMany({ where: { sessionId: pay.body.sessionId }, data: { status: "PENDING" } });
    await prisma.outbox.delete({ where: { id: job.id } });
  });
});
