// Pay on pickup, the emailed invoice and the two account types.
import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { prisma } from "../src/lib/db";
import { env } from "../src/lib/env";
import { ACCOUNTS, balance } from "../src/lib/ledger";
import { MERCHANT_ID, sign } from "../src/lib/payments";
import { listMail } from "../src/lib/mailer";
import { eligibleForPayout, statement } from "../src/lib/operations";
import { processDueRefunds } from "../src/lib/booking";
import { runOutbox } from "../src/jobs";
import { app, client, ORIGIN, PASSWORD, register, resetRateLimits, uniqueEmail } from "./helpers";
import { adminClient, approvedOwner, jpeg, PREP, publishedListing, uid, upload } from "./fixtures";

beforeEach(() => resetRateLimits());

type C = ReturnType<typeof client>;
type Owner = Awaited<ReturnType<typeof approvedOwner>>;
const HOUR = 3_600_000;
const idem = (c: C, path: string, body: object = {}) =>
  c.agent.post(`/api/v1${path}`).set("Origin", ORIGIN).set("Idempotency-Key", randomUUID()).send(body);

function soon(hours = 2) {
  const start = new Date(Math.ceil((Date.now() + hours * HOUR) / 1_800_000) * 1_800_000);
  return { start: start.toISOString(), end: new Date(start.getTime() + 4 * HOUR).toISOString() };
}

async function setup(over: Record<string, unknown> = {}) {
  const owner = await approvedOwner();
  const admin = await adminClient();
  const l = await publishedListing(owner, admin, over);
  return { owner, admin, l, renter: await register("renter") };
}

async function hold(c: C, listingId: string, w = soon()) {
  const q = await c.post("/quotes", { items: [{ listingId, quantity: 1 }], ...w });
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  const b = await idem(c, "/bookings", { quoteId: q.body.id, policyVersion: q.body.policy.version, acceptPolicy: true });
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  return { id: b.body.bookingId as string, totalDue: q.body.totalDue as number, total: q.body.total as number, deposit: q.body.deposit as number };
}

async function units(owner: Owner, id: string, condition = "OK") {
  const order = await owner.c.get(`/owner/orders/${id}`);
  return Promise.all(order.body.custody.units.map(async (u: { unitId: string }) => {
    const p = await upload(owner.c, `/owner/orders/${id}/evidence`, await jpeg(), "image/jpeg");
    return { unitId: u.unitId, condition, accessoriesCounted: 0, evidenceIds: [p.body.id] };
  }));
}

/** Books with pay on pickup and hands the items over with the cash. */
async function collected(s: Awaited<ReturnType<typeof setup>>) {
  const b = await hold(s.renter.c, s.l.id);
  expect((await idem(s.renter.c, `/bookings/${b.id}/pay-on-pickup`)).status).toBe(200);
  expect((await s.owner.c.post(`/owner/orders/${b.id}/ready`, PREP)).status).toBe(200);
  const code = (await s.renter.c.get(`/bookings/${b.id}`)).body.custody.handoverCode as string;
  const r = await idem(s.owner.c, `/owner/orders/${b.id}/handover`, { code, units: await units(s.owner, b.id), cashCollected: true });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { ...b, handover: r };
}

const bal = (account: string) => prisma.$transaction((tx) => balance(tx, account));

