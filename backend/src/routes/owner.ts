import { listingApprovalRequired } from "../lib/listing-settings";
import express, { Router } from "express";
import { Prisma, type Listing } from "@prisma/client";
import {
  PROFILE_AND_LISTING_PHOTO_MAX_BYTES, createListingSchema, onboardingSchema, publicationIssues, unitSchema, updateListingSchema,
  updateOrganizationSchema, updateUnitSchema,
} from "@rentsathi/shared";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";
import { assertOrgAccess, loadManagedListing, scopedBranchIds } from "../lib/authz";
import { audit } from "../lib/audit";
import { checkVerificationDoc, DOC_MAX_BYTES, processPhoto } from "../lib/uploads";
import { deleteObject, newKey, putObject } from "../lib/storage";
import { randomBytes } from "node:crypto";

export const owner = Router();
owner.use("/owner", requireAuth);

const rid = (req: express.Request) => String(req.id);
const rawUpload = (limit: number) => express.raw({ type: () => true, limit });

// Fields whose change on a published listing needs a fresh admin review.
const MATERIAL_FIELDS = ["titleEn", "titleUr", "description", "categoryId", "specs"] as const;

export const slugify = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "item";
export const uniqueSlug = (title: string) => `${slugify(title)}-${randomBytes(3).toString("hex")}`;

/** Optimistic concurrency: update only if the version matches, else 409. */
export async function bumpVersion<T>(op: () => Promise<{ count: number }>, reload: () => Promise<T>) {
  const { count } = await op();
  if (!count) throw new AppError("CONFLICT", "This record was changed by someone else. Reload and try again.");
  return reload();
}

// ======================= Supplier onboarding =======================

owner.get("/owner/organizations", async (req, res) => {
  const memberships = await prisma.membership.findMany({
    where: { userId: req.user!.id },
    include: { organization: { include: { branches: true, verificationFiles: { select: { id: true, kind: true, mimeType: true, sizeBytes: true, createdAt: true } } } } },
  });
  res.json({
    items: memberships.map((m) => ({
      role: m.role,
      branchIds: m.branchIds,
      ...m.organization,
      // Staff never see verification documents or private branch addresses of other branches.
      verificationFiles: m.role === "OWNER" ? m.organization.verificationFiles : [],
      branches: m.organization.branches.filter((b) => m.role === "OWNER" || m.branchIds.includes(b.id)),
    })),
  });
});

owner.post("/owner/organizations", async (req, res) => {
  const input = onboardingSchema.parse(req.body);
  const existing = await prisma.membership.findFirst({ where: { userId: req.user!.id, role: "OWNER" } });
  if (existing) throw new AppError("CONFLICT", "You already have an owner profile");
  const { branch, ...org } = input;
  const created = await prisma.$transaction(async (tx) => {
    const o = await tx.organization.create({ data: { ...org, approvalStatus: "DRAFT" } });
    await tx.branch.create({
      data: {
        organizationId: o.id, name: branch.name, city: branch.city, area: branch.area, addressLine: branch.addressLine,
        latitude: branch.latitude, longitude: branch.longitude, serviceRadiusM: branch.serviceRadiusKm * 1000,
      },
    });
    await tx.membership.create({ data: { userId: req.user!.id, organizationId: o.id, role: "OWNER" } });
    await tx.user.update({ where: { id: req.user!.id }, data: { accountType: "OWNER" } });
    await audit({ actorId: req.user!.id, action: "organization.create", targetType: "organization", targetId: o.id, correlationId: rid(req) }, tx);
    return o;
  });
  res.status(201).json(created);
});

