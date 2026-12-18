// Packages (kits): owner management and the public package pages.
import express, { Router } from "express";
import { z } from "zod";
import type { Package, PackageItem, Prisma } from "@prisma/client";
import {
  cityBySlug, packageInputSchema, packageIssues, quotePackage, updatePackageSchema, windowQuerySchema,
  type PackageView,
} from "@rentsathi/shared";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";
import { assertOrgAccess, scopedBranchIds } from "../lib/authz";
import { audit } from "../lib/audit";
import { CARD_INCLUDE, isVisible, toCard, VISIBLE_LISTING } from "../lib/cards";
import { componentFit, loadBusy, nextCommonSlot, readyUnitsByListing } from "../lib/availability";
import { uniqueSlug } from "./owner";

export const packages = Router();
packages.use("/owner/packages", requireAuth);

const rid = (req: express.Request) => String(req.id);

const ITEM_LISTING = {
  select: {
    id: true, titleEn: true, titleUr: true, status: true, hourlyRate: true, dailyRate: true, deposit: true,
    minDurationMinutes: true, branchId: true,
  },
} as const;

/** Every item must be a non-archived listing of the same supplier and branch. No nested packages exist by design. */
async function validateItems(orgId: string, branchId: string, items: { listingId: string }[]) {
  if (!items.length) return;
  const listings = await prisma.listing.findMany({ where: { id: { in: items.map((i) => i.listingId) } }, select: { id: true, organizationId: true, branchId: true, status: true } });
  const bad = items.filter((i) => {
    const l = listings.find((x) => x.id === i.listingId);
    return !l || l.organizationId !== orgId || l.branchId !== branchId || l.status === "ARCHIVED";
  });
  if (bad.length) throw new AppError("VALIDATION_FAILED", "Some items can't be added", { items: ["Choose items from this branch that are not archived"] });
}

async function loadManagedPackage(userId: string, id: string, requestId: string) {
  const p = await prisma.package.findUnique({ where: { id }, include: { items: { include: { listing: ITEM_LISTING }, orderBy: { listing: { titleEn: "asc" } } } } });
  if (!p) throw new AppError("NOT_FOUND", "Not found");
  await assertOrgAccess(userId, p.organizationId, { branchId: p.branchId, requestId });
  return p;
}

type WithItems = Package & { items: (PackageItem & { listing: { status: string; titleEn: string } })[] };

/** Publish needs a valid package whose required items are all live listings. */
function publishProblems(p: WithItems) {
  const issues = packageIssues(p);
  const notLive = p.items.filter((i) => !i.optional && i.listing.status !== "PUBLISHED");
  if (notLive.length) issues.push({ field: "items", message: `These items must be published first: ${notLive.map((i) => i.listing.titleEn).join(", ")}` });
  return issues;
}

// ======================= Owner =======================

packages.get("/owner/packages", async (req, res) => {
  const organizationId = z.string().uuid().parse(req.query.organizationId);
  const branchIds = await scopedBranchIds(req.user!.id, organizationId, rid(req));
  const items = await prisma.package.findMany({
    where: { organizationId, branchId: { in: branchIds }, status: { not: "ARCHIVED" } },
    include: { items: { include: { listing: { select: { ...ITEM_LISTING.select, slug: true, media: { select: { objectKey: true }, orderBy: { sortOrder: "asc" }, take: 1 } } } } } },
    orderBy: { updatedAt: "desc" },
  });
  res.json({
    items: items.map((p) => {
      const required = p.items.filter((i) => !i.optional);
      // Rent for one day before the package discount; null when an item has no daily rate.
      const daily = required.length && required.every((i) => i.listing.dailyRate) ? required.reduce((s, i) => s + i.quantity * i.listing.dailyRate!, 0) : null;
      return {
        ...p,
        items: p.items.map(({ listing: { media: _media, ...listing }, ...i }) => ({ ...i, listing })),
        photos: p.items.flatMap((i) => (i.listing.media[0] ? [{ path: `/media/${i.listing.media[0].objectKey}`, slug: i.listing.slug }] : [])).slice(0, 3),
        dailyRent: daily, dailyPrice: daily === null ? null : daily - Math.floor((daily * p.discountBps) / 10_000),
      };
    }),
  });
});

packages.get("/owner/packages/:id", async (req, res) => {
  const p = await loadManagedPackage(req.user!.id, String(req.params.id), rid(req));
  res.json({ ...p, issues: publishProblems(p) });
});

