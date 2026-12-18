"use client";
import { useQuery } from "@tanstack/react-query";
import { api, API_URL, ApiRequestError } from "./api";

export type Branch = { id: string; name: string; city: string; area: string; addressLine: string; latitude: number; longitude: number; serviceRadiusM: number };
export type Org = {
  id: string; name: string; ownerType: "INDIVIDUAL" | "BUSINESS"; contactEmail: string; contactPhone: string;
  approvalStatus: "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED"; rejectionReason: string | null; suspendedAt: string | null; version: number;
  role: "OWNER" | "BRANCH_STAFF"; branchIds: string[]; branches: Branch[];
  verificationFiles: { id: string; kind: string; mimeType: string; sizeBytes: number; createdAt: string }[];
};

export function useOrgs() {
  return useQuery({ queryKey: ["orgs"], queryFn: () => api<{ items: Org[] }>("/owner/organizations") });
}

/** First organization the user belongs to (one per owner in the first release). */
export function useOrg() {
  const q = useOrgs();
  return { ...q, org: q.data?.items[0] ?? null };
}

export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: () => api<{ items: { id: string; slug: string; nameEn: string; nameUr: string }[] }>("/categories"),
    staleTime: 3600_000,
  });
}

/** Sends a file as the raw request body (the API checks the real bytes, not the name or type). */
export async function uploadFile<T>(path: string, file: File): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body);
  return body as T;
}

export const mediaUrl = (p: string) => `${API_URL}${p}`;
export const rupees = (paisa: number | null | undefined) => (paisa == null ? "" : String(paisa / 100));
export const paisa = (r: string) => (r.trim() === "" ? null : Math.round(Number(r) * 100));
export const money = (p: number | null) => (p == null ? "—" : `Rs ${new Intl.NumberFormat("en-PK").format(p / 100)}`);

export const STATUS_STYLE: Record<string, string> = {
  DRAFT: "bg-line/60 text-ink",
  IN_REVIEW: "bg-pending-bg text-pending",
  PUBLISHED: "bg-success-bg text-success",
  REJECTED: "bg-danger-bg text-danger",
  PAUSED: "bg-line/60 text-ink",
  ARCHIVED: "bg-line/60 text-ink",
  SUBMITTED: "bg-pending-bg text-pending",
  APPROVED: "bg-success-bg text-success",
};

/** Fills "{name}" placeholders in a translated string. */
export const fmt = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));

/** Owner-facing listing row (subset used by packages and the calendar). */
export type ListingRow = {
  id: string; titleEn: string; titleUr: string | null; status: string; branchId: string;
  hourlyRate: number | null; dailyRate: number | null; deposit: number; minDurationMinutes: number;
};

/** POST with an Idempotency-Key so a double click never repeats the action. */
export const postIdem = <T,>(path: string, key: string, body: object = {}) =>
  api<T>(path, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(body) });

/** The PDF invoice for an order, issued when the booking is confirmed. */
export const orderInvoiceUrl = (id: string) => `${API_URL}/owner/orders/${id}/invoice`;

export const pkTime = (iso: string) =>
  new Intl.DateTimeFormat("en-PK", { timeZone: "Asia/Karachi", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export const BOOKING_STYLE: Record<string, string> = {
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
