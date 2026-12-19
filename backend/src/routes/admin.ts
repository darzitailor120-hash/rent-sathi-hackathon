import { z } from "zod";
import { listingApprovalRequired } from "../lib/listing-settings";
import { commissionByOwner, commissionTiers, dueLimit, recordCommissionPayment, saveCommissionTiers, saveDueLimit } from "../lib/commission";
import { Router } from "express";
import { adminDecisionSchema, publicationIssues } from "@rentsathi/shared";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";
import { requirePlatformRole } from "../lib/authz";
import { audit } from "../lib/audit";
import { getObject } from "../lib/storage";

// TODO(phase 2b): require MFA for these routes once TOTP enrolment exists.
export const admin = Router();
admin.use("/admin", requireAuth, requirePlatformRole("ADMIN"));

admin.get("/admin/settings/listings", async (_req, res) => {
  res.json({ approvalRequired: await listingApprovalRequired() });
});

admin.patch("/admin/settings/listings", async (req, res) => {
  const data = z.object({ approvalRequired: z.boolean() }).strict().parse(req.body);
  await prisma.$transaction(async (tx) => {
    await tx.listingSettings.update({ where: { id: 1 }, data });
    await audit({
      actorId: req.user!.id, action: "settings.listing_approval", targetType: "listing_settings",
      change: data, correlationId: String(req.id),
    }, tx);
  });
  res.json(data);
});

// ---------- Commission ----------

const tierSchema = z.object({
  minRate: z.number().int().min(0).max(1_000_000_000),
  percentBps: z.number().int().min(0).max(5000),
}).strict();

admin.get("/admin/commission", async (_req, res) => {
  const [tiers, owners, limit] = await Promise.all([commissionTiers(), commissionByOwner(), dueLimit()]);
  res.json({ tiers, owners, dueLimit: limit });
});

/** Owners owing more than this (paisa) are suspended until they pay it down; 0 turns it off. Applies at once. */
admin.patch("/admin/settings/commission-limit", async (req, res) => {
  const { dueLimit: limit } = z.object({ dueLimit: z.number().int().min(0).max(1_000_000_000) }).strict().parse(req.body);
  res.json(await saveDueLimit(limit, (tx) => audit({
    actorId: req.user!.id, action: "settings.commission_due_limit", targetType: "commission_settings",
    change: { dueLimit: limit }, correlationId: String(req.id),
  }, tx)));
});

admin.put("/admin/settings/commission", async (req, res) => {
  const { tiers } = z.object({ tiers: z.array(tierSchema).min(1).max(10) }).strict().parse(req.body);
  const saved = await saveCommissionTiers(tiers, (tx) => audit({
    actorId: req.user!.id, action: "settings.commission_tiers", targetType: "commission_tiers",
    change: { tiers }, correlationId: String(req.id),
  }, tx));
  res.json({ tiers: saved });
});

/** Records commission an owner paid in (cash or transfer). The paymentId makes a retried click count once. */
admin.post("/admin/commission/:orgId/payments", async (req, res) => {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const { amount, paymentId } = z.object({ amount: z.number().int().min(1), paymentId: z.string().uuid() }).strict().parse(req.body);
  const result = await recordCommissionPayment(orgId, amount, paymentId, (tx) => audit({
    actorId: req.user!.id, action: "commission.payment_recorded", targetType: "organization", targetId: orgId,
    change: { amount, paymentId }, correlationId: String(req.id),
  }, tx));
  res.json(result);
});

// ---------- Supplier verification ----------

admin.get("/admin/verifications", async (req, res) => {
  const status = String(req.query.status ?? "SUBMITTED");
  if (!["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"].includes(status)) throw new AppError("VALIDATION_FAILED", "Unknown status");
  const items = await prisma.organization.findMany({
    where: { approvalStatus: status as "SUBMITTED" },
    orderBy: { updatedAt: "asc" },
    take: 100,
    include: {
      branches: { select: { id: true, name: true, city: true, area: true } },
      verificationFiles: { select: { id: true, kind: true, mimeType: true, sizeBytes: true, createdAt: true } },
      memberships: { where: { role: "OWNER" }, select: { user: { select: { name: true, email: true } } } },
    },
  });
  res.json({ items });
});

