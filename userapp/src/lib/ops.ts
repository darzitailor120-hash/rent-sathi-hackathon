"use client";
// Helpers for the phase 4b screens: periods in Pakistan time, statements, settings and van tasks.
import { api, API_URL, ApiRequestError } from "./api";
import { notifyError } from "./api-toast";
import { toast } from "sonner";

const PK = 5 * 3_600_000;
const DAY = 86_400_000;

/** Today's date in Pakistan, as YYYY-MM-DD. */
export const pkToday = () => new Date(Date.now() + PK).toISOString().slice(0, 10);
/** Midnight in Pakistan at the start of a YYYY-MM-DD day, as an ISO instant. */
export const pkStart = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - PK).toISOString();
/** The instant just after an inclusive end day. */
export const pkEndExclusive = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - PK + DAY).toISOString();
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export type Period = "p7" | "p30" | "pMonth";
export function periodRange(p: Period) {
  const today = pkToday();
  const from = p === "p7" ? addDays(today, -6) : p === "p30" ? addDays(today, -29) : `${today.slice(0, 8)}01`;
  return { from: pkStart(from), to: pkEndExclusive(today) };
}

export const scopeQuery = (organizationId: string, from: string, to: string, branchId?: string) =>
  new URLSearchParams({ organizationId, from, to, ...(branchId ? { branchId } : {}) }).toString();

export type Metrics = {
  today: { pickups: number; returns: number };
  overdue: number;
  units: { total: number; availableNow: number; inRepair: number };
  utilization: number | null;
  netEarnings: number;
  pendingPayouts: number | null;
};

export type StatementLine = { at: string; reference: string | null; bookingId: string | null; type: string; description: string; amount: number };
export type Statement = {
  lines: StatementLine[];
  deposits: { at: string; reference: string; type: string; amount: number }[];
  totals: Record<"rental" | "fees" | "extensions" | "damageAwards" | "refunds" | "adjustments" | "cash" | "commission" | "commissionPaid" | "payouts" | "earnings" | "depositsReceived" | "depositsReturned", number>;
};

export type Commission = { owed: number; tiers: { minRate: number; percentBps: number }[]; dueLimit: number; suspendedForDues: boolean };

export type Payouts = { pending: number; items: { id: string; amount: number; status: string; accountLast4: string; bookings: number; createdAt: string }[] };

export type Hours = Partial<Record<Weekday, { open: string; close: string } | null>>;
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export type BranchSettings = { id: string; name: string; openingHours: Hours; serviceRadiusKm: number; version: number; closures: { id: string; date: string; reason: string | null }[] };
export type StaffRow = { id: string; userId: string; name: string; email: string; role: "OWNER" | "BRANCH_STAFF"; branchIds: string[] };

export type Task = {
  id: string; direction: "OUTBOUND" | "RETURN"; status: string; assigneeId: string | null; failureReason: string | null; recipientName: string | null;
  window: { startsAt: string; endsAt: string } | null; booking?: { id: string; reference: string };
};

/** Half-hour times for the hours pickers. */
export const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

export const send = <T,>(path: string, method: "PUT" | "PATCH" | "DELETE" | "POST", body?: object) =>
  api<T>(path, { method, body: body ? JSON.stringify(body) : undefined });

/** Downloads the statement CSV with the session cookie and saves it under the server's file name. */
export async function downloadCsv(query: string) {
  const path = "/owner/statements.csv";
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}?${query}`, { credentials: "include", cache: "no-store" });
    if (!res.ok) throw new ApiRequestError(res.status, await res.json().catch(() => null));
  } catch (error) {
    notifyError("GET", path, error);
    throw error;
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "rentsathi-statement.csv";
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  toast.success("Statement downloaded", { id: "api:statement" });
  URL.revokeObjectURL(url);
}
