// Background worker: hold expiry, custody deadlines, refund retries, reconciliation, ops alerts and outbox delivery.
// Records a heartbeat every tick so monitors can tell a dead or failing worker (GET /health/ops).
import { prisma } from "./lib/db";
import { env } from "./lib/env";
import { logger } from "./lib/logger";
import { heartbeat, reportError } from "./lib/monitoring";
import { tick } from "./jobs";

const POLL_MS = 5000;
const startedAt = new Date();
let running: Promise<void> | null = null;
let stopping = false;

logger.info({ release: env.RELEASE }, "worker started");

const timer = setInterval(() => {
  if (running || stopping) return;
  running = tick()
    .then(() => heartbeat("worker", startedAt, true))
    .catch(async (err) => {
      reportError(err, { where: "worker" });
      await heartbeat("worker", startedAt, false, err).catch((e) => logger.error({ err: e }, "heartbeat failed"));
    })
    .finally(() => { running = null; });
}, POLL_MS);

/** Deploys send SIGTERM: finish the current tick (every job is idempotent anyway), then exit. */
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  logger.info({ signal }, "worker stopping");
  await running;
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (err) => reportError(err, { where: "worker.unhandledRejection" }));
