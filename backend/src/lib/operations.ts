// Owner metrics and statements, payouts, reconciliation and delivery tasks (phase 4b).
// Money figures come from the ledger only, so the dashboard, the statement and the CSV always agree (U18).
import { Prisma, type Booking } from "@prisma/client";
import { prisma } from "./db";
import { AppError } from "./errors";
import { audit } from "./audit";
import { ACCOUNTS, post } from "./ledger";
import * as provider from "./payments";
import { logger } from "./logger";
import { isOverlapError } from "./availability";

type Tx = Prisma.TransactionClient;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PK = 5 * HOUR;
export const pkDay = (d: Date) => new Date(d.getTime() + PK).toISOString().slice(0, 10);
const pkMidnight = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - PK);

// ======================= Statements =======================

export type StatementLine = {
  at: Date; reference: string | null; bookingId: string | null;
  type: "RENTAL" | "FEES" | "EXTENSION" | "DAMAGE_AWARD" | "REFUND" | "PAYOUT" | "CASH" | "ADJUSTMENT" | "COMMISSION" | "COMMISSION_PAID";
  description: string; amount: number;
};
export type DepositLine = { at: Date; reference: string; type: "RECEIVED" | "RETURNED" | "AWARDED"; amount: number };

type Row = { tx_id: string; event_key: string; description: string; booking_id: string | null; created_at: Date; direction: "DEBIT" | "CREDIT"; amount: number; account: string };

/**
 * Every ledger entry on the owner's account in the period, itemized. Earnings exclude deposits (they belong to
 * renters until awarded); deposits are listed separately for information. Branch staff see their branches only,
 * and org-level payouts only appear without a branch filter.
 */
