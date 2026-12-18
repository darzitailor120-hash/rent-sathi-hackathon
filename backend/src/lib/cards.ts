// Public listing cards built from Prisma rows, for packages, compare and the assistant.
// Never includes branch addresses or exact coordinates.
import type { Prisma } from "@prisma/client";
import type { ListingCard } from "@rentsathi/shared";

export const CARD_INCLUDE = {
  branch: { select: { city: true, area: true, latitude: true, longitude: true } },
  organization: { select: { name: true, approvalStatus: true, suspendedAt: true } },
  category: { select: { slug: true, nameEn: true, nameUr: true, synonyms: true } },
  media: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 1, select: { objectKey: true } },
} satisfies Prisma.ListingInclude;

export type CardListing = Prisma.ListingGetPayload<{ include: typeof CARD_INCLUDE }>;

/** Public visibility: published, and the supplier is approved and not suspended. */
export const isVisible = (l: Pick<CardListing, "status" | "organization">) =>
  l.status === "PUBLISHED" && l.organization.approvalStatus === "APPROVED" && !l.organization.suspendedAt;

/** Same SQL-free visibility filter for Prisma queries. */
export const VISIBLE_LISTING = {
  status: "PUBLISHED",
  organization: { approvalStatus: "APPROVED", suspendedAt: null },
} satisfies Prisma.ListingWhereInput;

/** Great-circle distance in metres. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Public distance: rounded up to the nearest 0.5 km so exact locations can't be triangulated. */
export const publicKm = (m: number | null) => (m === null ? null : Math.max(0.5, Math.ceil(m / 500) / 2));

export function toCard(l: CardListing, origin?: { lat: number; lng: number } | null): ListingCard {
  const dist = origin ? distanceM(origin, { lat: l.branch.latitude, lng: l.branch.longitude }) : null;
  return {
    id: l.id, slug: l.slug, titleEn: l.titleEn, titleUr: l.titleUr,
    category: l.category ? { slug: l.category.slug, nameEn: l.category.nameEn, nameUr: l.category.nameUr } : null,
    city: l.branch.city, area: l.branch.area, distanceKm: publicKm(dist),
    hourlyRate: l.hourlyRate, dailyRate: l.dailyRate, deposit: l.deposit,
    delivery: l.delivery, selfPickup: l.selfPickup,
    photo: l.media[0] ? `/media/${l.media[0].objectKey}` : null,
    ownerName: l.organization.name,
    rating: null,
  };
}