packages.post("/owner/packages", async (req, res) => {
  const input = packageInputSchema.parse(req.body);
  const branch = await prisma.branch.findUnique({ where: { id: input.branchId }, select: { organizationId: true } });
  if (!branch) throw new AppError("NOT_FOUND", "Not found");
  await assertOrgAccess(req.user!.id, branch.organizationId, { branchId: input.branchId, requestId: rid(req) });
  await validateItems(branch.organizationId, input.branchId, input.items);
  const { items, ...data } = input;
  const created = await prisma.$transaction(async (tx) => {
    const p = await tx.package.create({
      data: { ...data, organizationId: branch.organizationId, slug: uniqueSlug(input.titleEn), items: { create: items } },
    });
    await audit({ actorId: req.user!.id, action: "package.create", targetType: "package", targetId: p.id, correlationId: rid(req) }, tx);
    return p;
  });
  res.status(201).json(await loadManagedPackage(req.user!.id, created.id, rid(req)));
});

packages.patch("/owner/packages/:id", async (req, res) => {
  const input = updatePackageSchema.parse(req.body);
  const p = await loadManagedPackage(req.user!.id, String(req.params.id), rid(req));
  if (p.status === "ARCHIVED") throw new AppError("CONFLICT", "Archived packages can't be edited");
  const { version, items, ...data } = input;
  if (items) await validateItems(p.organizationId, p.branchId, items);

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.package.updateMany({ where: { id: p.id, version }, data: { ...data, version: { increment: 1 } } });
    if (!count) throw new AppError("CONFLICT", "This package was changed by someone else. Reload and try again.");
    if (items) {
      await tx.packageItem.deleteMany({ where: { packageId: p.id } });
      await tx.packageItem.createMany({ data: items.map((i) => ({ ...i, packageId: p.id })) });
    }
    // A live package must stay valid after the edit; otherwise the whole edit is rolled back.
    if (p.status === "PUBLISHED") {
      const after = await tx.package.findUniqueOrThrow({ where: { id: p.id }, include: { items: { include: { listing: ITEM_LISTING } } } });
      const problems = publishProblems(after);
      if (problems.length) throw new AppError("VALIDATION_FAILED", "A published package must stay complete. Pause it first.", { [problems[0]!.field]: problems.map((x) => x.message) });
    }
    await audit({ actorId: req.user!.id, action: "package.update", targetType: "package", targetId: p.id, change: { fields: Object.keys(input).filter((k) => k !== "version") }, correlationId: rid(req) }, tx);
  });
  res.json(await loadManagedPackage(req.user!.id, p.id, rid(req)));
});

const ACTIONS = {
  publish: { from: ["DRAFT", "PAUSED"], to: "PUBLISHED" },
  pause: { from: ["PUBLISHED"], to: "PAUSED" },
  archive: { from: ["DRAFT", "PUBLISHED", "PAUSED"], to: "ARCHIVED" },
} as const;

for (const [action, rule] of Object.entries(ACTIONS)) {
  packages.post(`/owner/packages/:id/${action}`, async (req, res) => {
    const p = await loadManagedPackage(req.user!.id, String(req.params.id), rid(req));
    if (!(rule.from as readonly string[]).includes(p.status)) throw new AppError("CONFLICT", `Can't ${action} a package that is ${p.status.toLowerCase()}`);
    if (rule.to === "PUBLISHED") {
      const problems = publishProblems(p);
      if (problems.length) {
        const fe: Record<string, string[]> = {};
        for (const x of problems) (fe[x.field] ??= []).push(x.message);
        throw new AppError("VALIDATION_FAILED", "Fix these before publishing", fe);
      }
    }
    const { count } = await prisma.package.updateMany({ where: { id: p.id, version: p.version }, data: { status: rule.to, version: { increment: 1 } } });
    if (!count) throw new AppError("CONFLICT", "This package was changed by someone else. Reload and try again.");
    await audit({ actorId: req.user!.id, action: `package.${action}`, targetType: "package", targetId: p.id, correlationId: rid(req) });
    res.json(await loadManagedPackage(req.user!.id, p.id, rid(req)));
  });
}

// ======================= Public =======================

const PUBLIC_INCLUDE = {
  branch: { select: { city: true, area: true } },
  organization: { select: { name: true, approvalStatus: true, suspendedAt: true } },
  items: { include: { listing: { include: CARD_INCLUDE } } },
} satisfies Prisma.PackageInclude;
type PublicPackage = Prisma.PackageGetPayload<{ include: typeof PUBLIC_INCLUDE }>;

/** Live package: published, supplier live, every required item live. Hidden optional extras are dropped. */
export function publicPackage(p: PublicPackage | null) {
  if (!p || p.status !== "PUBLISHED" || p.organization.approvalStatus !== "APPROVED" || p.organization.suspendedAt) return null;
  if (p.items.some((i) => !i.optional && !isVisible(i.listing))) return null;
  return { ...p, items: p.items.filter((i) => isVisible(i.listing)) };
}

