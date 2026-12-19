// Packages, calendar blocks, quotes, compare and assistant inputs (phase 2b).
import { z } from "zod";
import type { ListingCard } from "./marketplace";

const uuid = z.string().uuid();
const isoDate = z.string().datetime({ offset: true }).transform((s) => new Date(s));

// ---------- Packages ----------

export const PACKAGE_LIMITS = { itemsMin: 2, itemsMax: 15, maxDiscountBps: 5000 } as const;

const packageItemSchema = z
  .object({ listingId: uuid, quantity: z.number().int().min(1).max(50), optional: z.boolean().default(false) })
  .strict();

const itemsSchema = z
  .array(packageItemSchema)
  .max(PACKAGE_LIMITS.itemsMax)
  // One row per listing: a repeated row would silently double a quantity.
  .refine((items) => new Set(items.map((i) => i.listingId)).size === items.length, { message: "Each item can only be added once. Change its quantity instead." });

export const packageInputSchema = z
  .object({
    branchId: uuid,
    titleEn: z.string().trim().min(5).max(100),
    titleUr: z.string().trim().max(100).optional().nullable(),
    description: z.string().trim().max(2000).default(""),
    discountBps: z.number().int().min(0).max(PACKAGE_LIMITS.maxDiscountBps).default(0),
    items: itemsSchema,
  })
  .strict();
export type PackageInput = z.infer<typeof packageInputSchema>;

export const updatePackageSchema = packageInputSchema.omit({ branchId: true }).partial().extend({ version: z.number().int() }).strict();

/** Rules checked before a package can be published (the server checks again). */
export function packageIssues(p: { titleEn: string; items: { optional: boolean }[] }): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  if (p.titleEn.trim().length < 5) out.push({ field: "titleEn", message: "Add a title of at least 5 characters" });
  if (p.items.filter((i) => !i.optional).length < PACKAGE_LIMITS.itemsMin) {
    out.push({ field: "items", message: `A package needs at least ${PACKAGE_LIMITS.itemsMin} required items` });
  }
  return out;
}

// ---------- Calendar ----------

export const MAX_CALENDAR_DAYS = 62;

export const calendarQuerySchema = z
  .object({ organizationId: uuid, branchId: uuid.optional(), listingId: uuid.optional(), from: isoDate, to: isoDate })
  .strict()
  .refine((q) => q.to > q.from, { message: "End must be after start", path: ["to"] })
  .refine((q) => q.to.getTime() - q.from.getTime() <= MAX_CALENDAR_DAYS * 86_400_000, { message: `At most ${MAX_CALENDAR_DAYS} days`, path: ["to"] });

const blockFields = {
  unitIds: z.array(uuid).min(1).max(50),
  from: isoDate,
  until: isoDate,
  kind: z.enum(["MAINTENANCE", "BLOCKED"]),
  reason: z.string().trim().max(200).optional(),
};
export const blockInputSchema = z
  .object({ ...blockFields, dryRun: z.boolean().default(false) })
  .strict()
  .refine((b) => b.until > b.from, { message: "End must be after start", path: ["until"] })
  .refine((b) => b.until.getTime() - b.from.getTime() <= 366 * 86_400_000, { message: "A block can last at most a year", path: ["until"] });
export type BlockInput = z.infer<typeof blockInputSchema>;

// ---------- Quotes and availability ----------

export const windowQuerySchema = z
  .object({ start: isoDate, end: isoDate })
  .strict()
  .refine((q) => q.end > q.start, { message: "End must be after start", path: ["end"] })
  .refine((q) => q.end.getTime() - q.start.getTime() <= 60 * 86_400_000, { message: "At most 60 days", path: ["end"] });

export const compareQuerySchema = z
  .object({
    ids: z.string().transform((s) => s.split(",").filter(Boolean)).pipe(z.array(uuid).min(1).max(3)),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    hours: z.coerce.number().int().min(1).max(24 * 30).default(24),
  })
  .strict();

export interface CompareItem {
  id: string;
  slug: string;
  titleEn: string;
  titleUr: string | null;
  /** false when the listing was archived, paused or its supplier is not live. */
  available: boolean;
  status: string;
  photo: string | null;
  city: string;
  area: string;
  distanceKm: number | null;
  ownerName: string;
  rent: number | null;
  method: string | null;
  deposit: number;
  deliveryFee: number | null;
  total: number | null;
  inclusions: string[];
  readyUnits: number;
}

// ---------- Package view ----------

export interface PackageComponent {
  listing: ListingCard;
  quantity: number;
  optional: boolean;
  readyUnits: number;
}

export interface PackageView {
  id: string;
  slug: string;
  titleEn: string;
  titleUr: string | null;
  description: string;
  discountBps: number;
  city: string;
  area: string;
  ownerName: string;
  components: PackageComponent[];
}

// ---------- Assistant ----------

export const ASK_KEYS = ["item", "day", "time", "duration", "deposit"] as const;
export type AskKey = (typeof ASK_KEYS)[number];

export const recommendRequestSchema = z
  .object({
    /** Everything the renter typed so far in this conversation, oldest first. */
    previousIds: z.array(uuid).max(200).optional(),
    messages: z.array(z.string().trim().min(1).max(500)).min(1).max(8),
    answers: z
      .object({ depositIncluded: z.boolean().optional(), skip: z.array(z.enum(ASK_KEYS)).max(ASK_KEYS.length).default([]) })
      .strict()
      .default({ skip: [] }),
    city: z.string().max(40).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .strict()
  .refine((r) => (r.lat === undefined) === (r.lng === undefined), { message: "Send both coordinates", path: ["lat"] });
export type RecommendRequest = z.infer<typeof recommendRequestSchema>;

export const recommendFeedbackSchema = z
  .object({ helpful: z.boolean().optional(), clickedId: uuid.optional() })
  .strict()
  .refine((f) => f.helpful !== undefined || f.clickedId !== undefined, { message: "Nothing to record" });

export type Unmet = "match" | "location" | "availability" | "budget" | "delivery";

export interface Recommendation {
  kind: "listing" | "package";
  id: string;
  slug: string;
  titleEn: string;
  titleUr: string | null;
  photo: string | null;
  score: number;
  /** Catalog facts the UI turns into "why this" reasons. Nothing here is generated text. */
  facts: {
    matchedTerms: string[];
    category: { nameEn: string; nameUr: string } | null;
    city: string;
    area: string;
    distanceKm: number | null;
    method: string | null;
    rent: number;
    deliveryFee: number | null;
    deposit: number;
    /** What was compared with the budget: rent (+delivery) (+deposit when the budget includes it). */
    total: number;
    budget: number | null;
    depositInBudget: boolean | null;
    /** null when no time was given, so availability was not checked. */
    freeUnits: number | null;
    itemCount?: number;
    discountBps?: number;
  };
}

export interface RecommendResponse {
  filters: {
    terms: string[];
    city: string | null;
    cityRequests?: { slug: string; count?: number }[];
    start: string | null;
    end: string | null;
    durationMinutes: number | null;
    budget: number | null;
    depositIncluded: boolean | null;
    delivery: boolean | null;
    /** True when the duration was assumed (one day) because the renter did not say. */
    assumedDuration: boolean;
  };
  ask: AskKey | null;
  clarification?: string | null;
  locationFallback?: boolean;
  results: Recommendation[];
  packages: Recommendation[];
  unmet: Unmet[];
  /** Which matcher produced the results; the UI labels the keyword fallback honestly. */
  matcher: "keyword";
  eventId: string | null;
}