admin.post("/admin/verifications/:id/decision", async (req, res) => {
  const id = String(req.params.id);
  const { decision, reason } = adminDecisionSchema.parse(req.body);
  const org = await prisma.organization.findUnique({ where: { id } });
  if (!org) throw new AppError("NOT_FOUND", "Not found");
  if (org.approvalStatus !== "SUBMITTED") throw new AppError("CONFLICT", "Only submitted profiles can be decided");
  const updated = await prisma.$transaction(async (tx) => {
    const o = await tx.organization.update({
      where: { id },
      data: decision === "APPROVE"
        ? { approvalStatus: "APPROVED", rejectionReason: null, version: { increment: 1 } }
        : { approvalStatus: "REJECTED", rejectionReason: reason, version: { increment: 1 } },
    });
    await audit({ actorId: req.user!.id, action: `organization.${decision.toLowerCase()}`, targetType: "organization", targetId: id, reason, correlationId: String(req.id) }, tx);
    return o;
  });
  res.json(updated);
});

/** Short-lived, authorized download of a private verification document. Access is logged; contents are not. */
admin.get("/admin/verification-files/:fileId", async (req, res) => {
  const f = await prisma.verificationFile.findUnique({ where: { id: String(req.params.fileId) } });
  if (!f) throw new AppError("NOT_FOUND", "Not found");
  await audit({ actorId: req.user!.id, action: "verification_file.view", targetType: "verification_file", targetId: f.id, correlationId: String(req.id) });
  res.setHeader("Content-Type", f.mimeType);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Disposition", `inline; filename="document.${f.mimeType === "application/pdf" ? "pdf" : f.mimeType.split("/")[1]}"`);
  res.send(await getObject(f.objectKey));
});

// ---------- Listing moderation ----------

admin.get("/admin/listings", async (req, res) => {
  const status = String(req.query.status ?? "IN_REVIEW");
  if (!["IN_REVIEW", "PUBLISHED", "REJECTED", "PAUSED"].includes(status)) throw new AppError("VALIDATION_FAILED", "Unknown status");
  const items = await prisma.listing.findMany({
    where: { status: status as "IN_REVIEW" },
    orderBy: { updatedAt: "asc" },
    take: 100,
    include: {
      organization: { select: { name: true, approvalStatus: true } },
      branch: { select: { city: true, area: true } },
      category: { select: { nameEn: true } },
      media: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { objectKey: true } },
      _count: { select: { units: { where: { status: "READY" } } } },
    },
  });
  res.json({
    items: items.map(({ media, ...l }) => ({ ...l, photos: media.map((m) => `/media/${m.objectKey}`) })),
  });
});

admin.post("/admin/listings/:id/decision", async (req, res) => {
  const id = String(req.params.id);
  const { decision, reason } = adminDecisionSchema.parse(req.body);
  const l = await prisma.listing.findUnique({
    where: { id },
    include: { organization: true, _count: { select: { media: true, units: { where: { status: "READY" } } } } },
  });
  if (!l) throw new AppError("NOT_FOUND", "Not found");
  if (l.status !== "IN_REVIEW") throw new AppError("CONFLICT", "Only listings in review can be decided");
  if (decision === "APPROVE") {
    if (l.organization.approvalStatus !== "APPROVED" || l.organization.suspendedAt)
      throw new AppError("CONFLICT", "Owner is not approved or is suspended");
    const issues = publicationIssues({ ...l, photoCount: l._count.media, readyUnitCount: l._count.units });
    if (issues.length) throw new AppError("CONFLICT", `Listing is incomplete: ${issues.map((i) => i.message).join("; ")}`);
  }
  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.listing.update({
      where: { id, version: l.version, status: "IN_REVIEW" },
      data: decision === "APPROVE"
        ? { status: "PUBLISHED", publishedAt: l.publishedAt ?? new Date(), rejectionReason: null, version: { increment: 1 } }
        : { status: "REJECTED", rejectionReason: reason, version: { increment: 1 } },
    });
    await audit({ actorId: req.user!.id, action: `listing.${decision.toLowerCase()}`, targetType: "listing", targetId: id, reason, correlationId: String(req.id) }, tx);
    return u;
  });
  res.json(updated);
});

