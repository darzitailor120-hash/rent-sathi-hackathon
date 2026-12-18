// Error reporting, the operational status that monitors watch, and the hourly alert checks (phase 5).
import { prisma } from "./db";
import { env } from "./env";
import { logger } from "./logger";
import { CASH } from "./payments";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** A worker that hasn't ticked for this long is treated as down (it ticks every 5 s). */
export const WORKER_STALE_MS = 2 * MIN;

/**
 * Logs an unexpected error and, when ERROR_WEBHOOK_URL is set, forwards a small JSON report to it.
 * Never includes request bodies, cookies or personal data; never throws.
 */
export function reportError(err: unknown, context: { where: string; requestId?: string; route?: string }) {
  const e = err instanceof Error ? err : new Error(String(err));
  logger.error({ err: e, ...context, release: env.RELEASE }, `error in ${context.where}`);
  if (!env.ERROR_WEBHOOK_URL) return;
  const body = JSON.stringify({ app: "rentsathi-api", release: env.RELEASE, at: new Date().toISOString(), ...context, name: e.name, message: e.message.slice(0, 500), stack: e.stack?.split("\n").slice(0, 12).join("\n") });
  fetch(env.ERROR_WEBHOOK_URL, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(3000) })
    .catch((x) => logger.warn({ err: x }, "error webhook unreachable"));
}

/** Called by the worker after every tick. */
export async function heartbeat(name: string, startedAt: Date, ok: boolean, error?: unknown, now = new Date()) {
  const lastError = ok ? undefined : (error instanceof Error ? error.message : String(error)).slice(0, 500);
  await prisma.workerHeartbeat.upsert({
    where: { name },
    create: { name, startedAt, lastTickAt: now, lastOkAt: ok ? now : null, consecutiveFailures: ok ? 0 : 1, lastError: lastError ?? null, version: env.RELEASE },
    update: { startedAt, lastTickAt: now, version: env.RELEASE, ...(ok ? { lastOkAt: now, consecutiveFailures: 0 } : { consecutiveFailures: { increment: 1 }, lastError }) },
  });
}

export type Alert = { kind: string; severity: "warning" | "critical"; message: string };

/**
 * Everything an operator needs at a glance. `alerts` is empty when all is well; /health/ops answers 503 otherwise.
 */
export async function opsStatus(now = new Date()) {
  const [beat, stuckHolds, delayedRefunds, failedRefunds, failedJobs, pendingJobs, stuckPayouts, recon, overdue] = await Promise.all([
    prisma.workerHeartbeat.findUnique({ where: { name: "worker" } }),
    prisma.booking.count({ where: { status: "HELD", holdExpiresAt: { lt: new Date(now.getTime() - 5 * MIN) } } }),
    prisma.refund.count({ where: { status: "PENDING", createdAt: { lt: new Date(now.getTime() - HOUR) }, payment: { provider: { not: CASH } } } }),
    prisma.refund.count({ where: { status: "FAILED" } }),
    prisma.outbox.count({ where: { state: "FAILED" } }),
    prisma.outbox.count({ where: { state: "PENDING", nextAttemptAt: { lt: new Date(now.getTime() - 10 * MIN) } } }),
    prisma.payout.count({ where: { status: "PENDING", createdAt: { lt: new Date(now.getTime() - 15 * MIN) } } }),
    prisma.reconciliationRun.findFirst({ orderBy: { day: "desc" } }),
    prisma.booking.count({ where: { status: "ACTIVE", endAt: { lt: new Date(now.getTime() - HOUR) } } }),
  ]);
  const ageMs = beat ? now.getTime() - beat.lastTickAt.getTime() : null;
  const worker = !beat ? "never_seen" : ageMs! > WORKER_STALE_MS ? "stale" : beat.consecutiveFailures >= 3 ? "failing" : "ok";
  const reconAgeH = recon ? (now.getTime() - recon.createdAt.getTime()) / HOUR : null;

  const alerts: Alert[] = [];
  const add = (cond: unknown, kind: string, severity: Alert["severity"], message: string) => { if (cond) alerts.push({ kind, severity, message }); };
  add(worker !== "ok", "worker", "critical", worker === "never_seen" ? "The background worker has never run" : worker === "stale" ? `The worker last ran ${Math.round(ageMs! / 1000)} s ago` : `The last ${beat!.consecutiveFailures} worker runs failed: ${beat!.lastError ?? ""}`);
  add(stuckHolds, "stuck_holds", "critical", `${stuckHolds} expired hold(s) still block stock`);
  add(delayedRefunds, "delayed_refunds", "warning", `${delayedRefunds} refund(s) pending for over an hour`);
  add(failedRefunds, "failed_refunds", "critical", `${failedRefunds} refund(s) failed and need finance`);
  add(stuckPayouts, "stuck_payouts", "critical", `${stuckPayouts} payout(s) not sent`);
  add(failedJobs, "failed_jobs", "warning", `${failedJobs} background job(s) failed`);
  add(pendingJobs, "job_backlog", "warning", `${pendingJobs} job(s) waiting over 10 minutes`);
  add(recon && !recon.ok, "reconciliation", "critical", `Reconciliation for ${recon?.day} found ${(recon?.issues as unknown[] | undefined)?.length ?? 0} issue(s)`);
  add(reconAgeH === null || reconAgeH > 26, "reconciliation_missing", "warning", "No reconciliation has run in the last day");

  return {
    status: alerts.some((a) => a.severity === "critical") ? "critical" : alerts.length ? "warning" : "ok",
    release: env.RELEASE,
    paymentProvider: env.PAYMENT_PROVIDER,
    worker: { status: worker, lastTickAt: beat?.lastTickAt ?? null, lastOkAt: beat?.lastOkAt ?? null, consecutiveFailures: beat?.consecutiveFailures ?? 0, version: beat?.version ?? null },
    counts: { stuckHolds, delayedRefunds, failedRefunds, failedJobs, pendingJobs, stuckPayouts, overdueRentals: overdue },
    reconciliation: recon ? { day: recon.day, ok: recon.ok, issues: (recon.issues as unknown[]).length } : null,
    alerts,
  };
}

/** Hourly from the worker: raises one ops alert per kind per hour while a problem lasts. */
export async function opsAlerts(now = new Date()) {
  const s = await opsStatus(now);
  const hour = now.toISOString().slice(0, 13);
  const raised = s.alerts.filter((a) => a.kind !== "worker"); // the worker can't report its own death; external monitors do
  for (const a of raised) {
    await prisma.outbox.upsert({ where: { dedupeKey: `ops-alert:${a.kind}:${hour}` }, update: {}, create: { topic: "ops.alert", dedupeKey: `ops-alert:${a.kind}:${hour}`, payload: a } });
  }
  return raised.length;
}
