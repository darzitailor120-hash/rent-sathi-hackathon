// Custody and settlement (spec §7): ready → handover → returns → inspection → claim/dispute → settlement,
// plus extensions. Every state change locks the booking row first; money moves only through refunds and
// balanced ledger postings; nothing here ever charges a renter for damage automatically.
import { Prisma, type Booking } from "@prisma/client";
import { randomInt } from "node:crypto";
import { applyBps, CUSTODY_RULES, quoteItem } from "@rentsathi/shared";
import { prisma } from "./db";
import { AppError } from "./errors";
import { audit } from "./audit";
import { hit } from "./rate-limit";
import { safeEqual } from "./crypto";
import { decryptJson, encryptJson } from "./secure";
import { ACCOUNTS, post } from "./ledger";
import { chargeCommission } from "./commission";
import { isOverlapError } from "./availability";
import * as provider from "./payments";
import { pkDateTime } from "./invoice";
import { notifyRenter, processRefund } from "./booking";
import { logger } from "./logger";

type Tx = Prisma.TransactionClient;
const MIN = 60_000;
const HOUR = 60 * MIN;

async function lockBooking(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.booking.findUniqueOrThrow({ where: { id } });
}

const conflict = (msg: string, extra?: Record<string, unknown>) => new AppError("CONFLICT", msg, undefined, extra);
const event = (tx: Tx, bookingId: string, type: string, actorId?: string | null, data?: Prisma.InputJsonValue) =>
  tx.bookingEvent.create({ data: { bookingId, type, actorId: actorId ?? null, data } });

/** Runs refunds after commit: provider calls never happen inside a transaction. */
async function runRefunds(ids: string[]) {
  for (const id of ids) await processRefund(id).catch((err) => logger.error({ err, id }, "refund attempt failed"));
}

// ======================= Ready + handover =======================

export const handoverCodeOf = (b: Pick<Booking, "handoverCodeEnc">) => decryptJson<string>(b.handoverCodeEnc);

/** CONFIRMED → READY: prep done. Issues the renter's one-time pickup code. */
export type PrepChecklist = { unitsChecked: boolean; accessoriesPacked: boolean; cleaned: true; note?: string };

/** Staff confirm the units were checked, packed and cleaned; the checklist is kept on the booking's history. */
export async function markReady(bookingId: string, actorId: string, prep: PrepChecklist) {
  return prisma.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.status !== "CONFIRMED") throw conflict("Only a confirmed booking can be marked ready");
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await tx.booking.update({ where: { id: b.id }, data: { status: "READY", handoverCodeEnc: encryptJson(code), version: { increment: 1 } } });
    await event(tx, b.id, "ready", actorId, { prep });
    await notifyRenter(tx, b.renterId, `booking-ready:${b.id}`, `${b.reference} is ready`,
      `Your rental ${b.reference} is ready. Show your pickup code from the booking page when you collect it.`);
  });
}

const codeMatches = (b: Pick<Booking, "handoverCodeEnc">, given: string) => {
  const code = handoverCodeOf(b);
  return !!code && safeEqual(code, given);
};
const wrongCode = () => new AppError("VALIDATION_FAILED", "That code doesn't match this booking", { code: ["Check the code on the renter's booking page"] });

type UnitCheckInput = { unitId: string; condition: "OK" | "DAMAGED" | "MISSING"; accessoriesCounted: number; meterReading?: string; notes?: string; evidenceIds: string[] };

/** The units on this booking that are in the given allocation states (extension rows collapse into their unit). */
async function bookingUnits(tx: Tx, bookingId: string, states: ("RESERVED" | "OUT" | "RETURNED")[]) {
  const rows = await tx.allocation.findMany({
    where: { bookingId, state: { in: states } },
    include: { unit: { include: { listing: { select: { accessories: true, turnaroundMinutes: true, titleEn: true } } } } },
    orderBy: { occupiedFrom: "asc" },
  });
  const byUnit = new Map<string, typeof rows>();
  for (const r of rows) byUnit.set(r.unitId, [...(byUnit.get(r.unitId) ?? []), r]);
  return byUnit;
}

