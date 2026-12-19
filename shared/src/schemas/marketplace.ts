import { z } from "zod";
import { emailSchema, pkPhoneSchema } from "./auth";
import { CITIES, CITY_SLUGS } from "../cities";

const cityName = z.enum(CITIES.map((c) => c.nameEn) as [string, ...string[]], { message: "Choose a city from the list" });
const paisa = z.number().int().nonnegative().max(100_000_000_00); // up to PKR 100M
const positivePaisa = z.number().int().positive().max(100_000_000_00);
const uuid = z.string().uuid();

// ---------- Supplier onboarding ----------

export const branchInputSchema = z
  .object({
    name: z.string().trim().min(2, "Enter a branch name (at least 2 characters)").max(80),
    city: cityName,
    area: z.string().trim().min(2, "Enter the area, e.g. Gulberg or Clifton").max(80),
    addressLine: z.string().trim().min(5, "Enter the full street address").max(200),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    serviceRadiusKm: z.number({ invalid_type_error: "Enter the delivery radius in km" }).int("Use a whole number of km").min(1, "Use a radius between 1 and 200 km").max(200, "Use a radius between 1 and 200 km"),
  })
  .strict();

export const onboardingSchema = z
  .object({
    name: z.string().trim().min(2, "Enter your business or display name").max(120),
    ownerType: z.enum(["INDIVIDUAL", "BUSINESS"]),
    contactEmail: emailSchema,
    contactPhone: pkPhoneSchema,
    branch: branchInputSchema,
  })
  .strict();
export type OnboardingInput = z.infer<typeof onboardingSchema>;

export const updateOrganizationSchema = onboardingSchema.omit({ branch: true }).partial().extend({ version: z.number().int() }).strict();

export const adminDecisionSchema = z
  .object({ decision: z.enum(["APPROVE", "REJECT"]), reason: z.string().trim().max(1000).optional() })
  .strict()
  .refine((v) => v.decision === "APPROVE" || (v.reason?.length ?? 0) >= 5, {
    message: "Give the supplier a reason (at least 5 characters)",
    path: ["reason"],
  });

// ---------- Listings ----------

export const LISTING_LIMITS = { titleMin: 5, titleMax: 100, descMin: 30, descMax: 4000, photosMin: 1, photosMax: 10 } as const;

/** Drafts are saved with loose rules; strict rules apply at publication (see publicationIssues). */
export const listingDraftSchema = z
  .object({
    branchId: uuid,
    categoryId: uuid.nullable(),
    titleEn: z.string().trim().min(1, "Title is required").max(LISTING_LIMITS.titleMax),
    titleUr: z.string().trim().max(LISTING_LIMITS.titleMax).nullable(),
    description: z.string().trim().max(LISTING_LIMITS.descMax, `Description can be at most ${LISTING_LIMITS.descMax} characters`),
    specs: z.record(z.string().trim().min(1).max(60), z.string().trim().max(200)).refine((o) => Object.keys(o).length <= 30, "At most 30 specs"),
    accessories: z.array(z.string().trim().min(1).max(80)).max(30),
    hourlyRate: positivePaisa.nullable(),
    dailyRate: positivePaisa.nullable(),
    deposit: paisa,
    minDurationMinutes: z.number().int().min(30).max(43200).refine((v) => v % 30 === 0, "Use 30-minute steps"),
    prepBufferMinutes: z.number().int().min(0).max(10080),
    turnaroundMinutes: z.number().int().min(0).max(10080),
    selfPickup: z.boolean(),
    delivery: z.boolean(),
    deliveryFee: paisa,
  })
  .strict();

export const createListingSchema = listingDraftSchema.partial().required({ branchId: true, titleEn: true }).strict();
export const updateListingSchema = listingDraftSchema.partial().extend({ version: z.number().int() }).strict();
export type ListingDraftInput = z.infer<typeof listingDraftSchema>;

export interface PublicationFacts {
  titleEn: string;
  description: string;
  categoryId: string | null;
  hourlyRate: number | null;
  dailyRate: number | null;
  deposit: number;
  selfPickup: boolean;
  delivery: boolean;
  photoCount: number;
  readyUnitCount: number;
}