owner.patch("/owner/organizations/:id", async (req, res) => {
  const id = String(req.params.id);
  await assertOrgAccess(req.user!.id, id, { roles: ["OWNER"], requestId: rid(req) });
  const { version, ...data } = updateOrganizationSchema.parse(req.body);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id } });
  if (org.approvalStatus === "SUBMITTED") throw new AppError("CONFLICT", "Your profile is under review and can't be edited right now");
  // Editing an approved profile's identity sends it back for review.
  const backToDraft = org.approvalStatus === "APPROVED" && (data.name !== undefined || data.ownerType !== undefined);
  const updated = await bumpVersion(
    () => prisma.organization.updateMany({
      where: { id, version },
      data: { ...data, version: { increment: 1 }, ...(backToDraft ? { approvalStatus: "DRAFT" } : {}) },
    }),
    () => prisma.organization.findUniqueOrThrow({ where: { id } }),
  );
  res.json(updated);
});

owner.post("/owner/organizations/:id/files", rawUpload(DOC_MAX_BYTES), async (req, res) => {
  const id = String(req.params.id);
  await assertOrgAccess(req.user!.id, id, { roles: ["OWNER"], requestId: rid(req) });
  const kind = String(req.query.kind ?? "identity");
  if (!["identity", "business_registration", "utility_bill", "other"].includes(kind)) throw new AppError("VALIDATION_FAILED", "Unknown document kind");
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const doc = await checkVerificationDoc(body);
  const key = newKey("verification", doc.ext);
  await putObject(key, body);
  const file = await prisma.verificationFile.create({
    data: { organizationId: id, kind, objectKey: key, sha256: doc.sha256, mimeType: doc.mimeType, sizeBytes: body.length },
    select: { id: true, kind: true, mimeType: true, sizeBytes: true, createdAt: true },
  });
  await audit({ actorId: req.user!.id, action: "verification_file.upload", targetType: "organization", targetId: id, change: { kind, sizeBytes: body.length } });
  res.status(201).json(file);
});

owner.post("/owner/organizations/:id/submit", async (req, res) => {
  const id = String(req.params.id);
  await assertOrgAccess(req.user!.id, id, { roles: ["OWNER"], requestId: rid(req) });
  const org = await prisma.organization.findUniqueOrThrow({ where: { id }, include: { _count: { select: { verificationFiles: true, branches: true } } } });
  if (!["DRAFT", "REJECTED"].includes(org.approvalStatus)) throw new AppError("CONFLICT", `Profile is already ${org.approvalStatus.toLowerCase()}`);
  if (!org._count.verificationFiles) throw new AppError("VALIDATION_FAILED", "Upload at least one verification document", { files: ["Required"] });
  if (!org._count.branches) throw new AppError("VALIDATION_FAILED", "Add a branch", { branch: ["Required"] });
  const updated = await prisma.organization.update({ where: { id }, data: { approvalStatus: "SUBMITTED", version: { increment: 1 } } });
  await audit({ actorId: req.user!.id, action: "organization.submit", targetType: "organization", targetId: id, correlationId: rid(req) });
  res.json(updated);
});

// ======================= Listings =======================