/** Writes one checklist per unit and attaches its photos. Photos must belong to this booking and be unused. */
async function writeInspections(tx: Tx, b: Booking, stage: "PICKUP" | "RETURN", units: UnitCheckInput[], expected: Map<string, number>, actorId: string) {
  const ids = units.flatMap((u) => u.evidenceIds);
  if (new Set(ids).size !== ids.length) throw new AppError("VALIDATION_FAILED", "A photo can only be used once", { units: ["Each photo belongs to one unit"] });
  const photos = await tx.evidence.findMany({ where: { id: { in: ids } } });
  const ok = photos.length === ids.length && photos.every((p) => p.bookingId === b.id && p.uploaderRole === "OWNER" && !p.inspectionId && !p.disputeId);
  if (!ok) throw new AppError("VALIDATION_FAILED", "Some photos can't be used", { units: ["Upload new photos for this booking"] });
  for (const u of units) {
    const ins = await tx.inspection.create({
      data: {
        bookingId: b.id, unitId: u.unitId, stage, condition: u.condition, accessoriesExpected: expected.get(u.unitId) ?? 0,
        accessoriesCounted: u.accessoriesCounted, meterReading: u.meterReading ?? null, notes: u.notes ?? null, actorId,
      },
    });
    await tx.evidence.updateMany({ where: { id: { in: u.evidenceIds } }, data: { inspectionId: ins.id } });
  }
}

function sameUnits(given: string[], expected: string[]) {
  return given.length === expected.length && new Set(given).size === given.length && given.every((u) => expected.includes(u));
}

/**
 * READY → ACTIVE. Staff record the pickup checklist; the renter's one-time code is their acknowledgment (U10).
 * A wrong, reused or other booking's code changes nothing. Attempts are rate limited.
 */
export async function handover(bookingId: string, actorId: string, input: { code: string; units: UnitCheckInput[]; cashCollected?: boolean }, now = new Date()) {
  await hit(`handover:${bookingId}`, CUSTODY_RULES.handoverAttempts, 15 * 60);
  // Checked and audited before the transaction, so the audit record survives the rejection.
  const pre = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
  if (pre.status === "READY" && !codeMatches(pre, input.code)) {
    await audit({ actorId, action: "handover.code_rejected", targetType: "booking", targetId: bookingId });
    throw wrongCode();
  }
  return prisma.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.status === "ACTIVE" || b.handedOverAt) throw conflict("These items were already handed over. The code can't be used again.");
    if (b.status !== "READY") throw conflict("Mark the order ready before handing it over");
    if (b.startAt.getTime() - now.getTime() > CUSTODY_RULES.handoverEarlyHours * HOUR) throw conflict("It's too early to hand this order over");
    if (!codeMatches(b, input.code)) throw wrongCode();
    const units = await bookingUnits(tx, b.id, ["RESERVED"]);
    if (!sameUnits(input.units.map((u) => u.unitId), [...units.keys()])) {
      throw new AppError("VALIDATION_FAILED", "Check every unit on this order", { units: ["Record each assigned unit once"] });
    }
    await collectCash(tx, b, actorId, !!input.cashCollected);
    const expected = new Map([...units].map(([id, rows]) => [id, rows[0]!.unit.listing.accessories.length]));
    await writeInspections(tx, b, "PICKUP", input.units, expected, actorId);
    await tx.allocation.updateMany({ where: { bookingId: b.id, state: "RESERVED" }, data: { state: "OUT", handedOverAt: now, version: { increment: 1 } } });
    await tx.booking.update({ where: { id: b.id }, data: { status: "ACTIVE", handedOverAt: now, handoverCodeEnc: null, version: { increment: 1 } } });
    await event(tx, b.id, "handed_over", actorId, { units: input.units.length });
    await notifyRenter(tx, b.renterId, `handed-over:${b.id}`, `You have ${b.reference}`,
      `Pickup of ${b.reference} is recorded. Return by ${pkDateTime(b.endAt)}. You can add a note if you disagree with the checklist.`);
  });
}

/**
 * Pay on pickup: staff confirm they took the full amount before the items leave. The rent is the supplier's at once
 * (so it is never paid out again); the deposit stays a debt to the renter, held by the supplier in cash.
 */
async function collectCash(tx: Tx, b: Booking, actorId: string, confirmed: boolean) {
  const due = await tx.payment.findMany({ where: { bookingId: b.id, provider: provider.CASH, status: "PENDING" } });
  if (!due.length) return;
  const sum = (purpose?: string) => due.filter((p) => !purpose || p.purpose === purpose).reduce((s, p) => s + p.amount, 0);
  if (!confirmed) {
    throw new AppError("VALIDATION_FAILED", `Collect Rs ${(sum() / 100).toLocaleString("en-US")} in cash first`, { cashCollected: ["Confirm you received the full amount"] });
  }
  const sessionId = due[0]!.sessionId;
  await tx.payment.updateMany({ where: { id: { in: due.map((p) => p.id) } }, data: { status: "SUCCEEDED" } });
  const ownerCash = ACCOUNTS.ownerCash(b.organizationId), owed = ACCOUNTS.ownerPayable(b.organizationId);
  await post(tx, `payment:${sessionId}`, `Cash at pickup for ${b.reference}`, [
    { account: ownerCash, direction: "DEBIT", amount: sum() },
    { account: owed, direction: "CREDIT", amount: sum("RENTAL") },
    { account: ACCOUNTS.depositsHeld(b.id), direction: "CREDIT", amount: sum("DEPOSIT") },
  ], b.id);
  await post(tx, `cash-settled:${sessionId}`, `Rent kept in cash for ${b.reference}`, [
    { account: owed, direction: "DEBIT", amount: sum("RENTAL") },
    { account: ownerCash, direction: "CREDIT", amount: sum("RENTAL") },
  ], b.id);
  await chargeCommission(tx, b);
  await event(tx, b.id, "cash_collected", actorId, { amount: sum() });
}

