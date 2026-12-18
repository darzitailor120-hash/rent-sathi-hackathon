import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { resolve } from "node:path";

export default function setup() {
  process.loadEnvFile?.(resolve(import.meta.dirname, "../../.env"));
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !/_test\b/.test(url)) throw new Error("Refusing to reset a database whose name does not end in _test");
  rmSync(resolve(import.meta.dirname, "../.data/test-mail"), { recursive: true, force: true });
  // Non-destructive: applies pending migrations only. Tests create uniquely named data,
  // so they don't depend on an empty database.
  execSync("npx prisma migrate deploy", {
    cwd: resolve(import.meta.dirname, ".."),
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
}
