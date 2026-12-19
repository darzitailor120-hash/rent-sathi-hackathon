// Runs a local PostgreSQL 17 from node_modules — no Docker, no sudo.
// Data lives in backend/.data/postgres and survives restarts.
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { resolve } from "node:path";

const dataDir = resolve(import.meta.dirname, "../.data/postgres");
const port = Number(process.env.PG_PORT ?? 5440);
const fresh = !existsSync(resolve(dataDir, "PG_VERSION"));

// Already up (another terminal, or `pnpm dev` run twice): leave it alone instead of failing on a busy port.
const running = await new Promise<boolean>((done) => {
  const socket = connect({ host: "127.0.0.1", port }, () => { socket.end(); done(true); });
  socket.on("error", () => done(false));
});
if (running) {
  console.log(`PostgreSQL is already running on localhost:${port}.`);
  process.exit(0);
}
// Loaded only now: importing it registers exit hooks that complain about the early exit above.
const { default: EmbeddedPostgres } = await import("embedded-postgres");

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: "rentsathi",
  password: "rentsathi",
  port,
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C.UTF-8"],
  postgresFlags: ["-c", "timezone=UTC"],
  onLog: () => {},
});

if (fresh) await pg.initialise();
await pg.start();
for (const db of ["rentsathi", "rentsathi_test"]) {
  try {
    await pg.createDatabase(db);
    console.log(`created database ${db}`);
  } catch {
    /* already exists */
  }
}
console.log(`PostgreSQL running on localhost:${port} (data: ${dataDir}). Ctrl+C to stop.`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
