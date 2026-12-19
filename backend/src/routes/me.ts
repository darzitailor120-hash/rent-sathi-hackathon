import sharp from "sharp";
import { processPhoto } from "../lib/uploads";
import { Router } from "express";
import { changePasswordSchema, updateProfileSchema, type MeResponse } from "@rentsathi/shared";
import { audit } from "../lib/audit";
import { hashPassword, verifyPassword } from "../lib/password";
import { hit } from "../lib/rate-limit";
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
  const profile = await prisma.user.findUniqueOrThrow({
    where: { id: u.id },
    select: { avatar: true, profileAddress: true, location: true },
  });
  const body: MeResponse = {
    ...profile,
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

// Change password while signed in. The current password is the proof; every other device is signed out.
me.post("/me/password", async (req, res) => {
  const userId = req.user!.id;
  await hit(`password-change:user:${userId}`, 10, 120);
  const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
  if (!(await verifyPassword(user.passwordHash, currentPassword))) {
    throw new AppError("VALIDATION_FAILED", "Your current password is incorrect", { currentPassword: ["Your current password is incorrect"] });
  }
  const passwordHash = await hashPassword(newPassword);
  const signedOut = await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash, version: { increment: 1 } } });
    const { count } = await tx.session.updateMany({ where: { userId, revokedAt: null, id: { not: req.sessionId } }, data: { revokedAt: new Date() } });
    await tx.verificationToken.updateMany({ where: { userId, purpose: "RESET_PASSWORD", usedAt: null }, data: { usedAt: new Date() } });
    await audit({ actorId: userId, action: "user.password_changed", targetType: "user", targetId: userId, correlationId: String(req.id) }, tx);
    return count;
  });
  res.json({ changed: true, signedOut });
});

me.patch("/me", async (req, res) => {
  const data = updateProfileSchema.parse(req.body);
  if (data.avatar) {
    const photo = await processPhoto(Buffer.from(data.avatar.split(",")[1]!, "base64"));
    const thumbnail = await sharp(photo.data).resize(256, 256).webp().toBuffer();
    data.avatar = "data:image/webp;base64," + thumbnail.toString("base64");
  }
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
