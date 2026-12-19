"use client";

import { toast } from "sonner";
import { ApiRequestError } from "./api-error";

/**
 * One place that decides what every API call says on screen.
 * Writes (POST/PUT/PATCH/DELETE) toast on success and failure; reads (GET) only toast real failures.
 * A rule's message of `null` keeps that call quiet on success, for flows that show their own result.
 */
type Rule = [method: string, path: RegExp, message: string | null];

const rules: Rule[] = [
  // Auth pages run their own loading → result toast.
  ["POST", /^\/auth\/(login|register|recover|reset)$/, null],
  ["POST", /^\/auth\/logout$/, "You're signed out."],

  // Renter
  ["PUT", /^\/me\/favorites\/[^/]+$/, "Saved to your list"],
  ["DELETE", /^\/me\/favorites\/[^/]+$/, "Removed from your saved list"],
  ["DELETE", /^\/me\/sessions\/[^/]+$/, "That device was signed out"],
  ["DELETE", /^\/me\/sessions$/, "Signed out of all other devices"],
  ["POST", /^\/admin\/suppliers\/[^/]+\/suspend$/, "Supplier suspended. Their listings are hidden."],
  ["POST", /^\/admin\/suppliers\/[^/]+\/reactivate$/, "Supplier reactivated."],
  ["POST", /^\/admin\/users\/[^/]+\/block$/, "Account blocked and signed out everywhere."],
  ["POST", /^\/admin\/users\/[^/]+\/unblock$/, "Account unblocked."],
  ["POST", /^\/me\/password$/, "Password updated. Other devices were signed out."],
  ["POST", /^\/quotes$/, null],
  ["POST", /^\/transcribe$/, null],
  ["POST", /^\/recommendations$/, null],
  ["POST", /^\/recommendations\/[^/]+\/feedback$/, "Thanks for your feedback"],
  ["POST", /^\/bookings$/, null],
  ["POST", /^\/bookings\/[^/]+\/pay-on-pickup$/, "Booking confirmed. You'll pay at pickup."],
  ["POST", /^\/bookings\/[^/]+\/reschedule$/, "New time requested"],
  ["POST", /^\/bookings\/[^/]+\/inspections\/.+\/note$/, "Note saved"],
  ["POST", /^\/bookings\/[^/]+\/evidence$/, "Photo uploaded"],
  ["POST", /^\/dev\/payments\//, null],

  // Owner: business and listings
  ["POST", /^\/owner\/organizations$/, "Business details saved"],
  ["POST", /^\/owner\/organizations\/[^/]+\/submit$/, "Sent for review"],
  ["POST", /^\/owner\/organizations\/[^/]+\/files$/, "Document uploaded"],
  ["POST", /^\/owner\/organizations\/[^/]+\/staff$/, "Team member added"],
  ["PATCH", /^\/owner\/organizations\/[^/]+\/staff\/[^/]+$/, "Team member updated"],
  ["DELETE", /^\/owner\/organizations\/[^/]+\/staff\/[^/]+$/, "Team member removed"],
  ["PUT", /^\/owner\/organizations\/[^/]+\/payout-account$/, "Payout account saved"],
  ["POST", /^\/owner\/organizations\/[^/]+\/payout-account$/, "Payout account saved"],
  ["POST", /^\/owner\/listings$/, "Listing created"],
  ["PATCH", /^\/owner\/listings\/[^/]+$/, "Listing saved"],
  ["POST", /^\/owner\/listings\/[^/]+\/submit$/, "Listing sent for review"],
  ["POST", /^\/owner\/listings\/[^/]+\/pause$/, "Listing paused"],
  ["POST", /^\/owner\/listings\/[^/]+\/resume$/, "Listing is live again"],
  ["POST", /^\/owner\/listings\/[^/]+\/archive$/, "Listing archived"],
  ["POST", /^\/owner\/listings\/[^/]+\/duplicate$/, "Listing duplicated"],
  ["POST", /^\/owner\/listings\/[^/]+\/media$/, "Photo uploaded"],
  ["POST", /^\/owner\/listings\/[^/]+\/media\/[^/]+\/cover$/, "Cover photo updated"],
  ["DELETE", /^\/owner\/listings\/[^/]+\/media\/[^/]+$/, "Photo removed"],
  ["POST", /^\/owner\/listings\/[^/]+\/units$/, "Unit added"],
  ["PATCH", /^\/owner\/units\/[^/]+$/, "Unit updated"],
  ["POST", /^\/owner\/packages$/, "Kit created"],
  ["PATCH", /^\/owner\/packages\/[^/]+$/, "Kit saved"],
  ["POST", /^\/owner\/packages\/[^/]+\/publish$/, "Kit published"],
  ["POST", /^\/owner\/packages\/[^/]+\/pause$/, "Kit paused"],
  ["POST", /^\/owner\/packages\/[^/]+\/archive$/, "Kit archived"],

  // Owner: calendar, branches and orders
  ["POST", /^\/owner\/blocks$/, "Dates blocked"],
  ["DELETE", /^\/owner\/blocks\/[^/]+$/, "Block removed"],
  ["PUT", /^\/owner\/branches\/[^/]+\/settings$/, "Branch settings saved"],
  ["PATCH", /^\/owner\/branches\/[^/]+\/settings$/, "Branch settings saved"],
  ["DELETE", /^\/owner\/branches\/[^/]+\/closures\/[^/]+$/, "Closure removed"],
  ["POST", /^\/owner\/orders\/[^/]+\/ready$/, "Order marked ready"],
  ["POST", /^\/owner\/orders\/[^/]+\/reschedule$/, "Order rescheduled"],
  ["POST", /^\/owner\/orders\/[^/]+\/no-show$/, "Marked as no-show"],
  ["POST", /^\/owner\/orders\/[^/]+\/[a-z-]+$/, "Order updated"],
  ["PATCH", /^\/owner\/tasks\/[^/]+$/, "Task updated"],
  ["POST", /^\/owner\/disputes\/[^/]+\/responses$/, "Response sent"],

  // Admin and finance
  ["POST", /^\/admin\/(verifications|listings)\/.+/, "Decision saved"],
  ["POST", /^\/admin\/disputes\/[^/]+\/resolve$/, "Dispute resolved"],
  ["POST", /^\/admin\/jobs\/[^/]+\/replay$/, "Job queued again"],
  ["POST", /^\/finance\/refunds\/[^/]+\/retry$/, "Refund retry started"],
  ["POST", /^\/finance\/payouts$/, "Payout created"],
  ["POST", /^\/finance\/payouts\/[^/]+\/retry$/, "Payout retry started"],
  ["POST", /^\/finance\/reconciliation\/run$/, "Reconciliation started"],
];

/** Fired when the API says the session is gone; see components/session-watcher.tsx. */
export const SESSION_ENDED = "rentsathi:session-ended";

const fallback: Record<string, string> = { POST: "Done", PUT: "Changes saved", PATCH: "Changes saved", DELETE: "Removed" };

const clean = (path: string) => path.split("?")[0].replace(/\/+$/, "") || "/";
const rule = (method: string, path: string) => rules.find(([m, re]) => m === method && re.test(path));
let counter = 0;
let unloading = false;
if (typeof window !== "undefined") window.addEventListener("pagehide", () => { unloading = true; });

/**
 * Gives a write an id, so its success or error toast replaces rather than stacks.
 * Reads and calls whose rule is quiet (`null`) get none.
 */
export function notifyStart(method: string, rawPath: string): string | undefined {
  if (method === "GET") return undefined;
  const path = clean(rawPath);
  const match = rule(method, path);
  if (match && match[2] === null) return undefined;
  // No loading toast: the button that started the call shows the spinner. The id still ties success and error together.
  return `api:${++counter}`;
}

export function notifySuccess(method: string, rawPath: string, id?: string) {
  if (method === "GET") return;
  const path = clean(rawPath);
  const match = rule(method, path);
  const message = match ? match[2] : fallback[method];
  if (message) toast.success(message, { id: id ?? `api:${method}:${path}` });
  else if (id) toast.dismiss(id);
}

export function notifyError(method: string, rawPath: string, error: unknown, id?: string) {
  const path = clean(rawPath);
  const quiet = () => { if (id) toast.dismiss(id); };
  // Cancelled requests (leaving a page, a newer search) are not failures.
  if (error instanceof DOMException && error.name === "AbortError") return quiet();
  const match = rule(method, path);
  if (match && match[2] === null && /^\/auth\//.test(path)) return quiet(); // auth pages show their own errors
  // Signed out on the server (expired, revoked elsewhere, password reset) while the page still thinks
  // otherwise: the session watcher signs the page out and sends them to sign in, with its own message.
  if (error instanceof ApiRequestError && error.status === 401 && path !== "/me" && !/^\/auth\//.test(path)) {
    quiet();
    window.dispatchEvent(new CustomEvent(SESSION_ENDED, { detail: { write: method !== "GET" } }));
    return;
  }
  if (error instanceof ApiRequestError) {
    // Reads that fail because you are signed out or the thing is gone are handled by the page itself.
    if (method === "GET" && (error.status === 401 || error.status === 404)) return quiet();
    if (method === "POST" && path === "/quotes") return quiet(); // checkout shows quote problems beside the form
  }
  // Reads that never reached the server (a dropped connection, a dev server restarting, a slow reply)
  // are retried by the data layer and the page shows its own retry message, so they stay quiet.
  // Actions (saves, deletes, uploads) still report them, because those are not retried.
  if (!(error instanceof ApiRequestError) && method === "GET") return quiet();
  // Requests cut off because the page is closing or reloading are not failures either.
  if (unloading) return quiet();
  // Always the original text: the server's message, or the browser's own error when no reply came.
  const message = error instanceof Error && error.message ? error.message : String(error);
  // A write's loader turns into its error; the same read error from several requests shows once.
  toast.error(message, { id: id ?? `api-error:${message}` });
}
