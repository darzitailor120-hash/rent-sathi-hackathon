// Payment provider events. Mounted before the JSON parser and CSRF guard: the signature is checked
// over the exact raw body, and providers don't send a browser Origin.
import express, { Router } from "express";
import { z } from "zod";
import { applyProviderEvent } from "../lib/booking";
import { verify, type ProviderEventBody } from "../lib/payments";
import { logger } from "../lib/logger";

export const webhooks = Router();

const eventSchema = z.object({
  id: z.string().min(6).max(100),
  type: z.enum(["checkout.succeeded", "checkout.failed"]),
  data: z.object({
    sessionId: z.string().max(100),
    reference: z.string().max(40),
    amount: z.number().int().positive(),
    currency: z.string().length(3),
    merchant: z.string().max(60),
  }),
});

webhooks.post("/webhooks/payments", express.raw({ type: () => true, limit: "64kb" }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  if (!verify(raw, req.get("x-sim-signature"))) {
    logger.warn({ requestId: req.id }, "payment webhook with invalid or stale signature");
    res.status(400).json({ code: "INVALID_SIGNATURE", message: "Signature check failed" });
    return;
  }
  let ev: ProviderEventBody;
  try {
    ev = eventSchema.parse(JSON.parse(raw));
  } catch {
    res.status(400).json({ code: "INVALID_EVENT", message: "Malformed event" });
    return;
  }
  const out = await applyProviderEvent(ev);
  // Always 200 for a verified event, so the provider stops retrying; the result says what happened.
  res.json({ received: true, ...out });
});