export async function statement(organizationId: string, branchIds: string[] | null, from: Date, to: Date) {
  const owner = ACCOUNTS.ownerPayable(organizationId);
  const fee = ACCOUNTS.commissionDue(organizationId);
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT t.id AS tx_id, t.event_key, t.description, t.booking_id, t.created_at, e.direction, e.amount, e.account
    FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id
    LEFT JOIN bookings b ON b.id = t.booking_id
    WHERE t.created_at >= ${from} AND t.created_at < ${to}
      AND (e.account = ${owner} OR e.account = ${fee} OR (e.account LIKE 'liability:deposits_held:%' AND b.organization_id = ${organizationId}::uuid))
      ${branchIds ? Prisma.sql`AND b.branch_id IN (${Prisma.join(branchIds.map((b) => Prisma.sql`${b}::uuid`))})` : Prisma.empty}
    ORDER BY t.created_at, t.id`;
  const bookingIds = [...new Set(rows.map((r) => r.booking_id).filter((x): x is string => !!x))];
  const bookings = new Map((await prisma.booking.findMany({
    where: { id: { in: bookingIds } },
    select: { id: true, reference: true, deliveryFee: true, collectionFee: true },
  })).map((b) => [b.id, b]));
  const refunds = new Map((await prisma.refund.findMany({
    where: { id: { in: rows.filter((r) => r.event_key.startsWith("refund:")).map((r) => r.event_key.slice(7)) } },
    select: { id: true, reason: true, payment: { select: { purpose: true, extensionId: true } } },
  })).map((r) => [r.id, r]));

  const lines: StatementLine[] = [];
  const deposits: DepositLine[] = [];
  for (const r of rows) {
    const b = r.booking_id ? bookings.get(r.booking_id) : undefined;
    const signed = r.direction === "CREDIT" ? r.amount : -r.amount;
    const base = { at: r.created_at, reference: b?.reference ?? null, bookingId: r.booking_id };
    if (r.account === fee) {
      // Commission is a cost to the owner when charged; paying it in is money out, not a cost.
      lines.push({ ...base, type: r.direction === "DEBIT" ? "COMMISSION" : "COMMISSION_PAID", description: r.description, amount: -r.amount });
      continue;
    }
    if (r.account !== owner) {
      // Deposit movements: informational, never earnings.
      if (!b) continue;
      const kind = r.event_key.startsWith("payment:") ? "RECEIVED" : r.event_key.startsWith("dispute-award:") ? "AWARDED" : "RETURNED";
      deposits.push({ at: r.created_at, reference: b.reference, type: kind, amount: r.amount });
      continue;
    }
    if (r.event_key.startsWith("payout:")) lines.push({ ...base, type: "PAYOUT", description: r.description, amount: signed });
    // Rent or an award the supplier already has in cash: money received, like a payout, not a cost.
    else if (r.event_key.startsWith("cash-settled:")) lines.push({ ...base, type: "CASH", description: r.description, amount: signed });
    else if (r.event_key.startsWith("dispute-award:")) lines.push({ ...base, type: "DAMAGE_AWARD", description: r.description, amount: signed });
    else if (r.event_key.startsWith("refund:")) {
      const ref = refunds.get(r.event_key.slice(7));
      lines.push({ ...base, type: "REFUND", description: `${r.description}${ref ? ` (${ref.reason.replace(/_/g, " ")})` : ""}`, amount: signed });
    } else if (r.event_key.startsWith("payment:") && r.description.startsWith("Extension")) {
      lines.push({ ...base, type: "EXTENSION", description: r.description, amount: signed });
    } else if (r.event_key.startsWith("payment:") && b) {
      // Split the booking payment into rent and van fees so fees are shown separately.
      const fees = Math.min(signed, b.deliveryFee + b.collectionFee);
      lines.push({ ...base, type: "RENTAL", description: r.description, amount: signed - fees });
      if (fees) lines.push({ ...base, type: "FEES", description: `Delivery and collection fees for ${b.reference}`, amount: fees });
    } else lines.push({ ...base, type: "ADJUSTMENT", description: r.description, amount: signed });
  }

  const sum = (types: StatementLine["type"][]) => lines.filter((l) => types.includes(l.type)).reduce((s, l) => s + l.amount, 0);
  const totals = {
    rental: sum(["RENTAL"]),
    fees: sum(["FEES"]),
    extensions: sum(["EXTENSION"]),
    damageAwards: sum(["DAMAGE_AWARD"]),
    refunds: sum(["REFUND"]),
    adjustments: sum(["ADJUSTMENT"]),
    payouts: sum(["PAYOUT"]),
    cash: sum(["CASH"]),
    commission: sum(["COMMISSION"]),
    commissionPaid: sum(["COMMISSION_PAID"]),
    /** Net earnings in the period: everything except payouts, cash already received and deposits. */
    earnings: sum(["RENTAL", "FEES", "EXTENSION", "DAMAGE_AWARD", "REFUND", "ADJUSTMENT", "COMMISSION"]),
    depositsReceived: deposits.filter((d) => d.type === "RECEIVED").reduce((s, d) => s + d.amount, 0),
    depositsReturned: deposits.filter((d) => d.type === "RETURNED").reduce((s, d) => s + d.amount, 0),
  };
  return { lines, deposits, totals };
}

const csvCell = (v: string | number | null) => {
  const s = v === null ? "" : String(v);
  // Neutralize spreadsheet formulas and quote everything.
  const safe = /^[=+\-@\t\r]/.test(s) && typeof v === "string" ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};
const rs = (paisa: number) => (paisa / 100).toFixed(2);

/** The same lines and totals as the screen, as CSV (amounts in rupees). */
export function statementCsv(s: Awaited<ReturnType<typeof statement>>, meta: { organization: string; from: Date; to: Date }) {
  const out: (string | number | null)[][] = [
    ["RentSathi statement", meta.organization], ["From", meta.from.toISOString()], ["To", meta.to.toISOString()], [],
    ["Date (UTC)", "Reference", "Type", "Description", "Amount (PKR)"],
    ...s.lines.map((l) => [l.at.toISOString(), l.reference, l.type, l.description, rs(l.amount)]),
    [],
    ["Rental", "", "", "", rs(s.totals.rental)],
    ["Fees", "", "", "", rs(s.totals.fees)],
    ["Extensions", "", "", "", rs(s.totals.extensions)],
    ["Damage awards", "", "", "", rs(s.totals.damageAwards)],
    ["Refunds", "", "", "", rs(s.totals.refunds)],
    ["Adjustments", "", "", "", rs(s.totals.adjustments)],
    ["RentSathi commission", "", "", "", rs(s.totals.commission)],
    ["Net earnings", "", "", "", rs(s.totals.earnings)],
    ["Payouts", "", "", "", rs(s.totals.payouts)],
    ["Received in cash", "", "", "", rs(s.totals.cash)],
    ["Commission paid to RentSathi", "", "", "", rs(s.totals.commissionPaid)],
    [],
    ["Deposits (held for renters, not earnings)"],
    ["Date (UTC)", "Reference", "Movement", "", "Amount (PKR)"],
    ...s.deposits.map((d) => [d.at.toISOString(), d.reference, d.type, "", rs(d.amount)]),
  ];
  return out.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

// ======================= Payouts =======================

type Owed = { booking_id: string; owed: bigint };

/** Completed bookings with no open dispute and no payout yet, with what the owner is owed for each. */
export async function eligibleForPayout(organizationId: string, tx: Tx | typeof prisma = prisma) {
  const candidates = await tx.booking.findMany({
    where: { organizationId, status: "COMPLETED", payoutItem: null, disputes: { none: { status: "OPEN" } } },
    select: { id: true, reference: true, completedAt: true },
  });
  if (!candidates.length) return { items: [] as { bookingId: string; reference: string; amount: number }[], total: 0 };
  const owed = await tx.$queryRaw<Owed[]>`
    SELECT t.booking_id, SUM(CASE WHEN e.direction = 'CREDIT' THEN e.amount ELSE -e.amount END) AS owed
    FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id
    WHERE e.account = ${ACCOUNTS.ownerPayable(organizationId)}
      AND t.booking_id IN (${Prisma.join(candidates.map((c) => Prisma.sql`${c.id}::uuid`))})
    GROUP BY t.booking_id`;
  const items = candidates
    .map((c) => ({ bookingId: c.id, reference: c.reference, amount: Number(owed.find((o) => o.booking_id === c.id)?.owed ?? 0) }))
    .filter((i) => i.amount > 0);
  return { items, total: items.reduce((s, i) => s + i.amount, 0) };
}

/**
 * Finance releases what is eligible. One payout per call, serialized per organization; a booking can only
 * ever be in one payout (unique). Finance can't release money to an organization they belong to.
 */
export async function createPayout(organizationId: string, actorId: string) {
  const member = await prisma.membership.findUnique({ where: { userId_organizationId: { userId: actorId, organizationId } } });
  if (member) throw new AppError("FORBIDDEN", "You can't release a payout to an organization you belong to");
  const account = await prisma.payoutAccount.findUnique({ where: { organizationId } });
  if (!account) throw new AppError("CONFLICT", "This owner hasn't added payout details yet");
  const org = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (!org) throw new AppError("NOT_FOUND", "Not found");

  const payout = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payout:${organizationId}`}))`;
    const { items, total } = await eligibleForPayout(organizationId, tx);
    if (!total) throw new AppError("CONFLICT", "Nothing is eligible for payout yet");
    const p = await tx.payout.create({
      data: { organizationId, amount: total, accountLast4: account.last4, createdById: actorId, items: { create: items.map((i) => ({ bookingId: i.bookingId, amount: i.amount })) } },
    });
    await audit({ actorId, action: "payout.created", targetType: "organization", targetId: organizationId, change: { payoutId: p.id, amount: total, bookings: items.length } }, tx);
    return p;
  });
  return sendPayout(payout.id);
}

/** Calls the provider after commit, then books the payout. Safe to call again for a pending payout. */
export async function sendPayout(id: string) {
  const p = await prisma.payout.findUniqueOrThrow({ where: { id } });
  if (p.status !== "PENDING") return p;
  try {
    const { providerRef } = await provider.payout(`payout:${p.id}`, p.amount);
    return await prisma.$transaction(async (tx) => {
      // Two retries at once: the first to lock the row posts it, the other sees it already PAID.
      await tx.$queryRaw`SELECT id FROM payouts WHERE id = ${p.id}::uuid FOR UPDATE`;
      const current = await tx.payout.findUniqueOrThrow({ where: { id: p.id } });
      if (current.status !== "PENDING") return current;
      await post(tx, `payout:${p.id}`, `Payout to account ••${p.accountLast4}`, [
        { account: ACCOUNTS.ownerPayable(p.organizationId), direction: "DEBIT", amount: p.amount },
        { account: ACCOUNTS.providerClearing, direction: "CREDIT", amount: p.amount },
      ]);
      return tx.payout.update({ where: { id: p.id }, data: { status: "PAID", providerRef } });
    });
  } catch (err) {
    logger.error({ err, id }, "payout failed");
    await prisma.outbox.upsert({ where: { dedupeKey: `finance-alert:payout:${id}` }, update: {}, create: { topic: "finance.alert", dedupeKey: `finance-alert:payout:${id}`, payload: { payoutId: id } } });
    throw new AppError("INTERNAL", "The payout could not be sent. Finance has been alerted.");
  }
}

// ======================= Metrics =======================

type Overlap = { hours: number | null };

/**
 * Overview figures for a scope. Utilization = booked unit-hours / rentable unit-hours in the period,
 * with repairs, blocks and closed days removed from both; N/A (null) when nothing is rentable.
 */
export async function metrics(organizationId: string, branchIds: string[], from: Date, to: Date, now = new Date()) {
  const branchFilter = { organizationId, branchId: { in: branchIds } };
  const today = pkDay(now);
  const dayStart = pkMidnight(today);
  const dayEnd = new Date(dayStart.getTime() + DAY);
  const [pickupsToday, returnsToday, overdue, units] = await Promise.all([
    prisma.booking.count({ where: { ...branchFilter, status: { in: ["CONFIRMED", "READY"] }, startAt: { gte: dayStart, lt: dayEnd } } }),
    prisma.booking.count({ where: { ...branchFilter, status: "ACTIVE", endAt: { gte: dayStart, lt: dayEnd } } }),
    prisma.booking.count({ where: { ...branchFilter, status: "ACTIVE", endAt: { lt: now } } }),
    prisma.unit.findMany({ where: { organizationId, status: { not: "RETIRED" }, listing: { branchId: { in: branchIds } } }, select: { id: true, status: true, listing: { select: { branchId: true } } } }),
  ]);
  const unitIds = units.map((u) => u.id);
  const busyNow = unitIds.length
    ? await prisma.allocation.findMany({ where: { unitId: { in: unitIds }, state: { not: "RELEASED" }, occupiedFrom: { lte: now }, occupiedUntil: { gt: now } }, select: { unitId: true } })
    : [];
  const availableNow = units.filter((u) => u.status === "READY" && !busyNow.some((b) => b.unitId === u.id)).length;

  let utilization: number | null = null;
  if (unitIds.length) {
    const ids = Prisma.join(unitIds.map((u) => Prisma.sql`${u}::uuid`));
    const clip = Prisma.sql`EXTRACT(EPOCH FROM (LEAST(occupied_until, ${to}) - GREATEST(occupied_from, ${from}))) / 3600`;
    const [[booked], [down]] = await Promise.all([
      prisma.$queryRaw<Overlap[]>`SELECT SUM(${clip})::float AS hours FROM allocations WHERE unit_id IN (${ids}) AND booking_id IS NOT NULL AND state IN ('RESERVED', 'OUT', 'RETURNED') AND occupied_from < ${to} AND occupied_until > ${from}`,
      prisma.$queryRaw<Overlap[]>`SELECT SUM(${clip})::float AS hours FROM allocations WHERE unit_id IN (${ids}) AND state IN ('MAINTENANCE', 'BLOCKED') AND occupied_from < ${to} AND occupied_until > ${from}`,
    ]);
    // Closed days per branch, counted for each unit at that branch.
    const closures = await prisma.branchClosure.findMany({ where: { branchId: { in: branchIds }, date: { gte: pkDay(from), lte: pkDay(new Date(to.getTime() - 1)) } } });
    const closedHours = closures.reduce((s, c) => {
      const start = Math.max(pkMidnight(c.date).getTime(), from.getTime());
      const end = Math.min(pkMidnight(c.date).getTime() + DAY, to.getTime());
      return s + Math.max(0, end - start) / HOUR * units.filter((u) => u.listing.branchId === c.branchId).length;
    }, 0);
    const capacity = unitIds.length * (to.getTime() - from.getTime()) / HOUR - (down?.hours ?? 0) - closedHours;
    utilization = capacity > 0 ? Math.min(1, (booked?.hours ?? 0) / capacity) : null;
  }

  const branchScoped = branchIds.length !== (await prisma.branch.count({ where: { organizationId } }));
  const s = await statement(organizationId, branchScoped ? branchIds : null, from, to);
  const pending = branchScoped ? null : (await eligibleForPayout(organizationId)).total;
  return {
    today: { pickups: pickupsToday, returns: returnsToday },
    overdue,
    units: { total: units.length, availableNow, inRepair: units.filter((u) => u.status === "MAINTENANCE").length },
    utilization,
    netEarnings: s.totals.earnings,
    pendingPayouts: pending,
  };
}

// ======================= Reconciliation =======================

type Issue = { kind: string; detail: string; ref?: string };

/**
 * Daily check that the provider-facing records and the ledger agree: every succeeded payment, refund and payout
 * is posted, the ledger balances, and nothing is stuck. Writes one row per day and alerts finance on any issue.
 */
export async function reconcile(now = new Date()) {
  const issues: Issue[] = [];
  const missing = async (sql: Prisma.Sql, kind: string) => {
    for (const r of await prisma.$queryRaw<{ ref: string }[]>(sql)) issues.push({ kind, detail: `${kind.replace(/_/g, " ")}: ${r.ref}`, ref: r.ref });
  };
  await missing(Prisma.sql`SELECT DISTINCT p.session_id AS ref FROM payments p WHERE p.status = 'SUCCEEDED' AND NOT EXISTS (SELECT 1 FROM ledger_transactions t WHERE t.event_key = 'payment:' || p.session_id)`, "payment_not_posted");
  await missing(Prisma.sql`SELECT r.id::text AS ref FROM refunds r WHERE r.status = 'SUCCEEDED' AND NOT EXISTS (SELECT 1 FROM ledger_transactions t WHERE t.event_key = 'refund:' || r.id::text)`, "refund_not_posted");
  await missing(Prisma.sql`SELECT p.id::text AS ref FROM payouts p WHERE p.status = 'PAID' AND NOT EXISTS (SELECT 1 FROM ledger_transactions t WHERE t.event_key = 'payout:' || p.id::text)`, "payout_not_posted");
  const [bal] = await prisma.$queryRaw<{ diff: bigint | null }[]>`SELECT SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE -amount END) AS diff FROM ledger_entries`;
  if (Number(bal?.diff ?? 0) !== 0) issues.push({ kind: "ledger_unbalanced", detail: `Ledger off by ${bal?.diff} paisa` });
  const delayed = await prisma.refund.count({ where: { status: { in: ["PENDING", "FAILED"] }, createdAt: { lt: new Date(now.getTime() - DAY) }, payment: { provider: { not: provider.CASH } } } });
  if (delayed) issues.push({ kind: "refunds_delayed", detail: `${delayed} refund(s) older than a day are not done` });
  const cash = await prisma.refund.count({ where: { status: "PENDING", createdAt: { lt: new Date(now.getTime() - 3 * DAY) }, payment: { provider: provider.CASH } } });
  if (cash) issues.push({ kind: "cash_deposits_not_returned", detail: `${cash} cash deposit(s) not returned by the owner after 3 days` });
  const stuck = await prisma.booking.count({ where: { status: "HELD", holdExpiresAt: { lt: new Date(now.getTime() - 15 * 60_000) } } });
  if (stuck) issues.push({ kind: "stuck_holds", detail: `${stuck} hold(s) past expiry are not released` });
  const failedJobs = await prisma.outbox.count({ where: { state: "FAILED" } });
  if (failedJobs) issues.push({ kind: "failed_jobs", detail: `${failedJobs} background job(s) failed` });

  const day = pkDay(now);
  const run = await prisma.reconciliationRun.upsert({
    where: { day },
    update: { ok: !issues.length, issues: issues as unknown as Prisma.InputJsonValue },
    create: { day, ok: !issues.length, issues: issues as unknown as Prisma.InputJsonValue },
  });
  if (issues.length) {
    await prisma.outbox.upsert({ where: { dedupeKey: `finance-alert:recon:${day}` }, update: {}, create: { topic: "finance.alert", dedupeKey: `finance-alert:recon:${day}`, payload: { day, issues: issues.length } } });
  }
  return run;
}

/** Worker hook: reconcile once per Pakistan day. */
export async function reconcileDaily(now = new Date()) {
  if (await prisma.reconciliationRun.findUnique({ where: { day: pkDay(now) } })) return null;
  return reconcile(now);
}

// ======================= Delivery tasks =======================

/** Creates van tasks when a booking is confirmed. Idempotent (unique per booking and direction). */
export async function createTasks(tx: Tx, b: Pick<Booking, "id" | "organizationId" | "outbound" | "returnMethod" | "outboundSlotId" | "returnSlotId">) {
  const data = [
    ...(b.outbound === "DELIVERY" ? [{ bookingId: b.id, organizationId: b.organizationId, direction: "OUTBOUND" as const, slotId: b.outboundSlotId }] : []),
    ...(b.returnMethod === "COLLECTION" ? [{ bookingId: b.id, organizationId: b.organizationId, direction: "RETURN" as const, slotId: b.returnSlotId }] : []),
  ];
  if (data.length) await tx.fulfillmentTask.createMany({ data, skipDuplicates: true });
}

const NEXT: Record<string, { from: string[]; to: "SCHEDULED" | "DISPATCHED" | "ARRIVED" | "COMPLETED" | "FAILED" }> = {
  dispatch: { from: ["SCHEDULED"], to: "DISPATCHED" },
  arrive: { from: ["DISPATCHED"], to: "ARRIVED" },
  complete: { from: ["ARRIVED"], to: "COMPLETED" },
  fail: { from: ["DISPATCHED", "ARRIVED"], to: "FAILED" },
};

type TaskAction =
  | { action: "assign"; assigneeId: string }
  | { action: "dispatch" } | { action: "arrive" }
  | { action: "complete"; recipientName: string }
  | { action: "fail"; reason: string };

/**
 * Moves a van task along. A failed handoff leaves custody with the supplier (the booking doesn't change)
 * and asks the renter to pick a new time. Delivery is only "complete" once the handover code was recorded.
 */
export async function taskAction(taskId: string, actorId: string, input: TaskAction, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const task = await tx.fulfillmentTask.findUniqueOrThrow({ where: { id: taskId }, include: { booking: true } });
    const b = task.booking;
    if (input.action === "assign") {
      const m = await tx.membership.findUnique({ where: { userId_organizationId: { userId: input.assigneeId, organizationId: task.organizationId } } });
      if (!m || (m.role !== "OWNER" && !m.branchIds.includes(b.branchId))) throw new AppError("VALIDATION_FAILED", "Choose staff of this branch", { assigneeId: ["Not staff of this branch"] });
      await tx.fulfillmentTask.update({ where: { id: task.id }, data: { assigneeId: input.assigneeId, version: { increment: 1 } } });
      await tx.bookingEvent.create({ data: { bookingId: b.id, type: "task_assigned", actorId, data: { direction: task.direction } } });
      return;
    }
    const step = NEXT[input.action]!;
    if (!step.from.includes(task.status)) throw new AppError("CONFLICT", `A ${task.status.toLowerCase()} task can't be marked ${input.action}`);
    if (input.action === "dispatch" && task.direction === "OUTBOUND" && b.status !== "READY") throw new AppError("CONFLICT", "Mark the order ready before dispatching it");
    if (input.action === "dispatch" && task.direction === "RETURN" && b.status !== "ACTIVE") throw new AppError("CONFLICT", "Nothing is out to collect");
    if (input.action === "complete" && task.direction === "OUTBOUND" && !b.handedOverAt) throw new AppError("CONFLICT", "Record the handover with the renter's code first");
    const data: Prisma.FulfillmentTaskUpdateInput = { status: step.to, version: { increment: 1 } };
    if (input.action === "dispatch") data.dispatchedAt = now;
    if (input.action === "arrive") data.arrivedAt = now;
    if (input.action === "complete") Object.assign(data, { completedAt: now, recipientName: input.recipientName });
    if (input.action === "fail") Object.assign(data, { failedAt: now, failureReason: input.reason });
    const n = await tx.fulfillmentTask.updateMany({ where: { id: task.id, version: task.version }, data: data as Prisma.FulfillmentTaskUpdateManyMutationInput });
    if (!n.count) throw new AppError("CONFLICT", "This task changed. Reload and try again.");
    await tx.bookingEvent.create({ data: { bookingId: b.id, type: `${task.direction === "OUTBOUND" ? "delivery" : "collection"}_${step.to.toLowerCase()}`, actorId, data: input.action === "fail" ? { reason: input.reason } : undefined } });
    if (input.action === "fail") {
      const u = await tx.user.findUniqueOrThrow({ where: { id: b.renterId }, select: { email: true } });
      const key = `task-failed:${task.id}:${now.toISOString()}`;
      await tx.outbox.create({ data: { topic: "email", dedupeKey: key, payload: { to: u.email, subject: `We couldn't complete the ${task.direction === "OUTBOUND" ? "delivery" : "collection"} for ${b.reference}`, text: `Reason: ${input.reason}. Please pick a new time on your booking page, or cancel if you no longer need it.` } } });
    }
  });
}