export const PUBLIC_PACKAGE_WHERE = {
  status: "PUBLISHED",
  organization: { approvalStatus: "APPROVED", suspendedAt: null },
  // No required item may be hidden.
  items: { none: { optional: false, listing: { NOT: VISIBLE_LISTING } } },
} satisfies Prisma.PackageWhereInput;
export { PUBLIC_INCLUDE };

const lineOf = (i: PublicPackage["items"][number]) => ({
  listingId: i.listingId, quantity: i.quantity, optional: i.optional, deposit: i.listing.deposit,
  hourlyRate: i.listing.hourlyRate, dailyRate: i.listing.dailyRate, minDurationMinutes: i.listing.minDurationMinutes,
});

packages.get("/packages", async (req, res) => {
  const q = z.object({ city: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(24).default(8) }).strict().parse(req.query);
  const city = q.city ? cityBySlug(q.city) : undefined;
  const rows = await prisma.package.findMany({
    where: { ...PUBLIC_PACKAGE_WHERE, ...(city ? { branch: { city: city.nameEn } } : {}) },
    include: PUBLIC_INCLUDE,
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: q.limit,
  });
  const items = rows.map(publicPackage).filter((p) => p !== null).map((p) => {
    // "From" price: required items for one day, after the package discount.
    const quote = quotePackage(p.items.map(lineOf), p.discountBps, 24 * 60);
    return {
      id: p.id, slug: p.slug, titleEn: p.titleEn, titleUr: p.titleUr, discountBps: p.discountBps,
      city: p.branch.city, area: p.branch.area, ownerName: p.organization.name,
      itemCount: p.items.filter((i) => !i.optional).reduce((s, i) => s + i.quantity, 0),
      fromPrice: quote.rentAfterDiscount, deposit: quote.deposit,
      photos: p.items.map((i) => toCard(i.listing)).filter((c) => c.photo).slice(0, 3).map((c) => ({ path: c.photo!, slug: c.slug })),
    };
  });
  res.json({ items });
});

async function loadPublic(slug: string) {
  const p = publicPackage(await prisma.package.findUnique({ where: { slug }, include: PUBLIC_INCLUDE }));
  if (!p) throw new AppError("NOT_FOUND", "Not found");
  return p;
}

packages.get("/packages/:slug", async (req, res) => {
  const p = await loadPublic(String(req.params.slug));
  const ready = await readyUnitsByListing(p.items.map((i) => i.listingId));
  const view: PackageView = {
    id: p.id, slug: p.slug, titleEn: p.titleEn, titleUr: p.titleUr, description: p.description, discountBps: p.discountBps,
    city: p.branch.city, area: p.branch.area, ownerName: p.organization.name,
    components: p.items
      .sort((a, b) => Number(a.optional) - Number(b.optional) || a.listing.titleEn.localeCompare(b.listing.titleEn))
      .map((i) => ({ listing: toCard(i.listing), quantity: i.quantity, optional: i.optional, readyUnits: ready.get(i.listingId)!.length })),
  };
  res.json(view);
});

/**
 * Price and availability for a rental window. When any component is short, names it and finds the
 * next start time when every component fits.
 */
packages.get("/packages/:slug/availability", async (req, res) => {
  const { extras, ...win } = z.object({ start: z.string(), end: z.string(), extras: z.string().optional() }).strict().parse(req.query);
  const w = windowQuerySchema.parse(win);
  const p = await loadPublic(String(req.params.slug));
  const chosen = (extras ?? "").split(",").filter((id) => p.items.some((i) => i.optional && i.listingId === id));
  const lines = p.items.filter((i) => !i.optional || chosen.includes(i.listingId));

  const ready = await readyUnitsByListing(lines.map((i) => i.listingId));
  const components = lines.map((i) => ({
    id: i.listingId, quantity: i.quantity, unitIds: ready.get(i.listingId)!,
    prepBufferMinutes: i.listing.prepBufferMinutes, turnaroundMinutes: i.listing.turnaroundMinutes,
  }));
  const durationMs = w.end.getTime() - w.start.getTime();
  const allUnits = components.flatMap((c) => c.unitIds);
  const busy = await loadBusy(allUnits, new Date(w.start.getTime() - 86_400_000), new Date(w.end.getTime() + 31 * 86_400_000));
  const fit = componentFit(components, busy, w.start, w.end);
  const ok = fit.every((f) => f.ok);
  const quote = quotePackage(p.items.map(lineOf), p.discountBps, Math.round(durationMs / 60_000), chosen);
  res.json({
    ok,
    components: fit.map((f) => ({ listingId: f.id, needed: f.needed, free: f.ok ? f.needed : f.free, ok: f.ok })),
    quote,
    nextSlot: ok ? null : nextCommonSlot(components, busy, w.start, durationMs),
  });
});