/** The supplier hands back the deposit (or what is left of it after a claim) in cash and records it. */
export async function returnCashDeposit(bookingId: string, actorId: string, now = new Date()) {
  await prisma.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    const due = await tx.refund.findMany({ where: { bookingId: b.id, status: "PENDING", payment: { provider: provider.CASH } } });
    if (!due.length) throw conflict("There is no cash deposit to return on this order");
    const amount = due.reduce((s, r) => s + r.amount, 0);
    for (const r of due) {
      await tx.refund.update({ where: { id: r.id }, data: { status: "SUCCEEDED", providerRef: "cash", lastError: null } });
      await post(tx, `refund:${r.id}`, `Cash deposit returned for ${b.reference}`, [
        { account: ACCOUNTS.depositsHeld(b.id), direction: "DEBIT", amount: r.amount },
        { account: ACCOUNTS.ownerCash(b.organizationId), direction: "CREDIT", amount: r.amount },
      ], b.id);
    }
    await event(tx, b.id, "cash_deposit_returned", actorId, { amount });
    await audit({ actorId, action: "deposit.returned_in_cash", targetType: "booking", targetId: b.id, change: { amount } }, tx);
    await notifyRenter(tx, b.renterId, `cash-deposit:${due[0]!.id}`, `Your deposit for ${b.reference} was returned`,
      `The owner recorded that they gave you Rs ${(amount / 100).toLocaleString("en-US")} in cash for ${b.reference}. If you did not receive it, call the owner from your booking page.`);
    await maybeComplete(tx, b.id, now);
  });
}

/** Renter's disagreement with a checklist (before or after they sign for it). The checklist itself never changes. */
export async function addRenterNote(bookingId: string, renterId: string, unitId: string, stage: "PICKUP" | "RETURN", note: string) {
  const ins = await prisma.inspection.findUnique({ where: { bookingId_unitId_stage: { bookingId, unitId, stage } }, include: { booking: true } });
  if (!ins || ins.booking.renterId !== renterId) throw new AppError("NOT_FOUND", "Not found");
  if (ins.renterNote) throw conflict("You already added a note to this checklist");
  await prisma.$transaction([
    prisma.inspection.update({ where: { id: ins.id }, data: { renterNote: note } }),
    prisma.bookingEvent.create({ data: { bookingId, type: "renter_note", actorId: renterId, data: { unitId, stage } } }),
  ]);
}

// ======================= Returns =======================

/**
 * Units come back, possibly some at a time (U12). Each returned unit closes on its own; damaged or missing
 * ones are quarantined. When nothing is left out, the booking moves to INSPECTION with a claim deadline.
 */
