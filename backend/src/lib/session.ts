import type { Request, Response, RequestHandler } from "express";
import type { Prisma, User } from "@prisma/client";
import { prisma } from "./db";
import { env } from "./env";
import { randomToken, sha256 } from "./crypto";
import { AppError } from "./errors";

export const SESSION_COOKIE = "rs_session";
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

export type SessionUser = Pick<User, "id" | "email" | "name" | "locale" | "status" | "accountType" | "platformRoles">;

declare global {
  namespace Express {
    interface Request {
      user?: SessionUser;
      sessionId?: string;
    }
  }
}

export async function createSession(req: Request, res: Response, userId: string, tx: Prisma.TransactionClient = prisma) {
  const token = randomToken();
  const session = await tx.session.create({
    data: {
      userId,
      tokenDigest: sha256(token),
      userAgent: req.get("user-agent")?.slice(0, 300),
      ip: req.ip,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
  });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.isProd,
    path: "/",
    maxAge: SESSION_TTL_MS,
  });
  return session;
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** Loads the user from the session cookie if present and valid. Never trusts client-sent identity. */
export const loadSession: RequestHandler = async (req, res, next) => {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== "string" || !token) return next();
  const session = await prisma.session.findUnique({
    where: { tokenDigest: sha256(token) },
    include: { user: { select: { id: true, email: true, name: true, locale: true, status: true, accountType: true, platformRoles: true } } },
  });
  if (!session || session.revokedAt || session.expiresAt < new Date() || session.user.status === "DELETED") {
    clearSessionCookie(res);
    return next();
  }
  req.user = session.user;
  req.sessionId = session.id;
  // Touch at most once a minute to keep writes cheap.
  if (Date.now() - session.lastSeenAt.getTime() > 60_000) {
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
  }
  next();
};

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.user) throw new AppError("UNAUTHENTICATED", "Please sign in");
  next();
};

/**
 * CSRF guard: state-changing requests must come from an allowed Origin.
 * Combined with SameSite=Lax HttpOnly cookies this blocks cross-site form posts.
 */
export const csrfGuard: RequestHandler = (req, _res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  if (!origin || !env.allowedOrigins.includes(origin)) throw new AppError("FORBIDDEN", "Cross-site request blocked");
  next();
};
