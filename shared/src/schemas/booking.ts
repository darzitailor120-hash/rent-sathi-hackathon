// Quotes, bookings, cancellation and the fulfillment address (phase 3).
// Clients never send prices, totals, statuses or owner ids: strict schemas reject unknown fields.
import { z } from "zod";
import { pkPhoneSchema } from "./auth";
import { CITIES } from "../cities";

const uuid = z.string().uuid();
const isoDate = z.string().datetime({ offset: true }).transform((s) => new Date(s));

export const BOOKING_RULES = {
  stepMinutes: 30,
  minMinutes: 60,
  maxDays: 30,
  /** A rental can't start sooner than this, so the supplier has time to prepare. */
  leadMinutes: 60,
  ownerPickupLeadMinutes: 5,
  quoteTtlMinutes: 15,
  holdMinutes: 10,
  /** Unpaid pay-on-pickup bookings one renter can have waiting, so stock isn't blocked for free. */
  maxUnpaidPickups: 3,
} as const;

export const addressSchema = z
  .object({
    line: z.string().trim().min(5, "Write the house and street, at least 5 letters").max(200),
    area: z.string().trim().min(2, "Write the area name").max(80),
    city: z.enum(CITIES.map((c) => c.nameEn) as [string, ...string[]], { message: "Choose a city from the list" }),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    contactName: z.string().trim().min(2, "Write the name of the person we should call").max(80),
    contactPhone: pkPhoneSchema,
    notes: z.string().trim().max(300).optional(),
  })
  .strict();
export type Address = z.infer<typeof addressSchema>;

export const quoteRequestSchema = z
  .object({
    /** Either individual listings… */
    items: z.array(z.object({ listingId: uuid, quantity: z.number().int().min(1).max(50) }).strict()).min(1).max(15).optional(),
    /** …or a package, with chosen optional extras. */
    packageId: uuid.optional(),
    extras: z.array(uuid).max(15).default([]),
    start: isoDate,
    end: isoDate,
    outbound: z.enum(["PICKUP", "DELIVERY"]).default("PICKUP"),
    returnMethod: z.enum(["SELF_RETURN", "COLLECTION"]).default("SELF_RETURN"),
    address: addressSchema.optional(),
    outboundSlotId: uuid.optional(),
    returnSlotId: uuid.optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    if (!!q.items === !!q.packageId) issue("items", "Choose items or a package");
    if (q.items && new Set(q.items.map((i) => i.listingId)).size !== q.items.length) issue("items", "Each item can only appear once");
    const step = BOOKING_RULES.stepMinutes * 60_000;
    if (q.start.getTime() % step || q.end.getTime() % step) issue("start", `Times must be on ${BOOKING_RULES.stepMinutes}-minute steps`);
    const minutes = (q.end.getTime() - q.start.getTime()) / 60_000;
    if (minutes < BOOKING_RULES.minMinutes) issue("end", "A rental lasts at least 1 hour");
    if (minutes > BOOKING_RULES.maxDays * 1440) issue("end", `A rental lasts at most ${BOOKING_RULES.maxDays} days`);
    const needsAddress = q.outbound === "DELIVERY" || q.returnMethod === "COLLECTION";
    if (needsAddress && !q.address) issue("address", "Add the delivery address");
    if (q.outbound === "DELIVERY" && !q.outboundSlotId) issue("outboundSlotId", "Choose a delivery time");
    if (q.returnMethod === "COLLECTION" && !q.returnSlotId) issue("returnSlotId", "Choose a collection time");
  });
export type QuoteRequest = z.infer<typeof quoteRequestSchema>;

export const createBookingSchema = z
  .object({ quoteId: uuid, policyVersion: z.string().min(1).max(40), acceptPolicy: z.literal(true, { errorMap: () => ({ message: "Please accept the rental policy" }) }) })
  .strict();

export const PAYMENT_METHODS = ["ONLINE", "ON_PICKUP"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const cancelSchema = z.object({ reason: z.string().trim().max(300).optional() }).strict();

export const slotQuerySchema = z
  .object({ direction: z.enum(["OUTBOUND", "RETURN"]), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
  .strict();

export const bookingListSchema = z
  .object({ tab: z.enum(["upcoming", "active", "past", "cancelled"]).default("upcoming"), cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) })
  .strict();

export const BOOKING_TABS = {
  upcoming: ["HELD", "CONFIRMED", "READY"],
  active: ["ACTIVE", "INSPECTION", "DISPUTED", "SETTLING"],
  past: ["COMPLETED"],
  cancelled: ["CANCELLED", "EXPIRED"],
} as const;

export interface QuoteView {
  id: string;
  expiresAt: string;
  start: string;
  end: string;
  outbound: "PICKUP" | "DELIVERY";
  returnMethod: "SELF_RETURN" | "COLLECTION";
  branch: { city: string; area: string; ownerName: string };
  lines: { listingId: string; title: string; quantity: number; method: string; days: number; hours: number; rent: number; deposit: number }[];
  rent: number;
  discount: number;
  deliveryFee: number;
  collectionFee: number;
  deposit: number;
  total: number;
  totalDue: number;
  policy: { version: string; title: string; body: string };
}