export async function recordReturn(bookingId: string, actorId: string, input: { units: UnitCheckInput[] }, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.status !== "ACTIVE") throw conflict("Only items that are out can be returned");
    const out = await bookingUnits(tx, b.id, ["OUT"]);
    const ids = input.units.map((u) => u.unitId);
    if (new Set(ids).size !== ids.length || ids.some((id) => !out.has(id))) {
      throw new AppError("VALIDATION_FAILED", "Some units aren't out on this order", { units: ["Choose units that are still out"] });
    }
    const expected = new Map(ids.map((id) => [id, out.get(id)![0]!.unit.listing.accessories.length]));
    await writeInspections(tx, b, "RETURN", input.units, expected, actorId);

    for (const u of input.units) {
      const rows = out.get(u.unitId)!;
      // Early return frees the rest of the window after the turnaround buffer; a late return keeps its window.
      const cut = new Date(now.getTime() + rows[0]!.unit.listing.turnaroundMinutes * MIN);
      for (const a of rows) {
        if (a.occupiedFrom >= cut) {
          await tx.allocation.update({ where: { id: a.id }, data: { state: "RELEASED", returnedAt: now, version: { increment: 1 } } });
        } else {
          await tx.allocation.update({
            where: { id: a.id },
            data: { state: "RETURNED", returnedAt: now, occupiedUntil: a.occupiedUntil > cut ? cut : a.occupiedUntil, version: { increment: 1 } },
          });
        }
      }
      if (u.condition !== "OK") {
        await tx.unit.update({ where: { id: u.unitId }, data: { status: "MAINTENANCE", notes: `Quarantined after ${b.reference}: ${u.condition.toLowerCase()}`, version: { increment: 1 } } });
        await audit({ actorId, action: "unit.quarantined", targetType: "unit", targetId: u.unitId, reason: u.condition }, tx);
      }
    }
    const remaining = [...out.keys()].filter((id) => !ids.includes(id));
    await event(tx, b.id, remaining.length ? "partial_return" : "returned", actorId, { returned: ids.length, outstanding: remaining.length });
    if (!remaining.length) {
      await tx.booking.update({
        where: { id: b.id },
        data: { status: "INSPECTION", returnedAt: now, claimDeadline: new Date(now.getTime() + CUSTODY_RULES.claimWindowHours * HOUR), version: { increment: 1 } },
      });
      await notifyRenter(tx, b.renterId, `returned:${b.id}`, `${b.reference} returned`,
        `Everything on ${b.reference} is back. The owner has ${CUSTODY_RULES.claimWindowHours} hours to inspect it; then your deposit is released.`);
    }
    return { outstanding: remaining.length };
  });
}

// ======================= Settlement =======================

/** Deposit still held for a booking: paid deposit minus refunds that are not failed. */
async function depositBalance(tx: Tx, bookingId: string) {
  // An abandoned online payment may have arrived and been refunded on a pay-on-pickup booking: it isn't the deposit.
  const { paymentMethod } = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { paymentMethod: true } });
  const dep = await tx.payment.findFirst({
    where: { bookingId, purpose: "DEPOSIT", status: "SUCCEEDED", provider: paymentMethod === "ON_PICKUP" ? provider.CASH : { not: provider.CASH } },
    include: { refunds: true },
  });
  if (!dep) return { payment: null, balance: 0 };
  const out = dep.refunds.filter((r) => r.status !== "FAILED").reduce((s, r) => s + r.amount, 0);
  return { payment: dep, balance: dep.amount - out };
}

async function refundDeposit(tx: Tx, bookingId: string, amount: number, key: string) {
  if (amount <= 0) return null;
  const { payment, balance } = await depositBalance(tx, bookingId);
  if (!payment || amount > balance) throw new Error(`deposit refund ${amount} exceeds balance ${balance}`);
  const r = await tx.refund.upsert({
    where: { idempotencyKey: key },
    update: {},
    create: { bookingId, paymentId: payment.id, amount, reason: "deposit_release", idempotencyKey: key },
  });
  return r.id;
}

/** SETTLING → COMPLETED once every refund for the booking has gone through. Idempotent. */
export async function maybeComplete(tx: Tx, bookingId: string, now = new Date()) {
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
  if (b.status !== "SETTLING") return false;
  const open = await tx.refund.count({ where: { bookingId, status: { not: "SUCCEEDED" } } });
  if (open) return false;
  await tx.booking.update({ where: { id: bookingId }, data: { status: "COMPLETED", completedAt: now, version: { increment: 1 } } });
  await event(tx, bookingId, "completed");
  await notifyRenter(tx, b.renterId, `completed:${bookingId}`, `${b.reference} is complete`,
    `Thanks for renting with RentSathi. Your receipt for ${b.reference} is on the booking page, and you can now leave a review.`);
  return true;
}

/** INSPECTION → SETTLING with the whole deposit released: clean return, or the claim window ran out. */
export async function settleClean(bookingId: string, actorId: string | null, now = new Date()) {
  const refunds: string[] = [];
  await prisma.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.status !== "INSPECTION") throw conflict("Only a booking under inspection can be cleared");
    const { balance } = await depositBalance(tx, b.id);
    const id = await refundDeposit(tx, b.id, balance, `deposit:${b.id}:release`);
    if (id) refunds.push(id);
    await tx.booking.update({ where: { id: b.id }, data: { status: "SETTLING", version: { increment: 1 } } });
    await event(tx, b.id, actorId ? "inspection_cleared" : "claim_window_closed", actorId, { depositReleased: balance });
    await maybeComplete(tx, b.id, now);
  });
  await runRefunds(refunds);
}

// ======================= Claims and disputes =======================

