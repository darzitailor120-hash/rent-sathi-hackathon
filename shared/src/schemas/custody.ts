// Handover, returns, inspections, claims, disputes and extensions (phase 4).
// Strict schemas: clients never send amounts they aren't allowed to decide, statuses or owner ids.
import { z } from "zod";

const uuid = z.string().uuid();
const isoDate = z.string().datetime({ offset: true }).transform((s) => new Date(s));

export const CUSTODY_RULES = {
  /** Owner's window to raise a claim after the last unit comes back (demo value from the spec). */
  claimWindowHours: 24,
  /** Time the other party has to answer a claim before an admin can decide. */
  disputeResponseHours: 72,
  /** Earliest handover before the rental start. */
  handoverEarlyHours: 12,
  /** Reminder before the return is due. */
  dueReminderHours: 2,
  extensionHoldMinutes: 10,
  handoverAttempts: 5,
} as const;

const unitCheck = z
  .object({
    unitId: uuid,
    accessoriesCounted: z.number().int().min(0).max(100),
    meterReading: z.string().trim().max(60).optional(),
    notes: z.string().trim().max(500).optional(),
    /** Photos uploaded first via POST /bookings/:id/evidence; at least one per unit. */
    evidenceIds: z.array(uuid).min(1, "Add at least one photo of this unit").max(10),
  })
  .strict();

export const handoverSchema = z
  .object({
    /** The renter's one-time pickup code: showing it is their acknowledgment of the checklist. */
    code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the renter"),
    units: z.array(unitCheck.extend({ condition: z.enum(["OK", "DAMAGED"]) }).strict()).min(1).max(100),
    /** Required for pay-on-pickup orders: staff confirm they received the full amount in cash. */
    cashCollected: z.boolean().default(false),
  })
  .strict();

export const returnSchema = z
  .object({ units: z.array(unitCheck.extend({ condition: z.enum(["OK", "DAMAGED", "MISSING"]) }).strict()).min(1).max(100) })
  .strict();

export const renterNoteSchema = z.object({ note: z.string().trim().min(3).max(500) }).strict();

export const claimSchema = z
  .object({
    unitIds: z.array(uuid).min(1).max(100),
    /** Paisa. May exceed the deposit: only the covered part is held back, the rest is recorded. */
    amount: z.number().int().positive().max(100_000_000),
    reason: z.string().trim().min(10, "Describe the damage or what is missing").max(1000),
    evidenceIds: z.array(uuid).max(10).default([]),
  })
  .strict();

export const disputeResponseSchema = z
  .object({ message: z.string().trim().min(1).max(1000), accept: z.boolean().default(false) })
  .strict();

export const resolveDisputeSchema = z
  .object({ awardedAmount: z.number().int().min(0), reason: z.string().trim().min(10).max(1000) })
  .strict();

export const extendSchema = z
  .object({ newEnd: isoDate })
  .strict()
  .refine((v) => v.newEnd.getTime() % (30 * 60_000) === 0, { path: ["newEnd"], message: "Use 30-minute steps" });