describe("pay on pickup", () => {
  it("confirms without an online payment and won't release items before the cash is taken", async () => {
    const s = await setup();
    const b = await hold(s.renter.c, s.l.id);
    const paid = await idem(s.renter.c, `/bookings/${b.id}/pay-on-pickup`);
    expect(paid.body).toMatchObject({ status: "CONFIRMED", paymentMethod: "ON_PICKUP", cash: { dueAtPickup: b.totalDue, depositToReturn: 0 } });
    expect(await prisma.ledgerTransaction.count({ where: { bookingId: b.id } })).toBe(0);

    await s.owner.c.post(`/owner/orders/${b.id}/ready`, PREP);
    const code = (await s.renter.c.get(`/bookings/${b.id}`)).body.custody.handoverCode;
    const check = await units(s.owner, b.id);
    const refused = await idem(s.owner.c, `/owner/orders/${b.id}/handover`, { code, units: check });
    expect(refused.status).toBe(422);
    expect(refused.body.fieldErrors.cashCollected).toBeTruthy();
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("READY");

    const ok = await idem(s.owner.c, `/owner/orders/${b.id}/handover`, { code, units: check, cashCollected: true });
    expect(ok.body).toMatchObject({ status: "ACTIVE", cash: { dueAtPickup: 0 } });
  });

  it("never pays cash rent out again, and completes only when the deposit is handed back", async () => {
    const s = await setup();
    const b = await collected(s);
    expect(await bal(ACCOUNTS.ownerPayable(s.owner.org.id))).toBe(0);
    expect(await bal(ACCOUNTS.ownerCash(s.owner.org.id))).toBe(b.deposit);

    await idem(s.owner.c, `/owner/orders/${b.id}/return`, { units: await units(s.owner, b.id) });
    const cleared = await idem(s.owner.c, `/owner/orders/${b.id}/inspection/clear`);
    expect(cleared.body).toMatchObject({ status: "SETTLING", cash: { depositToReturn: b.deposit } });
    // The background refund job must not claim that cash was sent back.
    await processDueRefunds();
    expect((await prisma.refund.findFirstOrThrow({ where: { bookingId: b.id } })).status).toBe("PENDING");

    expect((await idem(s.renter.c, `/owner/orders/${b.id}/deposit-returned`)).status).toBe(404);
    const done = await idem(s.owner.c, `/owner/orders/${b.id}/deposit-returned`);
    expect(done.body).toMatchObject({ status: "COMPLETED", cash: { depositToReturn: 0 } });
    expect((await idem(s.owner.c, `/owner/orders/${b.id}/deposit-returned`)).status).toBe(409);

    expect(await bal(ACCOUNTS.ownerCash(s.owner.org.id))).toBe(0);
    expect(await bal(ACCOUNTS.depositsHeld(b.id))).toBe(0);
    expect((await eligibleForPayout(s.owner.org.id)).total).toBe(0);
    const st = await statement(s.owner.org.id, null, new Date(Date.now() - HOUR), new Date(Date.now() + HOUR));
    // RentSathi's commission is the owner's cost: it comes off earnings, and the owner owes it until paid in.
    const commission = (await prisma.bookingLine.findMany({ where: { bookingId: b.id } })).reduce((n, l) => n + l.commission, 0);
    expect(commission).toBeGreaterThan(0);
    expect(await bal(ACCOUNTS.commissionDue(s.owner.org.id))).toBe(commission);
    expect(st.totals).toMatchObject({ earnings: b.total - commission, commission: -commission, cash: -b.total, payouts: 0, depositsReceived: b.deposit, depositsReturned: b.deposit });
  });

  it("keeps an awarded part of the cash deposit with the supplier and returns the rest", async () => {
    const s = await setup();
    const b = await collected(s);
    const back = await units(s.owner, b.id, "DAMAGED");
    await idem(s.owner.c, `/owner/orders/${b.id}/return`, { units: back });
    const claim = await idem(s.owner.c, `/owner/orders/${b.id}/claim`, { unitIds: back.map((u) => u.unitId), amount: 100000, reason: "The lens is cracked" });
    expect(claim.status, JSON.stringify(claim.body)).toBe(201);
    const dispute = claim.body.custody.disputes[0].id;
    expect((await idem(s.renter.c, `/disputes/${dispute}/responses`, { message: "Agreed", accept: true })).status).toBe(201);
    const order = await s.owner.c.get(`/owner/orders/${b.id}`);
    expect(order.body).toMatchObject({ status: "SETTLING", cash: { depositToReturn: b.deposit - 100000 } });
    expect((await idem(s.owner.c, `/owner/orders/${b.id}/deposit-returned`)).body.status).toBe("COMPLETED");
    expect(await bal(ACCOUNTS.ownerCash(s.owner.org.id))).toBe(0);
    expect((await eligibleForPayout(s.owner.org.id)).total).toBe(0);
  });

  it("cancels with nothing to refund", async () => {
    const s = await setup();
    const b = await hold(s.renter.c, s.l.id);
    await idem(s.renter.c, `/bookings/${b.id}/pay-on-pickup`);
    expect((await s.renter.c.get(`/bookings/${b.id}/cancel-preview`)).body).toMatchObject({ allowed: true, refundTotal: 0 });
    expect((await idem(s.renter.c, `/bookings/${b.id}/cancel`, {})).body.status).toBe("CANCELLED");
    expect(await prisma.refund.count({ where: { bookingId: b.id } })).toBe(0);
  });

  it("refunds an online payment that arrives after switching, without touching the cash deposit", async () => {
    const s = await setup();
    const b = await hold(s.renter.c, s.l.id);
    const pay = await idem(s.renter.c, `/bookings/${b.id}/payment`);
    await idem(s.renter.c, `/bookings/${b.id}/pay-on-pickup`);
    const ref = (await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).reference;
    const raw = JSON.stringify({ id: `evt_${uid()}${uid()}`, type: "checkout.succeeded", data: { sessionId: pay.body.sessionId, reference: ref, amount: b.totalDue, currency: "PKR", merchant: MERCHANT_ID } });
    const hook = await request(app).post("/api/v1/webhooks/payments").set("content-type", "application/json").set("x-sim-signature", sign(raw)).send(raw);
    expect(hook.body.result).toBe("applied: late payment refunded");
    const view = await s.renter.c.get(`/bookings/${b.id}`);
    expect(view.body).toMatchObject({ status: "CONFIRMED", cash: { dueAtPickup: b.totalDue, depositToReturn: 0 } });
  });

  it("limits unpaid bookings, and refuses strangers and expired holds", async () => {
    const s = await setup();
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push((await hold(s.renter.c, s.l.id, soon(48 * (i + 1)))).id);
    const stranger = await register("stranger");
    expect((await idem(stranger.c, `/bookings/${ids[0]}/pay-on-pickup`)).status).toBe(404);
    const results = await Promise.all(ids.map((id) => idem(s.renter.c, `/bookings/${id}/pay-on-pickup`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 409]);

    const other = await register("late");
    const late = await hold(other.c, s.l.id, soon(400));
    await prisma.booking.update({ where: { id: late.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    expect((await idem(other.c, `/bookings/${late.id}/pay-on-pickup`)).status).toBe(409);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: late.id } })).status).toBe("EXPIRED");
  });
});