/**
 * Owner raises an evidence-backed claim during the inspection window (U13). The covered part of the
 * deposit is held back and the rest is returned at once. Anything above the deposit is recorded, never deducted.
 */
export async function openClaim(bookingId: string, actorId: string, input: { unitIds: string[]; amount: number; reason: string; evidenceIds: string[] }, now = new Date()) {
  const refunds: string[] = [];
  const dispute = await prisma.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.status !== "INSPECTION") throw conflict("Claims can only be raised while the return is under inspection");
    if (b.claimDeadline && b.claimDeadline <= now) throw conflict("The claim window has closed");
    // Before and after: each claimed unit needs pickup and return checklists, both with photos.
    const ins = await tx.inspection.findMany({ where: { bookingId: b.id, unitId: { in: input.unitIds } }, include: { _count: { select: { evidence: true } } } });
    for (const u of input.unitIds) {
      const before = ins.find((i) => i.unitId === u && i.stage === "PICKUP");
      const after = ins.find((i) => i.unitId === u && i.stage === "RETURN");
      if (!before?._count.evidence || !after?._count.evidence) {
        throw new AppError("VALIDATION_FAILED", "A claim needs pickup and return photos of each unit", { unitIds: ["Choose units with pickup and return photos"] });
      }
    }
    if (input.evidenceIds.length) {
      const extra = await tx.evidence.findMany({ where: { id: { in: input.evidenceIds } } });
      if (extra.length !== input.evidenceIds.length || extra.some((e) => e.bookingId !== b.id || e.uploaderRole !== "OWNER" || e.disputeId || e.inspectionId)) {
        throw new AppError("VALIDATION_FAILED", "Some photos can't be used", { evidenceIds: ["Upload new photos for this claim"] });
      }
    }
    const { balance } = await depositBalance(tx, b.id);
    const held = Math.min(input.amount, balance);
    const d = await tx.dispute.create({
      data: {
        bookingId: b.id, openedById: actorId, reason: input.reason, unitIds: input.unitIds, requestedAmount: input.amount,
        heldAmount: held, excessAmount: input.amount - held,
        responseDeadline: new Date(now.getTime() + CUSTODY_RULES.disputeResponseHours * HOUR),
      },
    });
    if (input.evidenceIds.length) await tx.evidence.updateMany({ where: { id: { in: input.evidenceIds } }, data: { disputeId: d.id } });
    const id = await refundDeposit(tx, b.id, balance - held, `deposit:${d.id}:initial`);
    if (id) refunds.push(id);
    await tx.booking.update({ where: { id: b.id }, data: { status: "DISPUTED", version: { increment: 1 } } });
    await event(tx, b.id, "claim_opened", actorId, { requested: input.amount, held, returnedNow: balance - held });
    await audit({ actorId, action: "dispute.opened", targetType: "dispute", targetId: d.id, change: { requested: input.amount, held } }, tx);
    await notifyRenter(tx, b.renterId, `claim:${d.id}`, `Claim on ${b.reference}`,
      `The owner claims Rs ${input.amount / 100} for: ${input.reason}. Rs ${held / 100} of your deposit is held while you respond; the rest is on its way back. You can accept or reply on the booking page.`);
    return d;
  });
  await runRefunds(refunds);
  return dispute;
}

/** A message from either side. The renter may accept the claim, which settles it at the held amount. */
export async function respond(disputeId: string, userId: string, role: "RENTER" | "OWNER", message: string, accept: boolean, now = new Date()) {
  const d = await prisma.dispute.findUniqueOrThrow({ where: { id: disputeId } });
  if (d.status !== "OPEN") throw conflict("This claim is already decided");
  if (accept && role !== "RENTER") throw new AppError("FORBIDDEN", "Only the renter can accept a claim");
  await prisma.disputeResponse.create({ data: { disputeId, authorId: userId, role, message, accepts: accept } });
  await prisma.bookingEvent.create({ data: { bookingId: d.bookingId, type: "dispute_response", actorId: userId, data: { role, accept } } });
  if (accept) return resolve(disputeId, d.heldAmount, userId, "AGREED", "Renter accepted the claim", now);
  return null;
}

/**
 * Closes a claim with an itemized decision: the award goes to the owner from the held deposit,
 * the rest returns to the renter. Owners can't decide their own claims (admin or renter agreement only).
 */
