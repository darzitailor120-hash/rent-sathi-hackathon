import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";
import { requirePlatformRole } from "../lib/authz";
import { audit } from "../lib/audit";

// Admin management: suppliers (suspend / reactivate), user accounts (block / unblock) and every booking.
export const adminManage = Router();
const guard = [requireAuth, requirePlatformRole("ADMIN")];
adminManage.use("/admin/suppliers", ...guard);
adminManage.use("/admin/users", ...guard);
adminManage.use("/admin/bookings", ...guard);

const LIVE = ["CONFIRMED", "READY", "ACTIVE", "INSPECTION", "DISPUTED", "SETTLING", "COMPLETED"] as const;
const reasonSchema = z.object({ reason: z.string().trim().min(5, "Give a reason of at least 5 characters").max(500) });
const thumb = (keys: { objectKey: string }[]) => (keys[0] ? `/media/${keys[0].objectKey}` : null);

/** Audit trail for one target, newest first, with the actor's name. */
async function history(targetType: string, targetIds: string[], take = 15) {
  const rows = await prisma.auditEvent.findMany({
    where: { targetType, targetId: { in: targetIds } }, orderBy: { createdAt: "desc" }, take,
    select: { id: true, action: true, reason: true, actorId: true, createdAt: true },
  });
  const actors = await prisma.user.findMany({ where: { id: { in: rows.flatMap((r) => (r.actorId ? [r.actorId] : [])) } }, select: { id: true, name: true } });
  return rows.map((r) => ({ ...r, actor: actors.find((a) => a.id === r.actorId)?.name ?? null }));
}

// ---------- Suppliers ----------

adminManage.get("/admin/suppliers", async (_req, res) => {
  const orgs = await prisma.organization.findMany({
    where: { approvalStatus: { not: "DRAFT" } },
    orderBy: { createdAt: "desc" },
    take: 500,
    include: {
      branches: { select: { city: true } },
      memberships: { where: { role: "OWNER" }, take: 1, select: { user: { select: { id: true, name: true, email: true, status: true } } } },
      _count: { select: { listings: { where: { status: "PUBLISHED" } }, bookings: true } },
    },
  });
  const revenue = await prisma.booking.groupBy({ by: ["organizationId"], where: { status: { in: [...LIVE] } }, _sum: { total: true } });
  res.json({
    items: orgs.map((o) => ({
      id: o.id, name: o.name, ownerType: o.ownerType, contactEmail: o.contactEmail, contactPhone: o.contactPhone,
      approvalStatus: o.approvalStatus, suspendedAt: o.suspendedAt, suspendedForDues: o.suspendedForDues, createdAt: o.createdAt,
      cities: [...new Set(o.branches.map((b) => b.city))],
      owner: o.memberships[0]?.user ?? null,
      liveListings: o._count.listings, bookings: o._count.bookings,
      revenue: revenue.find((r) => r.organizationId === o.id)?._sum.total ?? 0,
    })),
  });
});

adminManage.get("/admin/suppliers/:id", async (req, res) => {
  const id = String(req.params.id);
  const o = await prisma.organization.findUnique({
    where: { id },
    include: {
      branches: { select: { id: true, name: true, city: true, area: true, addressLine: true, serviceRadiusM: true } },
      memberships: { select: { role: true, user: { select: { id: true, name: true, email: true, status: true, createdAt: true } } } },
      verificationFiles: { select: { id: true, kind: true, mimeType: true, sizeBytes: true } },
      listings: {
        orderBy: { updatedAt: "desc" }, take: 100,
        select: { id: true, slug: true, titleEn: true, status: true, dailyRate: true, updatedAt: true, category: { select: { nameEn: true } },
          media: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 1, select: { objectKey: true } }, _count: { select: { units: true } } },
      },
    },
  });
  if (!o) throw new AppError("NOT_FOUND", "Supplier not found");
  const [bookings, stats, byStatus, events] = await Promise.all([
    prisma.booking.findMany({
      where: { organizationId: id }, orderBy: { createdAt: "desc" }, take: 50,
      select: { id: true, reference: true, status: true, total: true, createdAt: true, startAt: true, renter: { select: { name: true, email: true } } },
    }),
    prisma.booking.aggregate({ where: { organizationId: id, status: { in: [...LIVE] } }, _sum: { total: true }, _count: { _all: true } }),
    prisma.booking.groupBy({ by: ["status"], where: { organizationId: id }, _count: { _all: true } }),
    history("organization", [id]),
  ]);
  const { listings, ...org } = o;
  res.json({
    ...org,
    listings: listings.map(({ media, ...l }) => ({ ...l, photo: thumb(media) })),
    bookings,
    stats: { revenue: stats._sum.total ?? 0, liveBookings: stats._count._all, byStatus: byStatus.map((s) => ({ status: s.status, count: s._count._all })) },
    history: events,
  });
});

adminManage.post("/admin/suppliers/:id/suspend", async (req, res) => {
  const id = String(req.params.id);
  const { reason } = reasonSchema.parse(req.body);
  const o = await prisma.organization.findUnique({ where: { id } });
  if (!o) throw new AppError("NOT_FOUND", "Supplier not found");
  if (o.suspendedAt) throw new AppError("CONFLICT", "This supplier is already suspended");
  await prisma.$transaction(async (tx) => {
    await tx.organization.update({ where: { id }, data: { suspendedAt: new Date(), version: { increment: 1 } } });
    await audit({ actorId: req.user!.id, action: "organization.suspend", targetType: "organization", targetId: id, reason, correlationId: String(req.id) }, tx);
  });
  res.json({ suspended: true });
});