async function listingView(l: Listing) {
  const [approvalRequired, media, units, category] = await Promise.all([
    listingApprovalRequired(),
    prisma.listingMedia.findMany({ where: { listingId: l.id }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    prisma.unit.findMany({ where: { listingId: l.id }, orderBy: { assetTag: "asc" } }),
    l.categoryId ? prisma.category.findUnique({ where: { id: l.categoryId } }) : null,
  ]);
  const issues = publicationIssues({
    ...l, photoCount: media.length, readyUnitCount: units.filter((u) => u.status === "READY").length,
  });
  return {
    ...l,
    category,
    media: media.map((m) => ({ id: m.id, url: `/media/${m.objectKey}`, width: m.width, height: m.height, sortOrder: m.sortOrder })),
    units,
    approvalRequired,
    publicationIssues: issues,
  };
}

owner.get("/owner/branches", async (req, res) => {
  const organizationId = String(req.query.organizationId ?? "");
  const ids = await scopedBranchIds(req.user!.id, organizationId, rid(req));
  res.json({ items: await prisma.branch.findMany({ where: { id: { in: ids } }, orderBy: { name: "asc" } }) });
});

owner.get("/owner/listings", async (req, res) => {
  const organizationId = String(req.query.organizationId ?? "");
  const ids = await scopedBranchIds(req.user!.id, organizationId, rid(req));
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const items = await prisma.listing.findMany({
    where: {
      organizationId,
      branchId: { in: ids },
      ...(status ? { status: status as Listing["status"] } : { status: { not: "ARCHIVED" } }),
    },
    orderBy: { updatedAt: "desc" },
    take: 200,
    include: {
      category: { select: { nameEn: true, nameUr: true } },
      branch: { select: { name: true, city: true } },
      media: { select: { objectKey: true }, orderBy: { sortOrder: "asc" }, take: 1 },
      _count: { select: { units: { where: { status: "READY" } }, media: true } },
    },
  });
  res.json({ items: items.map(({ media, ...l }) => ({ ...l, cover: media[0] ? `/media/${media[0].objectKey}` : null })) });
});

owner.get("/owner/listings/:id", async (req, res) => {
  res.json(await listingView(await loadManagedListing(req.user!.id, String(req.params.id), rid(req))));
});

owner.post("/owner/listings", async (req, res) => {
  const input = createListingSchema.parse(req.body);
  const branch = await prisma.branch.findUnique({ where: { id: input.branchId } });
  if (!branch) throw new AppError("VALIDATION_FAILED", "Unknown branch", { branchId: ["Unknown branch"] });
  await assertOrgAccess(req.user!.id, branch.organizationId, { branchId: branch.id, requestId: rid(req) });
  if (input.categoryId && !(await prisma.category.findFirst({ where: { id: input.categoryId, active: true } })))
    throw new AppError("VALIDATION_FAILED", "Choose an approved category", { categoryId: ["Unknown category"] });
  const listing = await prisma.listing.create({
    data: { ...input, organizationId: branch.organizationId, slug: uniqueSlug(input.titleEn), status: "DRAFT" },
  });
  await audit({ actorId: req.user!.id, action: "listing.create", targetType: "listing", targetId: listing.id, correlationId: rid(req) });
  res.status(201).json(await listingView(listing));
});

/**
 * Saves owner edits to a listing (optimistic: `version` must match). Shared by PATCH and by "submit",
 * so a submit carrying unsaved edits is judged on what the owner sees, not on the last saved copy.
 */
async function applyListingEdits(req: express.Request<{ id: string }>, current: Listing, body: unknown): Promise<Listing> {
  const { version, ...data } = updateListingSchema.parse(body);
  if (current.status === "ARCHIVED") throw new AppError("CONFLICT", "Archived listings can't be edited");
  if (data.branchId && data.branchId !== current.branchId) {
    const b = await prisma.branch.findUnique({ where: { id: data.branchId } });
    if (!b || b.organizationId !== current.organizationId) throw new AppError("VALIDATION_FAILED", "Unknown branch", { branchId: ["Unknown branch"] });
    await assertOrgAccess(req.user!.id, current.organizationId, { branchId: b.id, requestId: rid(req) });
  }
  if (data.categoryId && !(await prisma.category.findFirst({ where: { id: data.categoryId, active: true } })))
    throw new AppError("VALIDATION_FAILED", "Choose an approved category", { categoryId: ["Unknown category"] });
  const material = MATERIAL_FIELDS.some((f) => data[f] !== undefined && JSON.stringify(data[f]) !== JSON.stringify(current[f]));
  const reReview = material && current.status === "PUBLISHED" && await listingApprovalRequired();
  const updated = await bumpVersion(
    () => prisma.listing.updateMany({
      where: { id: current.id, version },
      data: { ...data, specs: data.specs as Prisma.InputJsonValue | undefined, version: { increment: 1 }, ...(reReview ? { status: "IN_REVIEW" } : {}),
        ...(material && current.status === "PAUSED" ? { publishedAt: null } : {}) },
    }),
    () => prisma.listing.findUniqueOrThrow({ where: { id: current.id } }),
  );
  if (reReview) await audit({ actorId: req.user!.id, action: "listing.material_change", targetType: "listing", targetId: current.id, correlationId: rid(req) });
  return updated;
}

owner.patch("/owner/listings/:id", async (req, res) => {
  const current = await loadManagedListing(req.user!.id, String(req.params.id), rid(req));
  res.json(await listingView(await applyListingEdits(req, current, req.body)));
});

owner.post("/owner/listings/:id/duplicate", async (req, res) => {
  const src = await loadManagedListing(req.user!.id, String(req.params.id), rid(req));
  const { id: _id, slug: _s, createdAt: _c, updatedAt: _u, publishedAt: _p, rejectionReason: _r, version: _v, status: _st, ...copy } = src;
  const listing = await prisma.listing.create({
    data: { ...copy, specs: copy.specs as Prisma.InputJsonValue, titleEn: `${src.titleEn} (copy)`.slice(0, 100), slug: uniqueSlug(src.titleEn), status: "DRAFT" },
  });
  await audit({ actorId: req.user!.id, action: "listing.duplicate", targetType: "listing", targetId: listing.id, change: { from: src.id } });
  res.status(201).json(await listingView(listing));
});

/** Status changes requested by the owner. Publication goes through admin review. */
const STATUS_ACTIONS = ["submit", "pause", "resume", "archive"] as const;
for (const action of STATUS_ACTIONS) owner.post(`/owner/listings/:id/${action}`, async (req, res) => {
  let l = await loadManagedListing(req.user!.id, String(req.params.id), rid(req));
  // "Submit" may carry the editor's unsaved changes: save them first, then judge the result.
  const hasEdits = action === "submit" && req.body && typeof req.body === "object" && "version" in req.body;
  if (hasEdits) l = await applyListingEdits(req, l, req.body);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: l.organizationId } });
  let next: Listing["status"];

  if (action === "submit") {
    const view = await listingView(l);
    if (!["DRAFT", "REJECTED", "PAUSED"].includes(l.status) && !(l.status === "IN_REVIEW" && !view.approvalRequired)) throw new AppError("CONFLICT", `Can't submit a ${l.status.toLowerCase()} listing`);
    if (org.approvalStatus !== "APPROVED") throw new AppError("CONFLICT", "Your owner profile must be approved before listings can be published");
    if (org.suspendedAt) throw new AppError("CONFLICT", "Your account is suspended");
    if (view.publicationIssues.length) {
      const fe: Record<string, string[]> = {};
      for (const i of view.publicationIssues) (fe[i.field] ??= []).push(i.message);
      throw new AppError("VALIDATION_FAILED", "Complete the listing before submitting", fe);
    }
    // A paused listing that was already reviewed (no material change since) goes straight back live.
    next = !view.approvalRequired || (l.status === "PAUSED" && l.publishedAt) ? "PUBLISHED" : "IN_REVIEW";
  } else if (action === "pause") {
    if (!["PUBLISHED", "IN_REVIEW"].includes(l.status)) throw new AppError("CONFLICT", "Only live or in-review listings can be paused");
    next = "PAUSED";
  } else if (action === "resume") {
    if (l.status !== "PAUSED") throw new AppError("CONFLICT", "Listing is not paused");
    if (org.suspendedAt) throw new AppError("CONFLICT", "Your account is suspended");
    next = l.publishedAt ? "PUBLISHED" : "DRAFT";
  } else {
    // TODO(phase 3): block archiving while bookings or custody are outstanding.
    next = "ARCHIVED";
  }

  const updated = await prisma.listing.update({
    where: { id: l.id, version: l.version },
    data: {
      status: next, version: { increment: 1 },
      ...(action === "submit" ? { rejectionReason: null } : {}),
      ...(next === "PUBLISHED" ? { publishedAt: l.publishedAt ?? new Date() } : {}),
      ...(next === "PAUSED" && l.status === "IN_REVIEW" ? { publishedAt: null } : {}),
    },
  });
  await audit({ actorId: req.user!.id, action: `listing.${action}`, targetType: "listing", targetId: l.id, change: { from: l.status, to: next }, correlationId: rid(req) });
  res.json(await listingView(updated));
});

