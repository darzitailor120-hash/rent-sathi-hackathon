import { Router } from "express";
import { Prisma } from "@prisma/client";
import { cityBySlug, searchQuerySchema, type ListingCard, type ListingDetail } from "@rentsathi/shared";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { ACTIVE_STATES } from "../lib/availability";
import { getObject } from "../lib/storage";

export const catalog = Router();

catalog.get("/categories", async (_req, res) => {
  const items = await prisma.category.findMany({
    where: { active: true },
    orderBy: [{ sortOrder: "asc" }, { nameEn: "asc" }],
    select: { id: true, slug: true, nameEn: true, nameUr: true },
  });
  res.json({ items });
});

/** Public distance: rounded up to the nearest 0.5 km so exact locations can't be triangulated. */
const publicKm = (m: number | null) => (m === null ? null : Math.max(0.5, Math.ceil(m / 500) / 2));

// Must match the GIN index expression in the marketplace migration exactly.
const DOC = Prisma.sql`to_tsvector('simple', coalesce(l.title_en, '') || ' ' || coalesce(l.title_ur, '') || ' ' || coalesce(l.description, ''))`;
const DAY_PRICE = Prisma.sql`LEAST(coalesce(l.daily_rate, 2147483647)::bigint, coalesce(l.hourly_rate::bigint * 24, 2147483647))`;
const VISIBLE = Prisma.sql`l.status = 'PUBLISHED' AND o.approval_status = 'APPROVED' AND o.suspended_at IS NULL`;

type Row = {
  id: string; slug: string; title_en: string; title_ur: string | null; hourly_rate: number | null; daily_rate: number | null;
  deposit: number; delivery: boolean; self_pickup: boolean; city: string; area: string; owner_name: string;
  cat_slug: string | null; cat_en: string | null; cat_ur: string | null; photo: string | null; dist_m: number | null; sort_key: number;
};

const encodeCursor = (k: number, id: string) => Buffer.from(JSON.stringify([k, id])).toString("base64url");
function decodeCursor(c: string): [number, string] {
  try {
    const v = JSON.parse(Buffer.from(c, "base64url").toString());
    if (Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "string" && /^[0-9a-f-]{36}$/.test(v[1])) return [v[0], v[1]];
  } catch { /* fall through */ }
  throw new AppError("VALIDATION_FAILED", "Invalid cursor", { cursor: ["Invalid"] });
}

const toCard = (r: Row): ListingCard => ({
  id: r.id, slug: r.slug, titleEn: r.title_en, titleUr: r.title_ur,
  category: r.cat_slug ? { slug: r.cat_slug, nameEn: r.cat_en!, nameUr: r.cat_ur! } : null,
  city: r.city, area: r.area, distanceKm: publicKm(r.dist_m),
  hourlyRate: r.hourly_rate, dailyRate: r.daily_rate, deposit: r.deposit,
  delivery: r.delivery, selfPickup: r.self_pickup,
  photo: r.photo ? `/media/${r.photo}` : null, ownerName: r.owner_name,
  rating: null, // reviews arrive with completed bookings
});

