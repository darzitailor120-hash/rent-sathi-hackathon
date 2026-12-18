import { createApp } from "./app";
import { prisma } from "./lib/db";
import { env } from "./lib/env";
import { logger } from "./lib/logger";
import { reportError } from "./lib/monitoring";

const server = createApp().listen(env.API_PORT, () => logger.info({ release: env.RELEASE }, `API listening on http://localhost:${env.API_PORT}/api/v1`));

/** Deploys send SIGTERM: stop taking connections, let in-flight requests finish (max 20 s), then exit. */
let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "API stopping");
  const force = setTimeout(() => process.exit(1), 20_000);
  force.unref();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  server.closeIdleConnections();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (err) => reportError(err, { where: "api.unhandledRejection" }));