adminManage.post("/admin/suppliers/:id/reactivate", async (req, res) => {
  const id = String(req.params.id);
  const o = await prisma.organization.findUnique({ where: { id } });
  if (!o) throw new AppError("NOT_FOUND", "Supplier not found");
  if (!o.suspendedAt) throw new AppError("CONFLICT", "This supplier is not suspended");
  await prisma.$transaction(async (tx) => {
    // An admin can lift a dues suspension by hand; it comes back if the owner is still over the limit at their next charge.
    await tx.organization.update({ where: { id }, data: { suspendedAt: null, suspendedForDues: false, version: { increment: 1 } } });
    await audit({ actorId: req.user!.id, action: "organization.reactivate", targetType: "organization", targetId: id, correlationId: String(req.id) }, tx);
  });
  res.json({ suspended: false });
});

// ---------- User accounts ----------

adminManage.get("/admin/users", async (_req, res) => {
  const users = await prisma.user.findMany({
    where: { status: { not: "DELETED" } },
    orderBy: { createdAt: "desc" },
    take: 1000,
    select: {
      id: true, name: true, email: true, accountType: true, status: true, platformRoles: true, createdAt: true,
      memberships: { select: { role: true, organization: { select: { id: true, name: true } } } },
      _count: { select: { bookings: true } },
      sessions: { where: { revokedAt: null }, orderBy: { lastSeenAt: "desc" }, take: 1, select: { lastSeenAt: true } },
    },
  });
  res.json({
    items: users.map(({ sessions, _count, ...u }) => ({ ...u, bookings: _count.bookings, lastSeenAt: sessions[0]?.lastSeenAt ?? null })),
  });
});

adminManage.post("/admin/users/:id/block", async (req, res) => {
  const id = String(req.params.id);
  const { reason } = reasonSchema.parse(req.body);
  if (id === req.user!.id) throw new AppError("CONFLICT", "You can't block your own account");
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u || u.status === "DELETED") throw new AppError("NOT_FOUND", "Account not found");
  if (u.status === "SUSPENDED") throw new AppError("CONFLICT", "This account is already blocked");
  if (u.platformRoles.includes("ADMIN")) throw new AppError("CONFLICT", "Admins can't be blocked here");
  const signedOut = await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { status: "SUSPENDED", version: { increment: 1 } } });
    const { count } = await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit({ actorId: req.user!.id, action: "user.block", targetType: "user", targetId: id, reason, correlationId: String(req.id) }, tx);
    return count;
  });
  res.json({ blocked: true, signedOut });
});

adminManage.post("/admin/users/:id/unblock", async (req, res) => {
  const id = String(req.params.id);
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u || u.status === "DELETED") throw new AppError("NOT_FOUND", "Account not found");
  if (u.status !== "SUSPENDED") throw new AppError("CONFLICT", "This account is not blocked");
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { status: "ACTIVE", version: { increment: 1 } } });
    await audit({ actorId: req.user!.id, action: "user.unblock", targetType: "user", targetId: id, correlationId: String(req.id) }, tx);
  });
  res.json({ blocked: false });
});

// ---------- Bookings ----------

adminManage.get("/admin/bookings", async (_req, res) => {
  const items = await prisma.booking.findMany({
    orderBy: { createdAt: "desc" },
    take: 1000,
    select: {
      id: true, reference: true, status: true, total: true, paymentMethod: true, createdAt: true, startAt: true, endAt: true,
      renter: { select: { id: true, name: true, email: true } }, organization: { select: { id: true, name: true } }, branch: { select: { city: true } },
      _count: { select: { lines: true } },
    },
  });
  res.json({ items });
});

adminManage.get("/admin/bookings/:id", async (req, res) => {
  const id = String(req.params.id);
  const b = await prisma.booking.findUnique({
    where: { id },
    include: {
      renter: { select: { id: true, name: true, email: true, status: true, createdAt: true } },
      organization: { select: { id: true, name: true, contactEmail: true, contactPhone: true, suspendedAt: true } },
      branch: { select: { name: true, city: true, area: true, addressLine: true } },
      lines: { select: { id: true, listingId: true, title: true, quantity: true, method: true, rent: true, deposit: true, listing: { select: { slug: true, media: { orderBy: [{ sortOrder: "asc" }], take: 1, select: { objectKey: true } } } } } },
      events: { orderBy: { createdAt: "asc" }, select: { id: true, type: true, actorId: true, createdAt: true } },
      payments: { orderBy: { createdAt: "asc" }, select: { id: true, purpose: true, amount: true, provider: true, status: true, createdAt: true } },
      refunds: { orderBy: { createdAt: "asc" }, select: { id: true, amount: true, reason: true, status: true, attempts: true, lastError: true, createdAt: true } },
      disputes: { select: { id: true, status: true, reason: true, requestedAmount: true, awardedAmount: true, createdAt: true } },
    },
  });
  if (!b) throw new AppError("NOT_FOUND", "Booking not found");
  const actors = await prisma.user.findMany({ where: { id: { in: b.events.flatMap((e) => (e.actorId ? [e.actorId] : [])) } }, select: { id: true, name: true } });
  // The delivery address stays encrypted and the pickup code is never shown to staff.
  const { addressEnc: _a, handoverCodeEnc: _h, lines, events, ...rest } = b;
  res.json({
    ...rest,
    hasAddress: !!_a,
    lines: lines.map(({ listing, ...l }) => ({ ...l, slug: listing.slug, photo: thumb(listing.media) })),
    events: events.map((e) => ({ ...e, actor: actors.find((a) => a.id === e.actorId)?.name ?? null })),
  });
});