catalog.get("/listings", async (req, res) => {
  const q = searchQuerySchema.parse(req.query);
  const city = q.city ? cityBySlug(q.city) : undefined;
  // Origin for distance: explicit GPS point wins, else the chosen city's centre.
  const origin = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : city ? { lat: city.lat, lng: city.lng } : null;
  const usingGps = q.lat !== undefined;

  const dist = origin
    ? Prisma.sql`earth_distance(ll_to_earth(b.latitude, b.longitude), ll_to_earth(${origin.lat}, ${origin.lng}))`
    : Prisma.sql`NULL::float8`;
  const words = q.q ? q.q.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const tsq = q.q ? Prisma.sql`websearch_to_tsquery('simple', ${q.q})` : null;
  const rank = q.q
    ? Prisma.sql`(ts_rank(${DOC}, ${tsq}) + similarity(l.title_en, ${q.q}) + CASE WHEN c.synonyms && ${words}::text[] OR c.slug = ANY(${words}::text[]) THEN 0.5 ELSE 0 END)`
    : Prisma.sql`0`;

  const stockWindow = q.start && q.end ? Prisma.sql`
    AND NOT EXISTS (
      SELECT 1 FROM allocations a
      WHERE a.unit_id = u.id AND a.state::text IN (${Prisma.join([...ACTIVE_STATES])})
        AND a.occupied_from < ${q.end}::timestamptz + make_interval(mins => l.turnaround_minutes)
        AND a.occupied_until > ${q.start}::timestamptz - make_interval(mins => l.prep_buffer_minutes)
    )
  ` : Prisma.empty;
  const where: Prisma.Sql[] = [
    VISIBLE,
    Prisma.sql`EXISTS (SELECT 1 FROM units u WHERE u.listing_id = l.id AND u.status = 'READY' ${stockWindow})`,
  ];
  if (usingGps && origin) {
    // Indexed bounding box first, then the exact distance.
    where.push(Prisma.sql`earth_box(ll_to_earth(${origin.lat}, ${origin.lng}), ${q.radiusKm * 1000}) @> ll_to_earth(b.latitude, b.longitude)`);
    where.push(Prisma.sql`${dist} <= ${q.radiusKm * 1000}`);
  } else if (city) {
    where.push(Prisma.sql`b.city = ${city.nameEn}`);
  }
  if (q.category) where.push(Prisma.sql`c.slug = ${q.category}`);
  if (q.q) {
    where.push(Prisma.sql`(${DOC} @@ ${tsq} OR l.title_en % ${q.q} OR c.synonyms && ${words}::text[] OR c.slug = ANY(${words}::text[]))`);
  }
  if (q.maxDailyRate) where.push(Prisma.sql`${DAY_PRICE} <= ${q.maxDailyRate}`);
  if (q.maxHourlyRate) where.push(Prisma.sql`l.hourly_rate <= ${q.maxHourlyRate}`);
  if (q.maxDeposit !== undefined) where.push(Prisma.sql`l.deposit <= ${q.maxDeposit}`);
  if (q.delivery) where.push(Prisma.sql`l.delivery`);

  // Every sort is "ascending sort_key, then id" so keyset pagination is stable.
  const sortKey =
    q.sort === "price" ? Prisma.sql`${DAY_PRICE}::float8`
    : q.sort === "distance" && origin ? dist
    : q.q ? Prisma.sql`(-1 * ${rank})::float8`
    : origin ? dist
    : Prisma.sql`(-1 * extract(epoch from l.published_at))::float8`;

  // Original demo artwork was keyed by the listing slug. New photos use distinct keys.
  const legacyHash = Prisma.sql`encode(sha256(convert_to(l.slug, 'UTF8')), 'hex')`;
  const photoFilter = q.withPhoto
    ? Prisma.sql`AND m.object_key <> concat('listing-photos/', left(${legacyHash}, 8), '-0000-4000-8000-', substr(${legacyHash}, 9, 12), '.webp')`
    : Prisma.empty;
  const page: Prisma.Sql[] = [];
  if (q.withPhoto) page.push(Prisma.sql`photo IS NOT NULL`);
  if (q.cursor) {
    const [k, id] = decodeCursor(q.cursor);
    page.push(Prisma.sql`(sort_key, id) > (${k}::float8, ${id}::uuid)`);
  }

  const rows = await prisma.$queryRaw<Row[]>`
    WITH hits AS (
      SELECT l.id, l.slug, l.title_en, l.title_ur, l.hourly_rate, l.daily_rate, l.deposit, l.delivery, l.self_pickup,
             b.city, b.area, o.name AS owner_name, c.slug AS cat_slug, c.name_en AS cat_en, c.name_ur AS cat_ur,
             (SELECT m.object_key FROM listing_media m WHERE m.listing_id = l.id ${photoFilter} ORDER BY m.sort_order, m.created_at LIMIT 1) AS photo,
             ${dist} AS dist_m,
             coalesce(${sortKey}, 0)::float8 AS sort_key
      FROM listings l
      JOIN branches b ON b.id = l.branch_id
      JOIN organizations o ON o.id = l.organization_id
      LEFT JOIN categories c ON c.id = l.category_id
      WHERE ${Prisma.join(where, " AND ")}
    )
    SELECT * FROM hits
    ${page.length ? Prisma.sql`WHERE ${Prisma.join(page, " AND ")}` : Prisma.empty}
    ORDER BY sort_key, id
    LIMIT ${q.limit + 1}`;

  const more = rows.length > q.limit;
  const items = rows.slice(0, q.limit);
  const last = items.at(-1);
  res.json({
    items: items.map(toCard),
    nextCursor: more && last ? encodeCursor(last.sort_key, last.id) : null,
    // Lets the UI offer a wider radius instead of a dead end (with the user's consent).
    applied: { city: city?.slug ?? null, radiusKm: usingGps ? q.radiusKm : null, sort: q.sort },
  });
});

