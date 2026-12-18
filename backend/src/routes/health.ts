import { Router } from "express";
import { prisma } from "../lib/db";
import { env } from "../lib/env";
import { safeEqual } from "../lib/crypto";
import { opsStatus } from "../lib/monitoring";

export const health = Router();

health.get("/health", async (_req, res) => {
  let db = "down";
  let postgres: string | null = null;
  try {
    const rows = await prisma.$queryRaw<{ v: string }[]>`SELECT current_setting('server_version') AS v`;
    db = "up";
    postgres = rows[0]?.v ?? null;
  } catch {
    /* reported below */
  }
  res.status(db === "up" ? 200 : 503).json({
    status: db === "up" ? "ok" : "degraded",
    db,
    postgres,
    paymentProvider: env.PAYMENT_PROVIDER === "simulator" ? "simulator (no real money)" : "live",
  });
});

/**
 * For uptime monitors: the full operational status, 200 when fine, 503 on any critical alert.
 * Needs `Authorization: Bearer <OPS_TOKEN>`; disabled (404) when OPS_TOKEN isn't set.
 */
health.get("/health/ops", async (req, res) => {
  const given = (req.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!env.OPS_TOKEN) {
    res.status(404).json({ code: "NOT_FOUND", message: "Route not found" });
    return;
  }
  if (!given || !safeEqual(given, env.OPS_TOKEN)) {
    res.status(401).json({ code: "UNAUTHENTICATED", message: "Ops token required" });
    return;
  }
  const s = await opsStatus();
  res.status(s.status === "critical" ? 503 : 200).json(s);
});
