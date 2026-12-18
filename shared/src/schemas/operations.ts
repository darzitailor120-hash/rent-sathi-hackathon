// Branch settings, staff, payout details, metrics, statements, delivery tasks (phase 4b).
import { z } from "zod";

const uuid = z.string().uuid();
const isoDate = z.string().datetime({ offset: true }).transform((s) => new Date(s));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):(00|30)$/, "Use HH:MM on the half hour");

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/**
 * Weekly hours in Pakistan time. An empty object means "no hours set": open any time.
 * Once any day is set, a missing or null day means closed that day.
 */
export const openingHoursSchema = z
  .record(z.enum(WEEKDAYS), z.object({ open: hhmm, close: hhmm }).strict().refine((h) => h.open < h.close, "Closing must be after opening").nullable())
  .default({});
export type OpeningHours = z.infer<typeof openingHoursSchema>;

/** Is a branch open at this instant? Pure, shared by the API and the dashboard preview. */
export function isOpenAt(hours: OpeningHours, closedDays: string[], at: Date) {
  const local = new Date(at.getTime() + 5 * 3_600_000);
  if (closedDays.includes(local.toISOString().slice(0, 10))) return false;
  if (!Object.keys(hours).length) return true;
  const h = hours[WEEKDAYS[local.getUTCDay()]!];
  if (!h) return false;
  const t = `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
  return t >= h.open && t <= h.close;
}

export const branchSettingsSchema = z
  .object({
    openingHours: openingHoursSchema,
    serviceRadiusKm: z.number().int().min(1).max(100),
    version: z.number().int(),
  })
  .strict();

export const closureSchema = z.object({ date: day, reason: z.string().trim().max(200).optional() }).strict();

export const staffAddSchema = z
  .object({ email: z.string().trim().toLowerCase().email(), branchIds: z.array(uuid).min(1, "Choose at least one branch").max(50) })
  .strict();
export const staffScopeSchema = z.object({ branchIds: z.array(uuid).min(1).max(50) }).strict();

/** Pakistani IBAN: PK + 2 check digits + 4-letter bank code + 16 digits. */
export const payoutAccountSchema = z
  .object({
    accountTitle: z.string().trim().min(3).max(100),
    bankName: z.string().trim().min(2).max(100),
    iban: z.string().trim().toUpperCase().transform((v) => v.replace(/\s+/g, "")).pipe(z.string().regex(/^PK\d{2}[A-Z]{4}\d{16}$/, "Enter a valid Pakistani IBAN (PK… 24 characters)")),
    /** Re-authentication: changing where money goes needs the password again. */
    password: z.string().min(1, "Enter your password to confirm"),
  })
  .strict();

export const scopeQuerySchema = z
  .object({ organizationId: uuid, branchId: uuid.optional(), from: isoDate, to: isoDate })
  .strict()
  .refine((q) => q.to > q.from, { path: ["to"], message: "End must be after start" })
  .refine((q) => q.to.getTime() - q.from.getTime() <= 366 * 86_400_000, { path: ["to"], message: "At most one year" });

export const prepChecklistSchema = z
  .object({ unitsChecked: z.literal(true), accessoriesPacked: z.literal(true), cleaned: z.literal(true), note: z.string().trim().max(300).optional() })
  .strict();

export const taskActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign"), assigneeId: uuid }).strict(),
  z.object({ action: z.literal("dispatch") }).strict(),
  z.object({ action: z.literal("arrive") }).strict(),
  z.object({ action: z.literal("complete"), recipientName: z.string().trim().min(2).max(80) }).strict(),
  z.object({ action: z.literal("fail"), reason: z.string().trim().min(5).max(300) }).strict(),
]);

export const rescheduleSchema = z.object({ direction: z.enum(["OUTBOUND", "RETURN"]), slotId: uuid }).strict();

export const noShowSchema = z.object({ party: z.enum(["RENTER", "OWNER"]), note: z.string().trim().min(5).max(300) }).strict();

export const payoutCreateSchema = z.object({ organizationId: uuid }).strict();
