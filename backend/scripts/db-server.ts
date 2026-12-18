// Runs a local PostgreSQL 17 from node_modules — no Docker, no sudo.
// Data lives in backend/.data/postgres and survives restarts.
import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const dataDir = resolve(import.meta.dirname, "../.data/postgres");
const port = Number(process.env.PG_PORT ?? 5440);
const fresh = !existsSync(resolve(dataDir, "PG_VERSION"));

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
