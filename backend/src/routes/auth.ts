import { Router } from "express";
import { Prisma, type TokenPurpose } from "@prisma/client";
import { loginSchema, recoverSchema, registerSchema, resetPasswordSchema } from "@rentsathi/shared";
import { prisma } from "../lib/db";
import { env } from "../lib/env";
import { AppError } from "../lib/errors";
import { randomToken, sha256 } from "../lib/crypto";
import { hashPassword, verifyPassword, dummyVerify } from "../lib/password";
import { sendMail } from "../lib/mailer";
import { throttle, failureLimit } from "../lib/rate-limit";
import { clearSessionCookie, createSession } from "../lib/session";
import { audit } from "../lib/audit";

export const auth = Router();

// No email verification: accounts are usable immediately (product decision).
const TTL: Record<TokenPurpose, number> = { RESET_PASSWORD: 3600_000 };

async function issueToken(userId: string, purpose: TokenPurpose, tx: Prisma.TransactionClient = prisma) {
  const token = randomToken();
  await tx.verificationToken.create({
    data: { userId, purpose, tokenDigest: sha256(token), expiresAt: new Date(Date.now() + TTL[purpose]) },
  });
  return token;
}

/** Atomically consumes a single-use token. Returns its userId or throws. */
async function consumeToken(token: string, purpose: TokenPurpose, tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<{ user_id: string }[]>`
    UPDATE verification_tokens SET used_at = now()
    WHERE token_digest = ${sha256(token)} AND purpose = ${purpose}::"TokenPurpose"
      AND used_at IS NULL AND expires_at > now()
    RETURNING user_id`;
  const userId = rows[0]?.user_id;
  if (!userId) throw new AppError("VALIDATION_FAILED", "This link is invalid or has expired", { token: ["Invalid or expired"] });
  return userId;
}

const resetLink = (t: string) => `${env.USERAPP_ORIGIN}/auth/reset?token=${t}`;

auth.post("/auth/register", throttle("register", 10, 120), async (req, res) => {
  const input = registerSchema.parse(req.body);
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name: input.name, email: input.email, phone: input.phone ?? null, passwordHash, locale: input.locale, accountType: input.accountType },
      });
      await createSession(req, res, user.id, tx);
      await audit({ actorId: user.id, action: "user.register", targetType: "user", targetId: user.id, correlationId: String(req.id) }, tx);
      return user;
    });
    res.status(201).json({ id: user.id, email: user.email });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      clearSessionCookie(res);
      const field = String((e.meta?.target as string[] | undefined)?.[0] ?? "email");
      const what = field === "phone" ? "mobile number" : "email";
      throw new AppError("CONFLICT", `An account with this ${what} already exists. Sign in instead, or use "Forgot password?" if you can't remember the password.`,
        { [field]: [`This ${what} is already registered`] });
    }
    throw e;
  }
});

// Ten wrong passwords per 15 minutes, per address and per account.
const loginLimit = failureLimit("login", 10, 120);

auth.post("/auth/login", async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  await loginLimit.check(req.ip, email);
  const user = await prisma.user.findUnique({ where: { email } });
  const ok = user && user.status !== "DELETED" ? await verifyPassword(user.passwordHash, password) : await dummyVerify(password);
  if (!ok || !user) {
    await loginLimit.fail(req.ip, email);
    throw new AppError("UNAUTHENTICATED", "Email or password is incorrect");
  }
  // Right password on a blocked account: say so plainly instead of "incorrect".
  if (user.status === "SUSPENDED") throw new AppError("FORBIDDEN", "This account has been blocked by RentSathi. Contact support if you think this is a mistake.");
  // Rotate: revoke whatever session this browser had before.
  if (req.sessionId) await prisma.session.update({ where: { id: req.sessionId }, data: { revokedAt: new Date() } });
  await createSession(req, res, user.id);
  await audit({ actorId: user.id, action: "user.login", targetType: "user", targetId: user.id, correlationId: String(req.id) });
  res.json({ id: user.id });
});

auth.post("/auth/logout", async (req, res) => {
  if (req.sessionId) await prisma.session.update({ where: { id: req.sessionId }, data: { revokedAt: new Date() } });
  clearSessionCookie(res);
  res.status(204).end();
});

// Always the same response, whether or not the account exists.
auth.post("/auth/recover", throttle("recover", 5, 120), async (req, res) => {
  const { email } = recoverSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email } });
  if (user && user.status !== "DELETED") {
    const token = await issueToken(user.id, "RESET_PASSWORD");
    await sendMail({ to: user.email, subject: "Reset your RentSathi password", text: `Reset your password (valid 1 hour): ${resetLink(token)}` });
  }
  res.json({ message: "If an account exists for that email, we have sent a reset link." });
});

auth.post("/auth/reset", throttle("reset", 10, 120), async (req, res) => {
  const { token, password } = resetPasswordSchema.parse(req.body);
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    const userId = await consumeToken(token, "RESET_PASSWORD", tx);
    await tx.user.update({ where: { id: userId }, data: { passwordHash, version: { increment: 1 } } });
    // Revoke every session and every other outstanding reset link.
    await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.verificationToken.updateMany({ where: { userId, purpose: "RESET_PASSWORD", usedAt: null }, data: { usedAt: new Date() } });
    await audit({ actorId: userId, action: "user.password_reset", targetType: "user", targetId: userId }, tx);
  });
  clearSessionCookie(res);
  res.json({ reset: true });
});
