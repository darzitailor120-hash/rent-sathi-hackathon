"use client";
// What an owner has to do next with each order. One place, so Today, Orders and the menu badge always agree.
import { useQuery } from "@tanstack/react-query";
import type { MessageKey } from "@/i18n/messages";
import { api } from "./api";
import type { Cash, PaymentMethod } from "./booking";
import { fmt, money } from "./owner";
import { addDays, pkToday } from "./ops";

export type Photo = { path: string; slug: string };
export type Order = {
  id: string; reference: string; status: string; startAt: string; endAt: string; total: number; deposit: number; paymentMethod: PaymentMethod;
  outbound: string; returnMethod: string; renter: string; branch: string; title: string; photos: Photo[]; cash: Cash;
};
export type Step = "WAIT_PAY" | "PREPARE" | "HANDOVER" | "TAKE_BACK" | "INSPECT" | "GIVE_DEPOSIT" | "DISPUTE" | "WAIT_REFUND";
export type Bucket = "now" | "upcoming" | "out" | "waiting" | "past";
type T = (k: MessageKey) => string;

const PK = 5 * 3_600_000;
export const pkDayOf = (iso: string) => new Date(Date.parse(iso) + PK).toISOString().slice(0, 10);

export function stepOf(o: Pick<Order, "status" | "cash">): Step | null {
  if (o.cash && o.cash.depositToReturn > 0) return "GIVE_DEPOSIT";
  switch (o.status) {
    case "HELD": return "WAIT_PAY";
    case "CONFIRMED": return "PREPARE";
    case "READY": return "HANDOVER";
    case "ACTIVE": return "TAKE_BACK";
    case "INSPECTION": return "INSPECT";
    case "DISPUTED": return "DISPUTE";
    case "SETTLING": return "WAIT_REFUND";
    default: return null;
  }
}

/** The moment that matters next: the handover before it goes out, the return after. */
export const dueOf = (o: Pick<Order, "status" | "startAt" | "endAt">) => (["HELD", "CONFIRMED", "READY"].includes(o.status) ? o.startAt : o.endAt);
export const isLate = (o: Order, now = Date.now()) => ["CONFIRMED", "READY", "ACTIVE"].includes(o.status) && Date.parse(dueOf(o)) < now;

export function bucketOf(o: Order): Bucket {
  const step = stepOf(o);
  if (!step) return "past";
  if (step === "GIVE_DEPOSIT" || step === "INSPECT") return "now";
  // A claim is decided by the renter's reply or by support, so the owner waits.
  if (step === "DISPUTE" || step === "WAIT_PAY" || step === "WAIT_REFUND") return "waiting";
  const day = pkDayOf(dueOf(o));
  const today = pkToday();
  // Packing starts the day before; handovers and returns on the day itself.
  if (day <= (step === "PREPARE" ? addDays(today, 1) : today)) return "now";
  return step === "TAKE_BACK" ? "out" : "upcoming";
}

/** Late first, then by time. */
export const byUrgency = (a: Order, b: Order) => Number(isLate(b)) - Number(isLate(a)) || Date.parse(dueOf(a)) - Date.parse(dueOf(b));

export function useOpenOrders(organizationId: string | undefined, branchId = "") {
  return useQuery({
    queryKey: ["orders", organizationId, "open", branchId],
    enabled: !!organizationId,
    refetchInterval: 30_000,
    queryFn: () => api<{ items: Order[] }>(`/owner/orders?${new URLSearchParams({ organizationId: organizationId!, view: "open", ...(branchId ? { branchId } : {}) })}`),
  });
}

export const pkClock = (iso: string) => new Intl.DateTimeFormat("en-PK", { timeZone: "Asia/Karachi", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/** "Today", "Tomorrow", "Yesterday" or "Fri 18 Dec". */
export function dayLabel(day: string, t: T) {
  const today = pkToday();
  if (day === today) return t("td.today");
  if (day === addDays(today, 1)) return t("td.tomorrow");
  if (day === addDays(today, -1)) return t("td.yesterday");
  return new Intl.DateTimeFormat("en-PK", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${day}T00:00:00Z`));
}
export const when = (iso: string, t: T) => `${dayLabel(pkDayOf(iso), t)}, ${pkClock(iso)}`;

/** "Tomorrow" reads as "tomorrow" in the middle of a sentence; weekday names keep their capital. */
const lower = (s: string) => s.replace(/^(Today|Tomorrow|Yesterday)/, (w) => w.toLowerCase());

/** The time inside a sentence: "tomorrow, 2:00 pm". */
export const whenIn = (iso: string, t: T) => lower(when(iso, t));

/** One plain sentence about what happens next. */
export function sentence(o: Order, t: T) {
  const step = stepOf(o);
  const vars = { name: o.renter, when: lower(when(dueOf(o), t)), amount: money(o.cash?.depositToReturn ?? 0) };
  if (!step) return fmt(t("td.s.DONE"), { ...vars, when: lower(when(o.endAt, t)) });
  if (step === "PREPARE" || step === "HANDOVER") return fmt(t(isLate(o) ? "td.s.LATE_OUT" : o.outbound === "DELIVERY" ? "td.s.DELIVER" : "td.s.COLLECT"), vars);
  if (step === "TAKE_BACK") return fmt(t(isLate(o) ? "td.s.LATE_BACK" : o.returnMethod === "COLLECTION" ? "td.s.FETCH" : "td.s.BACK"), vars);
  return fmt(t(`td.s.${step}`), vars);
}