export async function resolve(disputeId: string, awardedAmount: number, decidedById: string, resolution: "AGREED" | "DECIDED", reason: string, now = new Date()) {
  const refunds: string[] = [];
  await prisma.$transaction(async (tx) => {
    const d0 = await tx.dispute.findUniqueOrThrow({ where: { id: disputeId } });
    const b = await lockBooking(tx, d0.bookingId);
    const d = await tx.dispute.findUniqueOrThrow({ where: { id: disputeId } });
    if (d.status !== "OPEN") throw conflict("This claim is already decided");
    if (awardedAmount > d.heldAmount) {
      throw new AppError("VALIDATION_FAILED", "The award can't exceed the deposit held", { awardedAmount: [`At most Rs ${d.heldAmount / 100}`] });
    }
    const n = await tx.dispute.updateMany({
      where: { id: d.id, version: d.version, status: "OPEN" },
      data: { status: "RESOLVED", awardedAmount, resolution, decidedById, decisionReason: reason, resolvedAt: now, version: { increment: 1 } },
    });
    if (!n.count) throw conflict("This claim changed. Reload and try again.");
    await post(tx, `dispute-award:${d.id}`, `Damage award for ${b.reference}`, [
      { account: ACCOUNTS.depositsHeld(b.id), direction: "DEBIT", amount: awardedAmount },
      { account: ACCOUNTS.ownerPayable(b.organizationId), direction: "CREDIT", amount: awardedAmount },
    ], b.id);
    // The supplier already holds a cash deposit, so the award is settled on the spot, not paid out.
    if (b.paymentMethod === "ON_PICKUP") {
      await post(tx, `cash-settled:${d.id}`, `Award kept from the cash deposit for ${b.reference}`, [
        { account: ACCOUNTS.ownerPayable(b.organizationId), direction: "DEBIT", amount: awardedAmount },
        { account: ACCOUNTS.ownerCash(b.organizationId), direction: "CREDIT", amount: awardedAmount },
      ], b.id);
    }
    const id = await refundDeposit(tx, b.id, d.heldAmount - awardedAmount, `deposit:${d.id}:final`);
    if (id) refunds.push(id);
    const stillOpen = await tx.dispute.count({ where: { bookingId: b.id, status: "OPEN" } });
    if (!stillOpen && b.status === "DISPUTED") {
      await tx.booking.update({ where: { id: b.id }, data: { status: "SETTLING", version: { increment: 1 } } });
    }
    await event(tx, b.id, "claim_resolved", decidedById, { awarded: awardedAmount, returned: d.heldAmount - awardedAmount, resolution });
    await audit({ actorId: decidedById, action: "dispute.resolved", targetType: "dispute", targetId: d.id, reason, change: { awardedAmount, resolution } }, tx);
    await notifyRenter(tx, b.renterId, `claim-resolved:${d.id}`, `Claim on ${b.reference} decided`,
      `Decision: Rs ${awardedAmount / 100} goes to the owner and Rs ${(d.heldAmount - awardedAmount) / 100} returns to you. Reason: ${reason}`);
    await maybeComplete(tx, b.id, now);
  });
  await runRefunds(refunds);
}

// ======================= Extensions =======================

const EXTENDABLE = ["CONFIRMED", "READY", "ACTIVE"];

async function priceExtension(tx: Tx, b: Booking, newEnd: Date) {
  if (!EXTENDABLE.includes(b.status)) throw conflict("This booking can't be extended");
  if (b.returnMethod === "COLLECTION") throw conflict("Your items are being collected at a set time. Ask the owner to move the collection instead.");
  if (newEnd <= b.endAt) throw new AppError("VALIDATION_FAILED", "Choose a later return time", { newEnd: ["Must be after the current return time"] });
  const minutes = (newEnd.getTime() - b.startAt.getTime()) / MIN;
  if (minutes > 30 * 1440) throw new AppError("VALIDATION_FAILED", "A rental lasts at most 30 days", { newEnd: ["At most 30 days in total"] });
  const quote = await tx.quote.findUniqueOrThrow({ where: { id: b.quoteId } });
  const lines = await tx.bookingLine.findMany({ where: { bookingId: b.id }, include: { listing: true } });
  let newRent = 0;
  for (const l of lines) {
    const q = quoteItem(l.listing, minutes, l.quantity);
    if (!q) throw conflict(`“${l.title}” has no rate for this duration`);
    newRent += q.rent;
  }
  const rentDelta = Math.max(0, newRent - b.rent);
  const discountDelta = Math.min(rentDelta, Math.max(0, applyBps(newRent, quote.discountBps) - b.discount));
  return { rentDelta, discountDelta, amount: rentDelta - discountDelta };
}

export async function previewExtension(bookingId: string, newEnd: Date) {
  return prisma.$transaction(async (tx) => {
    const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
    const p = await priceExtension(tx, b, newEnd);
    return { newEnd: newEnd.toISOString(), oldEnd: b.endAt.toISOString(), ...p };
  });
}