describe("invoice", () => {
  it("is emailed as a PDF on confirmation, once, and only its parties can download it", async () => {
    const s = await setup();
    const b = await hold(s.renter.c, s.l.id);
    expect((await s.renter.c.get(`/bookings/${b.id}/invoice`)).status).toBe(409);
    const view = await idem(s.renter.c, `/bookings/${b.id}/pay-on-pickup`);
    expect(view.body.invoiceNumber).toMatch(/^INV-\d{4}-\d{6}$/);
    for (let i = 0; i < 20 && (await runOutbox(50)); i++);

    const mail = (await listMail(400)).find((m) => m.to === s.renter.email && m.subject.includes("is confirmed"));
    expect(mail.text).toContain("in cash ready when you collect");
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments[0].filename).toBe(`${view.body.invoiceNumber}.pdf`);
    const file = join(env.MAIL_DIR, mail.attachments[0].file);
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file).subarray(0, 5).toString()).toBe("%PDF-");

    for (const [c, path] of [[s.renter.c, `/bookings/${b.id}/invoice`], [s.owner.c, `/owner/orders/${b.id}/invoice`]] as const) {
      const r = await c.get(path);
      expect(r.status).toBe(200);
      expect(r.headers["content-type"]).toContain("application/pdf");
    }
    const stranger = await register("stranger");
    expect((await stranger.c.get(`/bookings/${b.id}/invoice`)).status).toBe(404);
    expect((await stranger.c.get(`/owner/orders/${b.id}/invoice`)).status).toBe(404);
    expect(await prisma.invoice.count({ where: { bookingId: b.id } })).toBe(1);
  });
});

describe("account types", () => {
  it("has users and owners; opening a business makes a user an owner", async () => {
    const c = client();
    await c.post("/auth/register", { name: "Olive Owner", email: uniqueEmail("own"), password: PASSWORD, accountType: "OWNER" });
    expect((await c.get("/me")).body.accountType).toBe("OWNER");
    const u = await register("plain");
    expect((await u.c.get("/me")).body.accountType).toBe("USER");
    const o = await approvedOwner();
    expect((await o.c.get("/me")).body.accountType).toBe("OWNER");
    const bad = await client().post("/auth/register", { name: "Sneaky", email: uniqueEmail("x"), password: PASSWORD, accountType: "ADMIN" });
    expect(bad.status).toBe(422);
  });
});
