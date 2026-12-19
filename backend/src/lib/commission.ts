// Platform commission. The admin charges owners a percentage of the rent of every item rented through RentSathi.
// The percentage depends on the item's price: the daily rate the owner set (the hourly rate for hourly-only items).
// The rate is locked onto each booking line when the booking is made; the owner owes it once the cash changes hands.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { AppError } from "./errors";
import { ACCOUNTS, balance, post } from "./ledger";

type Tx = Prisma.TransactionClient;
export type Tier = { minRate: number; percentBps: number };

export async function commissionTiers(tx: Tx | typeof prisma = prisma): Promise<Tier[]> {
  const rows = await tx.commissionTier.findMany({ orderBy: { minRate: "asc" } });
  return rows.map((r) => ({ minRate: r.minRate, percentBps: r.percentBps }));
}

/** The tier for a listed rate: the highest minimum not above it. No tiers means no commission. */
export function tierFor(tiers: Tier[], rate: number) {
  let bps = 0;
  for (const t of tiers) if (rate >= t.minRate) bps = t.percentBps;
  return bps;
}

/** Replaces all tiers. The first tier must start at Rs 0 so every price has a rate. */
export async function saveCommissionTiers(tiers: Tier[], audit: (tx: Tx) => Promise<unknown>) {
  const sorted = [...tiers].sort((a, b) => a.minRate - b.minRate);
  if (!sorted.length || sorted[0]!.minRate !== 0) throw new AppError("VALIDATION_FAILED", "The first price range must start at Rs 0");
  if (new Set(sorted.map((t) => t.minRate)).size !== sorted.length) throw new AppError("VALIDATION_FAILED", "Two price ranges start at the same price");
  await prisma.$transaction(async (tx) => {
    await tx.commissionTier.deleteMany({});
    await tx.commissionTier.createMany({ data: sorted });
    await audit(tx);
  });
  return sorted;
}

/**
 * Commission for each booking line. The base is the line's rent after its share of any package discount,
 * so the owner is only charged on what the renter actually pays for the items.
 */
export async function lineCommissions(
  tx: Tx,
  lines: { listingId: string; rent: number }[],
  rent: number,
  discount: number,
) {
  const [tiers, listings] = await Promise.all([
    commissionTiers(tx),
    tx.listing.findMany({ where: { id: { in: lines.map((l) => l.listingId) } }, select: { id: true, dailyRate: true, hourlyRate: true } }),
  ]);
  return lines.map((l) => {
    const listing = listings.find((x) => x.id === l.listingId);
    const rate = listing?.dailyRate ?? listing?.hourlyRate ?? 0;
    const bps = tierFor(tiers, rate);
    const net = l.rent - (rent > 0 ? Math.round((discount * l.rent) / rent) : 0);
    return { commissionBps: bps, commission: Math.round((Math.max(0, net) * bps) / 10_000) };
  });
}

/** Charges the owner the booking's commission (once). Called when the rent is collected. */
export async function chargeCommission(tx: Tx, b: { id: string; reference: string; organizationId: string }) {
  const lines = await tx.bookingLine.findMany({ where: { bookingId: b.id }, select: { commission: true } });
  const amount = lines.reduce((s, l) => s + l.commission, 0);
  const posted = await post(tx, `commission:${b.id}`, `RentSathi commission for ${b.reference}`, [
    { account: ACCOUNTS.commissionDue(b.organizationId), direction: "DEBIT", amount },
    { account: ACCOUNTS.commissionRevenue, direction: "CREDIT", amount },
  ], b.id);
  if (posted) await syncDueSuspension(tx, b.organizationId);
  return posted;
}

// ======================= Unpaid dues =======================

export async function dueLimit(tx: Tx | typeof prisma = prisma) {
  return (await tx.commissionSettings.findUniqueOrThrow({ where: { id: 1 } })).dueLimit;
}

async function emailOwners(tx: Tx, organizationId: string, dedupeKey: string, subject: string, text: string) {
  const owners = await tx.membership.findMany({ where: { organizationId, role: "OWNER" }, select: { user: { select: { email: true } } } });
  for (const [i, m] of owners.entries()) {
    const key = `${dedupeKey}:${i}`;
    await tx.outbox.upsert({ where: { dedupeKey: key }, update: {}, create: { topic: "email", dedupeKey: key, payload: { to: m.user.email, subject, text } } });
  }
}

const rs = (paisa: number) => `Rs ${(paisa / 100).toLocaleString("en-US")}`;

/**
 * Suspends an owner whose unpaid commission is over the limit (their listings and packages disappear and they
 * take no new bookings; bookings already made carry on). Lifts the suspension once they are back within the limit,
 * but only one made for dues: an admin's own suspension is never lifted here.
 */
