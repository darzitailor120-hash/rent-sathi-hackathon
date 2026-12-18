// Demo packages and calendar blocks. Safe to run again: packages upsert by slug and blocks are skipped if present.
import type { PrismaClient } from "@prisma/client";

interface PackageSeed {
  slug: string; titleEn: string; titleUr: string; description: string; discountBps: number;
  items: { listing: string; quantity: number; optional?: boolean }[];
}

export const PACKAGES: PackageSeed[] = [
  {
    slug: "seminar-kit-bwp", titleEn: "Seminar kit: projector, screen and sound", titleUr: "سیمینار کٹ: پروجیکٹر، اسکرین اور ساؤنڈ",
    description: "Everything for a classroom, seminar or office presentation. Add the speaker pair for halls over 50 people.",
    discountBps: 1000,
    items: [
      { listing: "epson-3500-projector-bwp", quantity: 1 },
      { listing: "tripod-screen-100in-bwp", quantity: 1 },
      { listing: "jbl-partybox-pair-bwp", quantity: 1, optional: true },
    ],
  },
  {
    slug: "mehndi-night-kit-bwp", titleEn: "Mehndi night kit: sound, lights and 100 chairs", titleUr: "مہندی نائٹ کٹ: ساؤنڈ، لائٹس اور 100 کرسیاں",
    description: "Speakers with wireless mics, colour stage lights and 100 chairs for a home or lawn mehndi. Add coolers for summer.",
    discountBps: 1200,
    items: [
      { listing: "jbl-partybox-pair-bwp", quantity: 1 },
      { listing: "led-par-lights-8-bwp", quantity: 1 },
      { listing: "chairs-50-bwp", quantity: 2 },
      { listing: "air-cooler-large-bwp", quantity: 2, optional: true },
    ],
  },
  {
    slug: "video-shoot-kit-lhr", titleEn: "Video shoot kit: full-frame camera and two tripods", titleUr: "ویڈیو شوٹ کٹ: فل فریم کیمرہ اور دو ٹرائی پوڈ",
    description: "A Sony A7 III with lens plus two fluid-head tripods for interviews and two-angle shoots.",
    discountBps: 800,
    items: [
      { listing: "sony-a7iii-kit-lhr", quantity: 1 },
      { listing: "tripod-manfrotto-lhr", quantity: 2 },
    ],
  },
];

const BLOCKS = [
  { listing: "epson-3500-projector-bwp", kind: "MAINTENANCE" as const, startDays: 0, days: 3, reason: "Seed: lamp replacement" },
  { listing: "chairs-50-bwp", kind: "BLOCKED" as const, startDays: 5, days: 2, reason: "Seed: lent to a family event" },
];

/** Midnight Pakistan time, `days` from today. */
function pkMidnight(days: number) {
  const local = new Date(Date.now() + 5 * 3_600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days) - 5 * 3_600_000);
}

export async function seedPlanning(prisma: PrismaClient) {
  for (const p of PACKAGES) {
    const listings = await prisma.listing.findMany({ where: { slug: { in: p.items.map((i) => i.listing) } } });
    const bySlug = new Map(listings.map((l) => [l.slug, l]));
    const first = bySlug.get(p.items[0]!.listing)!;
    const { items, slug, ...data } = p;
    const pkg = await prisma.package.upsert({
      where: { slug },
      update: {},
      create: { slug, ...data, organizationId: first.organizationId, branchId: first.branchId, status: "PUBLISHED" },
    });
    for (const i of items) {
      const listingId = bySlug.get(i.listing)!.id;
      await prisma.packageItem.upsert({
        where: { packageId_listingId: { packageId: pkg.id, listingId } },
        update: {},
        create: { packageId: pkg.id, listingId, quantity: i.quantity, optional: i.optional ?? false },
      });
    }
  }

  let blocks = 0;
  for (const b of BLOCKS) {
    const unit = await prisma.unit.findFirstOrThrow({ where: { listing: { slug: b.listing } }, orderBy: { assetTag: "asc" } });
    const exists = await prisma.allocation.findFirst({ where: { unitId: unit.id, reason: b.reason, state: { not: "RELEASED" } } });
    if (exists) continue;
    const from = pkMidnight(b.startDays);
    try {
      await prisma.allocation.create({
        data: { organizationId: unit.organizationId, unitId: unit.id, state: b.kind, occupiedFrom: from, occupiedUntil: new Date(from.getTime() + b.days * 86_400_000), reason: b.reason },
      });
      blocks++;
    } catch {
      // Overlaps something the owner already scheduled: leave their calendar alone.
    }
  }
  return { packages: PACKAGES.length, blocks };
}
