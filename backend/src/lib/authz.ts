import type { RequestHandler } from "express";
import type { MembershipRole, PlatformRole } from "@prisma/client";
import { prisma } from "./db";
import { AppError } from "./errors";
import { audit } from "./audit";

export const requirePlatformRole = (...roles: PlatformRole[]): RequestHandler => (req, _res, next) => {
  if (!req.user) throw new AppError("UNAUTHENTICATED", "Please sign in");
  if (!req.user.platformRoles.some((r) => roles.includes(r))) throw new AppError("FORBIDDEN", "Not allowed");
  next();
};

/**
 * Server-side membership + branch scope check. Run on every org-scoped request;
 * the renter/owner UI switch grants nothing.
 * Returns 404 (not 403) for records the caller may not know exist, and audits the denial.
 */
export async function assertOrgAccess(
  userId: string,
  organizationId: string,
  opts: { roles?: MembershipRole[]; branchId?: string; requestId?: string } = {},
) {
  const m = await prisma.membership.findUnique({ where: { userId_organizationId: { userId, organizationId } } });
  const roleOk = m && (!opts.roles || opts.roles.includes(m.role));
  const branchOk = m && (m.role === "OWNER" || !opts.branchId || m.branchIds.includes(opts.branchId));
  if (!m || !roleOk || !branchOk) {
    await audit({
      actorId: userId,
      action: "access.denied",
      targetType: opts.branchId ? "branch" : "organization",
      targetId: opts.branchId ?? organizationId,
      correlationId: opts.requestId,
    });
    throw new AppError("NOT_FOUND", "Not found");
  }
  return m;
}

/** Loads a listing the caller may manage (owner, or staff of its branch). 404 otherwise. */
export async function loadManagedListing(userId: string, listingId: string, requestId?: string) {
  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) throw new AppError("NOT_FOUND", "Not found");
  await assertOrgAccess(userId, listing.organizationId, { branchId: listing.branchId, requestId });
  return listing;
}

/** Branch IDs the caller may see in an org: all for owners, assigned ones for staff. */
export async function scopedBranchIds(userId: string, organizationId: string, requestId?: string) {
  const m = await assertOrgAccess(userId, organizationId, { requestId });
  if (m.role === "OWNER") {
    return (await prisma.branch.findMany({ where: { organizationId }, select: { id: true } })).map((b) => b.id);
  }
  return m.branchIds;
}
