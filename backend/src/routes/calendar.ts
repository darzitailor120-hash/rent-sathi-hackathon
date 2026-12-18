// Owner calendar: per-unit allocations, plus maintenance and manual blocks with a conflict preview.
import express, { Router } from "express";
import { blockInputSchema, calendarQuerySchema } from "@rentsathi/shared";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";
import { assertOrgAccess, scopedBranchIds } from "../lib/authz";
import { audit } from "../lib/audit";
import { ACTIVE_STATES, isOverlapError, overlapConflict } from "../lib/availability";

export const calendar = Router();
calendar.use("/owner/calendar", requireAuth);
calendar.use("/owner/blocks", requireAuth);

const rid = (req: express.Request) => String(req.id);

calendar.get("/owner/calendar", async (req, res) => {
  const q = calendarQuerySchema.parse(req.query);
  const branches = await scopedBranchIds(req.user!.id, q.organizationId, rid(req));
  if (q.branchId && !branches.includes(q.branchId)) {
    await assertOrgAccess(req.user!.id, q.organizationId, { branchId: q.branchId, requestId: rid(req) });
  }
  const branchIds = q.branchId ? [q.branchId] : branches;
  const units = await prisma.unit.findMany({
    where: {
      organizationId: q.organizationId,
      status: { not: "RETIRED" },
      listing: { branchId: { in: branchIds }, status: { not: "ARCHIVED" }, ...(q.listingId ? { id: q.listingId } : {}) },
    },
    select: { id: true, assetTag: true, status: true, condition: true, listing: { select: { id: true, slug: true, titleEn: true, titleUr: true, branchId: true, media: { select: { objectKey: true }, orderBy: { sortOrder: "asc" }, take: 1 } } } },
    orderBy: [{ listing: { titleEn: "asc" } }, { assetTag: "asc" }],
    take: 300,
  });
  const allocations = await prisma.allocation.findMany({
    where: {
      unitId: { in: units.map((u) => u.id) },
      state: { in: [...ACTIVE_STATES] },
      occupiedFrom: { lt: q.to },
      occupiedUntil: { gt: q.from },
    },
    select: {
      id: true, unitId: true, state: true, occupiedFrom: true, occupiedUntil: true, reason: true, version: true,
      booking: { select: { id: true, reference: true, status: true, startAt: true, endAt: true, renter: { select: { name: true } } } },
    },
    orderBy: { occupiedFrom: "asc" },
  });
  res.json({
    units: units.map(({ listing: { media, ...listing }, ...u }) => ({ ...u, listing: { ...listing, cover: media[0] ? `/media/${media[0].objectKey}` : null } })),
    allocations: allocations.map(({ booking, ...a }) => ({ ...a, booking: booking && { ...booking, renter: booking.renter.name } })),
    from: q.from, to: q.to,
  });
});

/** Units the caller may block, or 404 for any unit outside their scope. */
async function loadScopedUnits(userId: string, unitIds: string[], requestId: string) {
  const units = await prisma.unit.findMany({
    where: { id: { in: unitIds } },
    select: { id: true, organizationId: true, assetTag: true, status: true, listing: { select: { branchId: true, titleEn: true } } },
  });
  if (units.length !== new Set(unitIds).size) throw new AppError("NOT_FOUND", "Not found");
  for (const u of units) await assertOrgAccess(userId, u.organizationId, { branchId: u.listing.branchId, requestId });
  if (new Set(units.map((u) => u.organizationId)).size > 1) throw new AppError("VALIDATION_FAILED", "Units must belong to one supplier");
  if (units.some((u) => u.status === "RETIRED")) throw new AppError("VALIDATION_FAILED", "Retired units cannot be scheduled", { unitIds: ["Retired unit"] });
  return units;
}

calendar.post("/owner/blocks", async (req, res) => {
  const input = blockInputSchema.parse(req.body);
  const units = await loadScopedUnits(req.user!.id, input.unitIds, rid(req));

  // Preview: everything this block would collide with. Shown to the owner before saving.
  const conflicts = await prisma.allocation.findMany({
    where: { unitId: { in: input.unitIds }, state: { in: [...ACTIVE_STATES] }, occupiedFrom: { lt: input.until }, occupiedUntil: { gt: input.from } },
    select: { id: true, unitId: true, state: true, occupiedFrom: true, occupiedUntil: true, reason: true },
    orderBy: { occupiedFrom: "asc" },
  });
  if (input.dryRun) {
    res.json({ conflicts, ok: conflicts.length === 0 });
    return;
  }
  if (conflicts.length) {
    res.status(409).json({ code: "CONFLICT", message: "This time overlaps existing bookings or blocks.", conflicts, requestId: rid(req) });
    return;
  }

  const orgId = units[0]!.organizationId;
  try {
    const created = await prisma.$transaction(async (tx) => {
      const rows = [];
      // Stable order, so two owners blocking overlapping sets can't deadlock.
      for (const unitId of [...input.unitIds].sort()) {
        rows.push(await tx.allocation.create({
          data: { organizationId: orgId, unitId, state: input.kind, occupiedFrom: input.from, occupiedUntil: input.until, reason: input.reason ?? null, createdById: req.user!.id },
        }));
      }
      await audit({ actorId: req.user!.id, action: "calendar.block", targetType: "organization", targetId: orgId, change: { kind: input.kind, units: input.unitIds, from: input.from.toISOString(), until: input.until.toISOString() }, correlationId: rid(req) }, tx);
      return rows;
    });
    res.status(201).json({ items: created });
  } catch (e) {
    // Someone else took the slot between the check and the insert: the database constraint decides.
    if (isOverlapError(e)) throw overlapConflict();
    throw e;
  }
});

/** Removing a block keeps it as history (RELEASED). Bookings can't be removed here. */
calendar.delete("/owner/blocks/:id", async (req, res) => {
  const a = await prisma.allocation.findUnique({
    where: { id: String(req.params.id) },
    include: { unit: { select: { listing: { select: { branchId: true } } } } },
  });
  if (!a) throw new AppError("NOT_FOUND", "Not found");
  await assertOrgAccess(req.user!.id, a.organizationId, { branchId: a.unit.listing.branchId, requestId: rid(req) });
  if (a.state !== "MAINTENANCE" && a.state !== "BLOCKED") throw new AppError("CONFLICT", "Only maintenance and blocked time can be removed here");
  const { count } = await prisma.allocation.updateMany({ where: { id: a.id, version: a.version }, data: { state: "RELEASED", version: { increment: 1 } } });
  if (!count) throw new AppError("CONFLICT", "This block was changed by someone else. Reload and try again.");
  await audit({ actorId: req.user!.id, action: "calendar.unblock", targetType: "allocation", targetId: a.id, correlationId: rid(req) });
  res.status(204).end();
});