/**
 * Holds the extra time on every unit still with the renter, then asks for payment.
 * Any overlap with another booking rejects the whole extension and keeps the original end (U11).
 */
export async function requestExtension(bookingId: string, renterId: string, newEnd: Date, now = new Date()) {
  try {
    return await prisma.$transaction(async (tx) => {
      const b = await lockBooking(tx, bookingId);
      if (b.renterId !== renterId) throw new AppError("NOT_FOUND", "Not found");
      await expireExtensionHolds(tx, now);
      if (await tx.extension.count({ where: { bookingId: b.id, status: "HELD" } })) throw conflict("You already have an extension waiting for payment");
      const p = await priceExtension(tx, b, newEnd);
      const ext = await tx.extension.create({
        data: { bookingId: b.id, oldEnd: b.endAt, newEnd, ...p, holdExpiresAt: new Date(now.getTime() + CUSTODY_RULES.extensionHoldMinutes * MIN) },
      });
      const units = await bookingUnits(tx, b.id, ["RESERVED", "OUT"]);
      if (!units.size) throw conflict("Nothing is left to extend");
      await tx.$queryRaw`SELECT id FROM units WHERE id IN (${Prisma.join([...units.keys()].map((u) => Prisma.sql`${u}::uuid`))}) ORDER BY id FOR UPDATE`;
      for (const [unitId, rows] of units) {
        const last = rows.reduce((a, r) => (r.occupiedUntil > a.occupiedUntil ? r : a));
        const until = new Date(newEnd.getTime() + last.unit.listing.turnaroundMinutes * MIN);
        if (until <= last.occupiedUntil) continue;
        await tx.allocation.create({
          data: {
            organizationId: b.organizationId, unitId, state: "HELD", occupiedFrom: last.occupiedUntil, occupiedUntil: until,
            bookingId: b.id, bookingLineId: last.bookingLineId, extensionId: ext.id, createdById: renterId,
          },
        });
      }
      await event(tx, b.id, "extension_held", renterId, { newEnd: newEnd.toISOString(), amount: p.amount });
      if (p.amount === 0) {
        await applyExtension(tx, ext.id, now);
        return { extensionId: ext.id, amount: 0, checkoutUrl: null, status: "PAID" as const };
      }
      const sessionId = provider.newSessionId();
      await tx.payment.create({ data: { bookingId: b.id, purpose: "RENTAL", amount: p.amount, provider: provider.PROVIDER, sessionId, extensionId: ext.id } });
      return { extensionId: ext.id, amount: p.amount, checkoutUrl: provider.checkoutUrl(sessionId), status: "HELD" as const, holdExpiresAt: ext.holdExpiresAt };
    }, { timeout: 20_000 });
  } catch (e) {
    if (isOverlapError(e)) throw conflict("The items are booked by someone else after your current return time, so this extension isn't possible. Your original return time stays.");
    throw e;
  }
}

/** Paid: the held time joins the rental, the end moves and the money is booked to the owner. */
async function applyExtension(tx: Tx, extensionId: string, now: Date) {
  const ext = await tx.extension.findUniqueOrThrow({ where: { id: extensionId } });
  const b = await tx.booking.findUniqueOrThrow({ where: { id: ext.bookingId } });
  await tx.extension.update({ where: { id: ext.id }, data: { status: "PAID" } });
  await tx.allocation.updateMany({ where: { extensionId: ext.id, state: "HELD" }, data: { state: b.status === "ACTIVE" ? "OUT" : "RESERVED", handedOverAt: b.status === "ACTIVE" ? now : null } });
  await tx.booking.update({
    where: { id: b.id },
    data: {
      endAt: ext.newEnd, rent: { increment: ext.rentDelta }, discount: { increment: ext.discountDelta },
      total: { increment: ext.amount }, totalDue: { increment: ext.amount }, version: { increment: 1 },
    },
  });
  await event(tx, b.id, "extended", null, { oldEnd: ext.oldEnd.toISOString(), newEnd: ext.newEnd.toISOString(), amount: ext.amount });
}

