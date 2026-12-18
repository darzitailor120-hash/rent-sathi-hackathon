import { Router } from "express";
import { updateProfileSchema, type MeResponse } from "@rentsathi/shared";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";

export const me = Router();
me.use("/me", requireAuth);

me.get("/me", async (req, res) => {
  const u = req.user!;
  const memberships = await prisma.membership.findMany({
    where: { userId: u.id },
    include: { organization: { select: { name: true, approvalStatus: true } } },
  });
  const body: MeResponse = {
    id: u.id,
    email: u.email,
    name: u.name,
    locale: u.locale as "en" | "ur",
    status: u.status,
    accountType: u.accountType,
    platformRoles: u.platformRoles,
    memberships: memberships.map((m) => ({
      organizationId: m.organizationId,
      organizationName: m.organization.name,
      role: m.role,
      branchIds: m.branchIds,
      approvalStatus: m.organization.approvalStatus,
    })),
  };
  res.json(body);
});

me.patch("/me", async (req, res) => {
  const data = updateProfileSchema.parse(req.body);
  const u = await prisma.user.update({ where: { id: req.user!.id }, data: { ...data, version: { increment: 1 } } });
  res.json({ name: u.name, locale: u.locale });
});

me.get("/me/sessions", async (req, res) => {
  const sessions = await prisma.session.findMany({
    where: { userId: req.user!.id, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: "desc" },
    select: { id: true, userAgent: true, ip: true, createdAt: true, lastSeenAt: true },
  });
  res.json({ items: sessions.map((s) => ({ ...s, current: s.id === req.sessionId })) });
});

/** Sign out every device except the one making the request. */
me.delete("/me/sessions", async (req, res) => {
  // Without the current session's id, "not this one" would match every session, this one included.
  if (!req.sessionId) throw new AppError("UNAUTHENTICATED", "Sign in again");
  const { count } = await prisma.session.updateMany({
    where: { userId: req.user!.id, revokedAt: null, id: { not: req.sessionId } },
    data: { revokedAt: new Date() },
  });
  res.json({ revoked: count });
});

me.delete("/me/sessions/:id", async (req, res) => {
  const { count } = await prisma.session.updateMany({
    where: { id: String(req.params.id), userId: req.user!.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (!count) throw new AppError("NOT_FOUND", "Session not found");
  res.status(204).end();
});