catalog.get("/listings/:slug", async (req, res) => {
  const l = await prisma.listing.findUnique({
    where: { slug: String(req.params.slug) },
    include: {
      branch: { select: { city: true, area: true } },
      organization: { select: { name: true, ownerType: true, approvalStatus: true, suspendedAt: true } },
      category: { select: { slug: true, nameEn: true, nameUr: true } },
      media: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { objectKey: true } },
      _count: { select: { units: { where: { status: "READY" } } } },
    },
  });
  const visible = l && l.status === "PUBLISHED" && l.organization.approvalStatus === "APPROVED" && !l.organization.suspendedAt;
  if (!l || !visible) {
    // Previously saved but now unavailable listings are flagged, not silently hidden.
    const archived = l && req.user && (await prisma.favorite.findUnique({ where: { userId_listingId: { userId: req.user.id, listingId: l.id } } }));
    throw new AppError("NOT_FOUND", archived ? "This listing is no longer available" : "Listing not found");
  }
  const saved = req.user
    ? !!(await prisma.favorite.findUnique({ where: { userId_listingId: { userId: req.user.id, listingId: l.id } } }))
    : false;
  const photos = l.media.map((m) => `/media/${m.objectKey}`);
  const body: ListingDetail = {
    id: l.id, slug: l.slug, titleEn: l.titleEn, titleUr: l.titleUr, category: l.category,
    city: l.branch.city, area: l.branch.area, distanceKm: null,
    hourlyRate: l.hourlyRate, dailyRate: l.dailyRate, deposit: l.deposit, delivery: l.delivery, selfPickup: l.selfPickup,
    photo: photos[0] ?? null, photos, ownerName: l.organization.name, ownerType: l.organization.ownerType, rating: null,
    description: l.description, specs: l.specs as Record<string, string>, accessories: l.accessories,
    deliveryFee: l.deliveryFee, minDurationMinutes: l.minDurationMinutes, unitCount: l._count.units, saved,
  };
  res.json(body);
});

/**
 * Listing photos. Unpublished photos are private to the owning organization and platform admins.
 * Verification documents are never served from here.
 */
catalog.get("/media/listing-photos/:file", async (req, res) => {
  const key = `listing-photos/${String(req.params.file)}`;
  const m = await prisma.listingMedia.findUnique({
    where: { objectKey: key },
    include: { listing: { select: { status: true, organizationId: true } } },
  });
  if (!m) throw new AppError("NOT_FOUND", "Not found");
  const isPublic = m.listing.status === "PUBLISHED";
  if (!isPublic && !req.user?.platformRoles.includes("ADMIN")) {
    const member = req.user && (await prisma.membership.findUnique({ where: { userId_organizationId: { userId: req.user.id, organizationId: m.listing.organizationId } } }));
    if (!member) throw new AppError("NOT_FOUND", "Not found");
  }
  res.setHeader("Content-Type", "image/webp");
  res.setHeader("Cache-Control", isPublic ? "public, max-age=86400, immutable" : "private, no-store");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  res.send(await getObject(key));
});