// ---------- Overview (admin home: KPIs, trend and recent activity) ----------

const LIVE = ["CONFIRMED", "READY", "ACTIVE", "INSPECTION", "DISPUTED", "SETTLING", "COMPLETED"] as const;
const DAY = 86_400_000;
/** Day key in Pakistan time (UTC+5, no DST). */
const pkDay = (d: Date) => new Date(d.getTime() + 5 * 3_600_000).toISOString().slice(0, 10);

admin.get("/admin/overview", async (req, res) => {
  const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
  const now = new Date();
  const since = new Date(now.getTime() - days * DAY);
  const prevSince = new Date(since.getTime() - days * DAY);

  const [users, owners, renters, orgs, pendingOrgs, listings, inReview, bookingsAll, byStatus, recent, period, prev, newUsers, prevUsers, topOrgs] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { accountType: "OWNER" } }),
    prisma.user.count({ where: { accountType: "USER" } }),
    prisma.organization.count({ where: { approvalStatus: "APPROVED" } }),
    prisma.organization.count({ where: { approvalStatus: "SUBMITTED" } }),
    prisma.listing.count({ where: { status: "PUBLISHED" } }),
    prisma.listing.count({ where: { status: "IN_REVIEW" } }),
    prisma.booking.count(),
    prisma.booking.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.booking.findMany({
      orderBy: { createdAt: "desc" }, take: 8,
      select: { id: true, reference: true, status: true, total: true, paymentMethod: true, createdAt: true, startAt: true,
        renter: { select: { name: true, email: true } }, organization: { select: { name: true } } },
    }),
    prisma.booking.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true, total: true, status: true } }),
    prisma.booking.findMany({ where: { createdAt: { gte: prevSince, lt: since } }, select: { total: true, status: true } }),
    prisma.user.count({ where: { createdAt: { gte: since } } }),
    prisma.user.count({ where: { createdAt: { gte: prevSince, lt: since } } }),
    prisma.booking.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since }, status: { in: [...LIVE] } }, _sum: { total: true }, _count: { _all: true }, orderBy: { _sum: { total: "desc" } }, take: 5 }),
  ]);

  const live = (s: string) => (LIVE as readonly string[]).includes(s);
  const series = new Map<string, { day: string; bookings: number; revenue: number }>();
  for (let i = days - 1; i >= 0; i--) { const d = pkDay(new Date(now.getTime() - i * DAY)); series.set(d, { day: d, bookings: 0, revenue: 0 }); }
  for (const b of period) {
    const row = series.get(pkDay(b.createdAt));
    if (!row) continue;
    row.bookings += 1;
    if (live(b.status)) row.revenue += b.total;
  }
  const gmv = period.filter((b) => live(b.status)).reduce((s, b) => s + b.total, 0);
  const prevGmv = prev.filter((b) => live(b.status)).reduce((s, b) => s + b.total, 0);
  const orgNames = await prisma.organization.findMany({ where: { id: { in: topOrgs.map((o) => o.organizationId) } }, select: { id: true, name: true } });

  res.json({
    days,
    totals: { users, owners, renters, organizations: orgs, pendingOrganizations: pendingOrgs, listings, listingsInReview: inReview, bookings: bookingsAll },
    period: { gmv, prevGmv, bookings: period.length, prevBookings: prev.length, newUsers, prevUsers },
    series: [...series.values()],
    byStatus: byStatus.map((s) => ({ status: s.status, count: s._count._all })),
    topSuppliers: topOrgs.map((o) => ({ id: o.organizationId, name: orgNames.find((n) => n.id === o.organizationId)?.name ?? "—", revenue: o._sum.total ?? 0, bookings: o._count._all })),
    recent,
  });
});