const REACH = 18 * HOUR;

/** A van time for this booking: delivery before the end (up to 18 h before the start), collection up to 18 h after the end. */
export function slotFits(b: Pick<Booking, "branchId" | "startAt" | "endAt">, direction: "OUTBOUND" | "RETURN", s: { branchId: string; direction: string; startsAt: Date; endsAt: Date }, now = new Date()) {
  if (s.branchId !== b.branchId || s.direction !== direction || s.startsAt <= now) return false;
  return direction === "OUTBOUND"
    ? b.startAt.getTime() - s.startsAt.getTime() <= REACH && s.endsAt <= b.endAt
    : s.startsAt >= b.endAt && s.startsAt.getTime() - b.endAt.getTime() <= REACH;
}

/**
 * Moves a booking's van time. The new slot is secured before the old one is released, in one transaction,
 * so a failed reschedule keeps the original time.
 */
export async function reschedule(bookingId: string, actorId: string, direction: "OUTBOUND" | "RETURN", slotId: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
    const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
    const usesVan = direction === "OUTBOUND" ? b.outbound === "DELIVERY" : b.returnMethod === "COLLECTION";
    if (!usesVan) throw new AppError("CONFLICT", direction === "OUTBOUND" ? "This booking is picked up, not delivered" : "This booking is returned by the renter");
    const okStatus = direction === "OUTBOUND" ? ["CONFIRMED", "READY"] : ["CONFIRMED", "READY", "ACTIVE"];
    if (!okStatus.includes(b.status)) throw new AppError("CONFLICT", "This van time can't be changed now");
    const task = await tx.fulfillmentTask.findUnique({ where: { bookingId_direction: { bookingId, direction } } });
    if (task && ["DISPATCHED", "ARRIVED", "COMPLETED"].includes(task.status)) throw new AppError("CONFLICT", "The van is already on its way");
    const s = await tx.deliverySlot.findUnique({ where: { id: slotId } });
    if (!s || !slotFits(b, direction, s, now)) throw new AppError("VALIDATION_FAILED", "That van time doesn't fit this booking", { slotId: ["Choose another time"] });
    const oldId = direction === "OUTBOUND" ? b.outboundSlotId : b.returnSlotId;
    if (oldId === slotId) return b;
    const old = oldId ? await tx.deliverySlot.findUnique({ where: { id: oldId } }) : null;
    // If the van now comes earlier (delivery) or later (collection), the units are held for longer too.
    try {
      if (direction === "OUTBOUND") {
        const was = old && old.startsAt < b.startAt ? old.startsAt : b.startAt;
        const extra = was.getTime() - s.startsAt.getTime();
        if (extra > 0) await tx.$executeRaw`UPDATE allocations SET occupied_from = occupied_from - make_interval(secs => ${extra / 1000}), version = version + 1 WHERE booking_id = ${b.id}::uuid AND state IN ('RESERVED', 'OUT') AND extension_id IS NULL`;
      } else {
        const was = old && old.endsAt > b.endAt ? old.endsAt : b.endAt;
        const extra = s.endsAt.getTime() - was.getTime();
        if (extra > 0) await tx.$executeRaw`UPDATE allocations a SET occupied_until = occupied_until + make_interval(secs => ${extra / 1000}), version = version + 1 WHERE booking_id = ${b.id}::uuid AND state IN ('RESERVED', 'OUT') AND occupied_until = (SELECT MAX(occupied_until) FROM allocations x WHERE x.booking_id = a.booking_id AND x.unit_id = a.unit_id AND x.state IN ('RESERVED', 'OUT'))`;
      }
    } catch (e) {
      if (isOverlapError(e)) throw new AppError("CONFLICT", "The units are booked by someone else at that time", { slotId: ["Choose a time closer to the rental"] });
      throw e;
    }
    const got = await tx.$executeRaw`UPDATE delivery_slots SET reserved = reserved + 1 WHERE id = ${slotId}::uuid AND reserved < capacity`;
    if (!got) throw new AppError("CONFLICT", "That van time just filled up", { slotId: ["Choose another time"] });
    if (oldId) await tx.$executeRaw`UPDATE delivery_slots SET reserved = reserved - 1 WHERE id = ${oldId}::uuid AND reserved > 0`;
    const updated = await tx.booking.update({ where: { id: b.id }, data: { ...(direction === "OUTBOUND" ? { outboundSlotId: slotId } : { returnSlotId: slotId }), version: { increment: 1 } } });
    if (task) {
      await tx.fulfillmentTask.update({ where: { id: task.id }, data: { slotId, status: "SCHEDULED", failedAt: null, failureReason: null, dispatchedAt: null, arrivedAt: null, version: { increment: 1 } } });
    }
    await tx.bookingEvent.create({ data: { bookingId: b.id, type: "rescheduled", actorId, data: { direction, startsAt: s!.startsAt.toISOString() } } });
    return updated;
  });
}

/** Recorded for review only; deposits are never forfeited automatically. */
export async function recordNoShow(bookingId: string, actorId: string, party: "RENTER" | "OWNER", note: string) {
  await prisma.$transaction(async (tx) => {
    await tx.bookingEvent.create({ data: { bookingId, type: "no_show", actorId, data: { party, note } } });
    await audit({ actorId, action: "booking.no_show", targetType: "booking", targetId: bookingId, reason: note, change: { party } }, tx);
  });
}