// ---------- Photos ----------

owner.post("/owner/listings/:id/media", rawUpload(PROFILE_AND_LISTING_PHOTO_MAX_BYTES), async (req, res) => {
  const l = await loadManagedListing(req.user!.id, String(req.params.id), rid(req));
  if (l.status === "ARCHIVED") throw new AppError("CONFLICT", "Archived listings can't be edited");
  const count = await prisma.listingMedia.count({ where: { listingId: l.id } });
  if (count >= 10) throw new AppError("VALIDATION_FAILED", "A listing can have at most 10 photos", { photos: ["Max 10"] });
  const photo = await processPhoto(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
  const key = newKey("listing-photos", "webp");
  const reReview = l.status === "PUBLISHED" && await listingApprovalRequired();
  await putObject(key, photo.data);
  await prisma.$transaction([
    prisma.listingMedia.create({ data: { listingId: l.id, objectKey: key, sha256: photo.sha256, width: photo.width, height: photo.height, sortOrder: count } }),
    // New photos are a material change on a live listing.
    prisma.listing.update({ where: { id: l.id }, data: { version: { increment: 1 }, ...(reReview ? { status: "IN_REVIEW" } : {}), ...(l.status === "PAUSED" ? { publishedAt: null } : {}) } }),
  ]);
  res.status(201).json(await listingView(await prisma.listing.findUniqueOrThrow({ where: { id: l.id } })));
});

owner.delete("/owner/listings/:id/media/:mediaId", async (req, res) => {
  const l = await loadManagedListing(req.user!.id, String(req.params.id), rid(req));
  const m = await prisma.listingMedia.findFirst({ where: { id: String(req.params.mediaId), listingId: l.id } });
  if (!m) throw new AppError("NOT_FOUND", "Photo not found");
  await prisma.$transaction([
    prisma.listingMedia.delete({ where: { id: m.id } }),
    prisma.listing.update({ where: { id: l.id }, data: { version: { increment: 1 } } }),
  ]);
  await deleteObject(m.objectKey);
  res.json(await listingView(await prisma.listing.findUniqueOrThrow({ where: { id: l.id } })));
});

owner.post("/owner/listings/:id/media/:mediaId/cover", async (req, res) => {
  const l = await loadManagedListing(req.user!.id, String(req.params.id), rid(req));
  const all = await prisma.listingMedia.findMany({ where: { listingId: l.id }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  const target = all.find((m) => m.id === String(req.params.mediaId));
  if (!target) throw new AppError("NOT_FOUND", "Photo not found");
  const ordered = [target, ...all.filter((m) => m.id !== target.id)];
  await prisma.$transaction(ordered.map((m, i) => prisma.listingMedia.update({ where: { id: m.id }, data: { sortOrder: i } })));
  res.json(await listingView(l));
});

// ---------- Units ----------

owner.post("/owner/listings/:id/units", async (req, res) => {
  const l = await loadManagedListing(req.user!.id, String(req.params.id), rid(req));
  const input = unitSchema.parse(req.body);
  try {
    await prisma.unit.create({ data: { ...input, organizationId: l.organizationId, listingId: l.id } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new AppError("CONFLICT", "That asset tag is already used in your organization", { assetTag: ["Already used"] });
    throw e;
  }
  res.status(201).json(await listingView(l));
});

owner.patch("/owner/units/:unitId", async (req, res) => {
  const unit = await prisma.unit.findUnique({ where: { id: String(req.params.unitId) } });
  if (!unit) throw new AppError("NOT_FOUND", "Not found");
  const l = await loadManagedListing(req.user!.id, unit.listingId, rid(req));
  const { version, ...data } = updateUnitSchema.parse(req.body);
  try {
    await bumpVersion(
      () => prisma.unit.updateMany({ where: { id: unit.id, version }, data: { ...data, version: { increment: 1 } } }),
      async () => null,
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new AppError("CONFLICT", "That asset tag is already used in your organization", { assetTag: ["Already used"] });
    throw e;
  }
  res.json(await listingView(l));
});