/** Called by the payment webhook for an extension session. Returns the event result text. */
export async function applyExtensionPayment(tx: Tx, sessionId: string, extensionId: string, amount: number, now: Date, refundIds: string[]) {
  const ext = await tx.extension.findUniqueOrThrow({ where: { id: extensionId } });
  const b = await tx.booking.findUniqueOrThrow({ where: { id: ext.bookingId } });
  await tx.payment.updateMany({ where: { sessionId }, data: { status: "SUCCEEDED" } });
  if (ext.status === "HELD" && ext.holdExpiresAt > now && EXTENDABLE.includes(b.status)) {
    await post(tx, `payment:${sessionId}`, `Extension of ${b.reference}`, [
      { account: ACCOUNTS.providerClearing, direction: "DEBIT", amount },
      { account: ACCOUNTS.ownerPayable(b.organizationId), direction: "CREDIT", amount },
    ], b.id);
    await applyExtension(tx, ext.id, now);
    await notifyRenter(tx, b.renterId, `extended:${ext.id}`, `${b.reference} extended`, `Your new return time is ${pkDateTime(ext.newEnd)}.`);
    return "applied: extension paid";
  }
  // Too late: the extra time was already released. Refund once; the original end stands.
  if (ext.status === "HELD") await expireExtension(tx, ext.id);
  await post(tx, `payment:${sessionId}`, `Late extension payment for ${b.reference}`, [
    { account: ACCOUNTS.providerClearing, direction: "DEBIT", amount },
    { account: ACCOUNTS.refundsDue(b.id), direction: "CREDIT", amount },
  ], b.id);
  const payment = await tx.payment.findFirstOrThrow({ where: { sessionId } });
  const r = await tx.refund.upsert({
    where: { idempotencyKey: `late:${payment.id}` },
    update: {},
    create: { bookingId: b.id, paymentId: payment.id, amount, reason: "late_payment", idempotencyKey: `late:${payment.id}` },
  });
  refundIds.push(r.id);
  await event(tx, b.id, "late_payment_refund", null, { extensionId: ext.id });
  return "applied: late extension payment refunded";
}

async function expireExtension(tx: Tx, id: string) {
  const n = await tx.extension.updateMany({ where: { id, status: "HELD" }, data: { status: "EXPIRED" } });
  if (!n.count) return false;
  await tx.allocation.updateMany({ where: { extensionId: id, state: "HELD" }, data: { state: "RELEASED", version: { increment: 1 } } });
  await tx.payment.updateMany({ where: { extensionId: id, status: { in: ["PENDING", "FAILED"] } }, data: { status: "VOIDED" } });
  return true;
}

export async function expireExtensionHolds(tx: Tx, now = new Date()) {
  const stale = await tx.extension.findMany({ where: { status: "HELD", holdExpiresAt: { lte: now } }, select: { id: true, bookingId: true }, take: 200 });
  for (const e of stale) if (await expireExtension(tx, e.id)) await event(tx, e.bookingId, "extension_expired");
  return stale.length;
}

// ======================= Scheduled checks =======================

/** Reminders before the due time, overdue escalation and closing claim windows. Safe to run repeatedly. */
export async function custodyTick(now = new Date()) {
  const soon = await prisma.booking.findMany({
    where: { status: "ACTIVE", endAt: { gt: now, lte: new Date(now.getTime() + CUSTODY_RULES.dueReminderHours * HOUR) } },
    select: { id: true, renterId: true, reference: true, endAt: true },
  });
  for (const b of soon) {
    await prisma.$transaction((tx) => notifyRenter(tx, b.renterId, `due-reminder:${b.id}:${b.endAt.toISOString()}`, `${b.reference} is due soon`,
      `Please return ${b.reference} by ${pkDateTime(b.endAt)}, or extend it from the booking page.`));
  }
  const overdue = await prisma.booking.findMany({ where: { status: "ACTIVE", endAt: { lte: now } }, select: { id: true, renterId: true, reference: true, endAt: true } });
  for (const b of overdue) {
    await prisma.$transaction(async (tx) => {
      const key = `overdue:${b.id}:${b.endAt.toISOString()}`;
      if (await tx.outbox.findUnique({ where: { dedupeKey: `support-${key}` } })) return;
      await notifyRenter(tx, b.renterId, key, `${b.reference} is overdue`, `${b.reference} was due back at ${pkDateTime(b.endAt)}. Please return it or contact the owner.`);
      await tx.outbox.create({ data: { topic: "support.alert", dedupeKey: `support-${key}`, payload: { bookingId: b.id, reference: b.reference, kind: "overdue" } } });
      await event(tx, b.id, "overdue");
    });
  }
  const closing = await prisma.booking.findMany({ where: { status: "INSPECTION", claimDeadline: { lte: now } }, select: { id: true } });
  for (const b of closing) await settleClean(b.id, null, now).catch((err) => logger.error({ err, id: b.id }, "settle failed"));
  const ext = await prisma.$transaction((tx) => expireExtensionHolds(tx, now));
  return { reminders: soon.length, overdue: overdue.length, settled: closing.length, extensionsExpired: ext };
}
