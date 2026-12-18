// Development-only helpers. Never mounted when NODE_ENV=production.
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { listMail } from "../lib/mailer";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";
import { MERCHANT_ID, PROVIDER, sign, type ProviderEventBody } from "../lib/payments";
import { env } from "../lib/env";

export const dev = Router();
dev.get("/dev/mail", async (_req, res) => res.json({ items: await listMail() }));

/**
 * Simulated hosted checkout. The renter's "Pay" button lands here; we then deliver a *signed*
 * provider event to our own webhook over HTTP, exactly as a real provider would.
 */
dev.get("/dev/payments/:sessionId", requireAuth, async (req, res) => {
  const payments = await prisma.payment.findMany({ where: { sessionId: String(req.params.sessionId), provider: PROVIDER }, include: { booking: true, extension: true } });
  const b = payments[0]?.booking;
  if (!b || b.renterId !== req.user!.id) throw new AppError("NOT_FOUND", "Not found");
  const ext = payments[0]!.extension;
  res.json({
    reference: b.reference, bookingId: b.id, amount: payments.reduce((s, p) => s + p.amount, 0), currency: b.currency, status: payments[0]!.status,
    holdExpiresAt: ext?.holdExpiresAt ?? b.holdExpiresAt,
    extension: ext ? { id: ext.id, status: ext.status, newEnd: ext.newEnd } : null,
  });
});

dev.post("/dev/payments/:sessionId/complete", requireAuth, async (req, res) => {
  const { outcome } = z.object({ outcome: z.enum(["success", "fail"]) }).strict().parse(req.body);
  const sessionId = String(req.params.sessionId);
  const payments = await prisma.payment.findMany({ where: { sessionId, provider: PROVIDER }, include: { booking: true } });
  const b = payments[0]?.booking;
  if (!b || b.renterId !== req.user!.id) throw new AppError("NOT_FOUND", "Not found");
  const ev: ProviderEventBody = {
    id: `sim_evt_${randomUUID().replace(/-/g, "")}`,
    type: outcome === "success" ? "checkout.succeeded" : "checkout.failed",
    data: { sessionId, reference: b.reference, amount: payments.reduce((s, p) => s + p.amount, 0), currency: b.currency, merchant: MERCHANT_ID },
  };
  const raw = JSON.stringify(ev);
  const r = await fetch(`http://127.0.0.1:${env.API_PORT}/api/v1/webhooks/payments`, {
    method: "POST", headers: { "content-type": "application/json", "x-sim-signature": sign(raw) }, body: raw,
  });
  res.status(202).json({ delivered: r.ok });
});
