// Double-entry ledger. Each business event posts once (unique event key); the database rejects
// unbalanced transactions at commit and forbids edits (see the booking migration).
import { Prisma } from "@prisma/client";

/** Accounts. Money at the provider is an asset; what we owe owners and renters are liabilities. */
export const ACCOUNTS = {
  providerClearing: "asset:provider_clearing",
  ownerPayable: (orgId: string) => `liability:owner_payable:${orgId}`,
  depositsHeld: (bookingId: string) => `liability:deposits_held:${bookingId}`,
  /** Cash a supplier collected at pickup and still holds (the renter's deposit). */
  ownerCash: (orgId: string) => `asset:owner_cash:${orgId}`,
  refundsDue: (bookingId: string) => `liability:refunds_due:${bookingId}`,
  /** Commission an owner owes the platform (they hold the renter's cash). */
  commissionDue: (orgId: string) => `asset:commission_due:${orgId}`,
  commissionRevenue: "revenue:commission",
  /** Money the platform received directly, e.g. commission an owner paid in. */
  platformCash: "asset:platform_cash",
} as const;

export type Entry = { account: string; direction: "DEBIT" | "CREDIT"; amount: number };

/** Posts a transaction once. Returns false if this event was already posted. */
export async function post(
  tx: Prisma.TransactionClient,
  eventKey: string,
  description: string,
  entries: Entry[],
  bookingId?: string,
) {
  const lines = entries.filter((e) => e.amount > 0);
  if (!lines.length) return false;
  const exists = await tx.ledgerTransaction.findUnique({ where: { eventKey } });
  if (exists) return false;
  await tx.ledgerTransaction.create({
    data: { eventKey, description, bookingId, entries: { create: lines.map((e) => ({ ...e, currency: "PKR" })) } },
  });
  return true;
}

/** Account balance: debits minus credits. */
export async function balance(tx: Prisma.TransactionClient, account: string) {
  const rows = await tx.ledgerEntry.groupBy({ by: ["direction"], where: { account }, _sum: { amount: true } });
  const sum = (d: string) => rows.find((r) => r.direction === d)?._sum.amount ?? 0;
  return sum("DEBIT") - sum("CREDIT");
}