/** Everything that must be true before a listing can be submitted for publication. Empty = ready. */
export function publicationIssues(l: PublicationFacts): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  const t = l.titleEn.trim().length;
  if (t < LISTING_LIMITS.titleMin || t > LISTING_LIMITS.titleMax) out.push({ field: "titleEn", message: `Title must be ${LISTING_LIMITS.titleMin}–${LISTING_LIMITS.titleMax} characters` });
  const d = l.description.trim().length;
  if (d < LISTING_LIMITS.descMin) out.push({ field: "description", message: `Description needs at least ${LISTING_LIMITS.descMin} characters (now ${d})` });
  else if (d > LISTING_LIMITS.descMax) out.push({ field: "description", message: `Description can be at most ${LISTING_LIMITS.descMax} characters` });
  if (!l.categoryId) out.push({ field: "categoryId", message: "Choose a category" });
  if (!(l.hourlyRate && l.hourlyRate > 0) && !(l.dailyRate && l.dailyRate > 0)) out.push({ field: "rates", message: "Set an hourly or daily rate" });
  if (l.deposit < 0) out.push({ field: "deposit", message: "Deposit cannot be negative" });
  if (!l.selfPickup && !l.delivery) out.push({ field: "fulfillment", message: "Offer pickup, delivery or both" });
  if (l.photoCount < LISTING_LIMITS.photosMin || l.photoCount > LISTING_LIMITS.photosMax) out.push({ field: "photos", message: `Add ${LISTING_LIMITS.photosMin}–${LISTING_LIMITS.photosMax} photos` });
  if (l.readyUnitCount < 1) out.push({ field: "units", message: "Add at least one ready unit" });
  return out;
}

// ---------- Units ----------

export const unitSchema = z
  .object({
    assetTag: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._-]+$/, "Letters, numbers, dot, dash or underscore"),
    serial: z.string().trim().max(80).nullable().optional(),
    condition: z.enum(["NEW", "GOOD", "FAIR", "NEEDS_REPAIR"]).default("GOOD"),
    status: z.enum(["READY", "MAINTENANCE", "RETIRED"]).default("READY"),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export const updateUnitSchema = unitSchema.partial().extend({ version: z.number().int() }).strict();

// ---------- Public search ----------

const searchTime = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const boolish = z.enum(["true", "false"]).transform((v) => v === "true");

export const searchQuerySchema = z
  .object({
    city: z.enum(CITY_SLUGS).optional(),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    radiusKm: z.coerce.number().int().min(1).max(500).default(25),
    category: z.string().max(60).optional(),
    q: z.string().trim().max(120).optional(),
    start: searchTime.optional(),
    end: searchTime.optional(),
    maxDailyRate: z.coerce.number().int().positive().optional(),
    maxHourlyRate: z.coerce.number().int().positive().optional(),
    maxDeposit: z.coerce.number().int().nonnegative().optional(),
    delivery: boolish.optional(),
    withPhoto: boolish.optional(),
    sort: z.enum(["relevance", "distance", "price"]).default("relevance"),
    cursor: z.string().max(400).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), { message: "Send both lat and lng", path: ["lat"] })
  .refine((v) => {
    if (!v.start || !v.end) return !v.start && !v.end;
    const duration = v.end.getTime() - v.start.getTime();
    return duration >= 3_600_000 && duration <= 30 * 86_400_000 && v.start.getTime() % 1_800_000 === 0 && v.end.getTime() % 1_800_000 === 0;
  }, { message: "Choose a rental window between one hour and 30 days, on half-hour boundaries", path: ["end"] });
export type SearchQuery = z.infer<typeof searchQuerySchema>;

export interface ListingCard {
  id: string;
  slug: string;
  titleEn: string;
  titleUr: string | null;
  category: { slug: string; nameEn: string; nameUr: string } | null;
  city: string;
  area: string;
  /** Rounded to 0.5 km; null when no location was given. Exact address is never public. */
  distanceKm: number | null;
  hourlyRate: number | null;
  dailyRate: number | null;
  deposit: number;
  delivery: boolean;
  selfPickup: boolean;
  photo: string | null;
  ownerName: string;
  rating: { average: number; count: number } | null;
}

export interface ListingDetail extends ListingCard {
  description: string;
  specs: Record<string, string>;
  accessories: string[];
  photos: string[];
  deliveryFee: number;
  minDurationMinutes: number;
  unitCount: number;
  ownerType: "INDIVIDUAL" | "BUSINESS";
  saved: boolean;
}
