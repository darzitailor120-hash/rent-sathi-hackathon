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
      where: { id },
      data: decision === "APPROVE"
        ? { status: "PUBLISHED", publishedAt: l.publishedAt ?? new Date(), rejectionReason: null, version: { increment: 1 } }
        : { status: "REJECTED", rejectionReason: reason, version: { increment: 1 } },
    });
    await audit({ actorId: req.user!.id, action: `listing.${decision.toLowerCase()}`, targetType: "listing", targetId: id, reason, correlationId: String(req.id) }, tx);
    return u;
  });
  res.json(updated);
});