export async function syncDueSuspension(tx: Tx, organizationId: string, now = new Date()) {
  const [limit, owed, org] = await Promise.all([
    dueLimit(tx),
    balance(tx, ACCOUNTS.commissionDue(organizationId)),
    tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { suspendedAt: true, suspendedForDues: true } }),
  ]);
  const over = limit > 0 && owed > limit;
  if (over && !org.suspendedAt) {
    await tx.organization.update({ where: { id: organizationId }, data: { suspendedAt: now, suspendedForDues: true, version: { increment: 1 } } });
    await tx.auditEvent.create({ data: { action: "organization.suspend_for_dues", targetType: "organization", targetId: organizationId, change: { owed, limit } } });
    await emailOwners(tx, organizationId, `dues-suspended:${organizationId}:${now.getTime()}`, "Your RentSathi listings are paused",
      `You owe RentSathi ${rs(owed)} in commission, more than the ${rs(limit)} limit. Your listings are hidden and you can't take new bookings until you pay it. Bookings you already have carry on as normal. Once the admin records your payment, your listings come back on their own.`);
    return "suspended" as const;
  }
  if (!over && org.suspendedForDues) {
    await tx.organization.update({ where: { id: organizationId }, data: { suspendedAt: null, suspendedForDues: false, version: { increment: 1 } } });
    await tx.auditEvent.create({ data: { action: "organization.reactivate_after_dues", targetType: "organization", targetId: organizationId, change: { owed, limit } } });
    await emailOwners(tx, organizationId, `dues-cleared:${organizationId}:${now.getTime()}`, "Your RentSathi listings are live again",
      `Thank you, your commission payment is recorded. You now owe ${rs(owed)}. Your listings are visible again and you can take new bookings.`);
    return "reactivated" as const;
  }
  return null;
}

/** Changes the limit and applies it at once to every owner with dues or a dues suspension. */
export async function saveDueLimit(limit: number, audit: (tx: Tx) => Promise<unknown>) {
  return prisma.$transaction(async (tx) => {
    await tx.commissionSettings.update({ where: { id: 1 }, data: { dueLimit: limit } });
    await audit(tx);
    const accounts = await tx.$queryRaw<{ account: string }[]>`SELECT DISTINCT account FROM ledger_entries WHERE account LIKE 'asset:commission_due:%'`;
    const ids = new Set(accounts.map((a) => a.account.slice("asset:commission_due:".length)));
    for (const o of await tx.organization.findMany({ where: { suspendedForDues: true }, select: { id: true } })) ids.add(o.id);
    let suspended = 0, reactivated = 0;
    for (const id of ids) {
      const r = await syncDueSuspension(tx, id);
      if (r === "suspended") suspended++;
      if (r === "reactivated") reactivated++;
    }
    return { dueLimit: limit, suspended, reactivated };
  });
}

/** What an owner still owes the platform in commission. */
export async function commissionOwed(organizationId: string, tx: Tx | typeof prisma = prisma) {
  return balance(tx as Tx, ACCOUNTS.commissionDue(organizationId));
}

type OwnerRow = { account: string; charged: bigint | null; paid: bigint | null; bookings: bigint };

/** Every owner with commission: charged, paid and still owed. */
export async function commissionByOwner() {
  const rows = await prisma.$queryRaw<OwnerRow[]>`
    SELECT e.account,
      SUM(CASE WHEN e.direction = 'DEBIT' THEN e.amount ELSE 0 END) AS charged,
      SUM(CASE WHEN e.direction = 'CREDIT' THEN e.amount ELSE 0 END) AS paid,
      COUNT(DISTINCT t.booking_id) AS bookings
    FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id
    WHERE e.account LIKE 'asset:commission_due:%'
    GROUP BY e.account`;
  const ids = rows.map((r) => r.account.slice("asset:commission_due:".length));
  const orgs = new Map((await prisma.organization.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, suspendedForDues: true } })).map((o) => [o.id, o]));
  return rows.map((r) => {
    const organizationId = r.account.slice("asset:commission_due:".length);
    const charged = Number(r.charged ?? 0), paid = Number(r.paid ?? 0);
    const o = orgs.get(organizationId);
    return { organizationId, name: o?.name ?? "—", charged, paid, owed: charged - paid, bookings: Number(r.bookings), suspendedForDues: !!o?.suspendedForDues };
  }).sort((a, b) => b.owed - a.owed);
}

/** The admin records cash or a transfer received from an owner against their commission. */
export async function recordCommissionPayment(organizationId: string, amount: number, paymentId: string, audit: (tx: Tx) => Promise<unknown>) {
  return prisma.$transaction(async (tx) => {
    // Serialize payments per owner so two clicks can't both pass the "not more than owed" check.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`commission:${organizationId}`}))`;
    const owed = await balance(tx, ACCOUNTS.commissionDue(organizationId));
    // A retried click with the same paymentId was already counted: report where things stand.
    if (await tx.ledgerTransaction.findUnique({ where: { eventKey: `commission-paid:${paymentId}` } })) return { owed, reactivated: false };
    if (amount > owed) throw new AppError("CONFLICT", `This owner owes Rs ${(owed / 100).toLocaleString("en-US")} in commission`);
    const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } });
    const posted = await post(tx, `commission-paid:${paymentId}`, `Commission received from ${org.name}`, [
      { account: ACCOUNTS.platformCash, direction: "DEBIT", amount },
      { account: ACCOUNTS.commissionDue(organizationId), direction: "CREDIT", amount },
    ]);
    if (posted) await audit(tx);
    const reactivated = (await syncDueSuspension(tx, organizationId)) === "reactivated";
    return { owed: owed - (posted ? amount : 0), reactivated };
  });
}
