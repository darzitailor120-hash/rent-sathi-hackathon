import { api, API_URL, send } from "./api";
import type { MessageKey } from "@/i18n/messages";
import type { OpeningHours } from "@rentsathi/shared";

export type Slot = { id: string; startsAt: string; endsAt: string; remaining: number };
export type Fulfillment = {
  selfPickup: boolean; delivery: boolean; deliveryFee: number; serviceRadiusKm: number; city: string; area: string;
  outboundSlots: Slot[]; returnSlots: Slot[];
  /** The branch's weekly hours (Pakistan time) and closed dates; empty hours mean always open. */
  openingHours?: OpeningHours; closed?: string[];
};

export type Money = { rent: number; discount: number; deliveryFee: number; collectionFee: number; deposit: number; total: number; totalDue: number; currency: string };
export type BookingStatus = "HELD" | "CONFIRMED" | "READY" | "ACTIVE" | "INSPECTION" | "DISPUTED" | "SETTLING" | "COMPLETED" | "CANCELLED" | "EXPIRED";

export type PaymentMethod = "ONLINE" | "ON_PICKUP";
/** Pay on pickup: what is still to be paid in cash, or still to come back in cash. */
export type Cash = { dueAtPickup: number; depositToReturn: number } | null;

export type BookingView = {
  id: string; reference: string; status: BookingStatus; startAt: string; endAt: string; holdExpiresAt: string | null;
  outbound: "PICKUP" | "DELIVERY"; returnMethod: "SELF_RETURN" | "COLLECTION";
  outboundSlot: { startsAt: string; endsAt: string } | null; returnSlot: { startsAt: string; endsAt: string } | null;
  lines: { listingId: string; title: string; quantity: number; method: string; rent: number; deposit: number; slug: string; photo: { path: string; slug: string } | null }[];
  money: Money; policyVersion: string; confirmedAt: string | null; cancelledAt: string | null; cancelledByRole: "RENTER" | "OWNER" | null; cancelReason: string | null;
  supplier: { name: string; city: string; area: string; branchName?: string; addressLine?: string; latitude?: number; longitude?: number; phone?: string };
  deliveryAddress: { line: string; area: string; city: string; contactName: string; contactPhone: string; notes?: string } | null;
  timeline: { type: string; at: string }[];
  paymentMethod: PaymentMethod; cash: Cash; invoiceNumber: string | null;
  payments: { purpose: "RENTAL" | "DEPOSIT"; amount: number; status: "PENDING" | "SUCCEEDED" | "FAILED" | "VOIDED"; method: "CASH" | "ONLINE" }[];
  refunds: { id: string; purpose: "RENTAL" | "DEPOSIT"; amount: number; status: "PENDING" | "SUCCEEDED" | "FAILED"; reason: string; createdAt: string }[];
  custody: Custody;
};

export type Inspection = {
  id: string; unitId: string; stage: "PICKUP" | "RETURN"; condition: "OK" | "DAMAGED" | "MISSING"; accessoriesExpected: number; accessoriesCounted: number;
  meterReading: string | null; notes: string | null; renterNote: string | null; at: string; evidenceIds: string[];
};
export type Dispute = {
  id: string; status: "OPEN" | "RESOLVED"; reason: string; unitIds: string[]; requestedAmount: number; heldAmount: number; excessAmount: number;
  responseDeadline: string; awardedAmount: number | null; resolution: "AGREED" | "DECIDED" | null; decisionReason: string | null; resolvedAt: string | null;
  evidenceIds: string[]; responses: { role: string; message: string; accepts: boolean; at: string }[];
};
export type Custody = {
  handoverCode: string | null; handedOverAt: string | null; returnedAt: string | null; claimDeadline: string | null; outstanding: number;
  units: { unitId: string; assetTag: string; listingId: string; state: string; returnedAt: string | null; accessories: string[] }[];
  inspections: Inspection[]; disputes: Dispute[];
  extensions: { id: string; oldEnd: string; newEnd: string; amount: number; status: "HELD" | "PAID" | "EXPIRED" | "CANCELLED"; holdExpiresAt: string }[];
};

export type BookingRow = { id: string; reference: string; status: BookingStatus; startAt: string; endAt: string; totalDue: number; paymentMethod: PaymentMethod; holdExpiresAt: string | null; title: string; supplier: string; city: string; area: string; outbound: "PICKUP" | "DELIVERY"; returnMethod: "SELF_RETURN" | "COLLECTION"; photos: { path: string; slug: string }[] };

export type PaymentSession = { sessionId: string; checkoutUrl: string; amount: number; currency: string; holdExpiresAt: string };

/** POST with an Idempotency-Key, so a double tap or network retry never does the action twice. */
export const postIdem = <T,>(path: string, key: string, body: object = {}) =>
  api<T>(path, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(body) });

export const newKey = () => crypto.randomUUID();

/** Private evidence photo, served by the API only to the people on the booking. */
export const evidenceUrl = (id: string) => `${API_URL}/evidence/${id}`;

/** Uploads a photo as the raw body; returns the evidence id. */
export function uploadEvidence(path: string, file: File) {
  return send<{ id: string }>("POST", path, true, () => fetch(`${API_URL}${path}`, { method: "POST", credentials: "include", headers: { "content-type": file.type || "application/octet-stream" }, body: file }));
}

export const statusKey = (s: BookingStatus) => `bk.status.${s}` as MessageKey;

export const STATUS_TONE: Record<BookingStatus, string> = {
  HELD: "bg-pending-bg text-pending",
  CONFIRMED: "bg-success-bg text-success",
  READY: "bg-success-bg text-success",
  ACTIVE: "bg-info-bg text-info",
  INSPECTION: "bg-pending-bg text-pending",
  DISPUTED: "bg-danger-bg text-danger",
  SETTLING: "bg-pending-bg text-pending",
  COMPLETED: "bg-line/60 text-ink",
  CANCELLED: "bg-line/60 text-ink",
  EXPIRED: "bg-line/60 text-ink",
};

/** The PDF invoice, issued when the booking is confirmed. */
export const invoiceUrl = (id: string) => `${API_URL}/bookings/${id}/invoice`;

/** Minutes and seconds left until a time, never negative. */
export function countdown(until: string | null, now: number) {
  if (!until) return null;
  const ms = Math.max(0, new Date(until).getTime() - now);
  const m = Math.floor(ms / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return { ms, label: `${m}:${String(s).padStart(2, "0")}` };
}

export function checkoutHref(p: { listing?: string; pkg?: string; extras?: string[]; start?: Date; end?: Date }) {
  const q = new URLSearchParams();
  if (p.listing) q.set("listing", p.listing);
  if (p.pkg) q.set("package", p.pkg);
  if (p.extras?.length) q.set("extras", p.extras.join(","));
  if (p.start) q.set("start", p.start.toISOString());
  if (p.end) q.set("end", p.end.toISOString());
  return `/checkout?${q}`;
}
