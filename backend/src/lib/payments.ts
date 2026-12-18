// Payment provider boundary. Locally this is a simulator that behaves like a hosted checkout:
// the browser never confirms a payment; only a signed provider event does.
import { createHmac, randomUUID } from "node:crypto";
import { env } from "./env";
import { deriveKey } from "./secure";
import { safeEqual } from "./crypto";

export const PROVIDER = "simulator";
/** Cash the supplier takes at pickup. No provider is involved: the supplier records it. */
export const CASH = "cash";
export const MERCHANT_ID = "rentsathi-sim";
const WEBHOOK_SECRET = deriveKey("payment-webhook:v1");
const MAX_EVENT_AGE_SEC = 300;

export interface ProviderEventBody {
  id: string;
  type: "checkout.succeeded" | "checkout.failed";
  data: { sessionId: string; reference: string; amount: number; currency: string; merchant: string };
}

export function sign(raw: string, at = Math.floor(Date.now() / 1000)) {
  const mac = createHmac("sha256", WEBHOOK_SECRET).update(`${at}.${raw}`).digest("hex");
  return `t=${at},v1=${mac}`;
}

/** Verifies "t=…,v1=…" over the raw body and rejects stale events. */
export function verify(raw: string, header: string | undefined, now = Date.now()) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const at = Number(parts.t);
  if (!Number.isInteger(at) || !parts.v1) return false;
  if (Math.abs(now / 1000 - at) > MAX_EVENT_AGE_SEC) return false;
  const expected = createHmac("sha256", WEBHOOK_SECRET).update(`${at}.${raw}`).digest("hex");
  return safeEqual(expected, parts.v1);
}

export const newSessionId = () => `sim_cs_${randomUUID().replace(/-/g, "")}`;
export const checkoutUrl = (sessionId: string) => `${env.USERAPP_ORIGIN}/checkout/pay?session=${sessionId}`;

// ---------- Refunds ----------

export class ProviderError extends Error {}

/** Simulator state. Tests use failRefunds() to rehearse provider outages (U14). */
const simulator = {
  refundFailures: 0,
  payoutFailures: 0,
  refunds: new Map<string, string>(), // idempotency key → provider refund id
};
export const simulatorControls = {
  failRefunds(n: number) { simulator.refundFailures = n; },
  failPayouts(n: number) { simulator.payoutFailures = n; },
  reset() { simulator.refundFailures = 0; simulator.payoutFailures = 0; simulator.refunds.clear(); },
};

/** Refunds part of a captured payment. Repeating the same key never refunds twice. */
export async function refund(idempotencyKey: string, amount: number): Promise<{ providerRef: string }> {
  if (amount <= 0) throw new ProviderError("Invalid amount");
  const done = simulator.refunds.get(idempotencyKey);
  if (done) return { providerRef: done };
  if (simulator.refundFailures > 0) {
    simulator.refundFailures--;
    throw new ProviderError("Provider unavailable (simulated)");
  }
  const ref = `sim_re_${randomUUID().replace(/-/g, "")}`;
  simulator.refunds.set(idempotencyKey, ref);
  return { providerRef: ref };
}

// ---------- Payouts ----------

const payouts = new Map<string, string>();

/** Sends money to an owner's bank account (simulated). Repeating the same key never pays twice. */
export async function payout(idempotencyKey: string, amount: number): Promise<{ providerRef: string }> {
  if (amount <= 0) throw new ProviderError("Invalid amount");
  const done = payouts.get(idempotencyKey);
  if (done) return { providerRef: done };
  if (simulator.payoutFailures > 0) {
    simulator.payoutFailures--;
    throw new ProviderError("Provider unavailable (simulated)");
  }
  const ref = `sim_po_${randomUUID().replace(/-/g, "")}`;
  payouts.set(idempotencyKey, ref);
  return { providerRef: ref };
}
