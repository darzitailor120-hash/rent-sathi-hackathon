// End-to-end journeys (renter, owner, finance/admin) against a separate stack:
// its own database (rentsathi_e2e, recreated and seeded each run), API on 4100, web app on 3100,
// and Next builds in .next-e2e. A running `pnpm dev` is never touched.
import { defineConfig, devices } from "@playwright/test";
import { resolve } from "node:path";

process.loadEnvFile?.(resolve(__dirname, ".env"));
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL missing: copy .env.example to .env");

// E2E_SLOT=1..9 gives a run its own ports, database and folders, so parts of the suite can run side by side:
// `E2E_SLOT=1 pnpm test:e2e e2e/renter.spec.ts` next to `E2E_SLOT=2 pnpm test:e2e e2e/owner.spec.ts`.
const slot = Number(process.env.E2E_SLOT ?? 0);
if (!Number.isInteger(slot) || slot < 0 || slot > 9) throw new Error("E2E_SLOT must be 0 to 9");
const suffix = slot ? `-${slot}` : "";
const [webPort, apiPort] = [3100 + slot, 4100 + slot];

const dbUrl = new URL(process.env.DATABASE_URL);
dbUrl.pathname = slot ? `/rentsathi_${slot}_e2e` : "/rentsathi_e2e";
export const E2E = {
  db: dbUrl.toString(),
  api: `http://localhost:${apiPort}/api/v1`,
  userapp: `http://localhost:${webPort}`,
};
process.env.E2E_DATABASE_URL = E2E.db;

const serverEnv = {
  DATABASE_URL: E2E.db,
  API_PORT: String(apiPort),
  USERAPP_ORIGIN: E2E.userapp,
  UPLOAD_DIR: `./backend/.data/e2e-uploads${suffix}`,
  MAIL_DIR: `./backend/.data/e2e-mail${suffix}`,
  NODE_ENV: "development",
  E2E_DATABASE_URL: E2E.db,
};
const nextEnv = { NEXT_DIST_DIR: `.next-e2e${suffix}`, NEXT_PUBLIC_API_URL: E2E.api, NEXT_TELEMETRY_DISABLED: "1" };

export default defineConfig({
  testDir: "./e2e",
  outputDir: `test-results/e2e${suffix}`,
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: `playwright-report${suffix}` }]],
  use: { trace: "retain-on-failure", screenshot: "only-on-failure", navigationTimeout: 60_000 },
  projects: [
    { name: "phone", testMatch: /renter\.spec\.ts/, use: { ...devices["Pixel 7"], viewport: { width: 360, height: 780 }, browserName: "chromium" } },
    { name: "desktop", testMatch: /(owner|admin|workspace)\.spec\.ts/, use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    // Fresh database every run: recreate, migrate, seed, then serve.
    {
      command: "pnpm --filter @rentsathi/backend exec sh -c 'tsx scripts/e2e-db.ts && tsx --env-file=../.env prisma/seed.ts && tsx --env-file=../.env src/server.ts'", url: `${E2E.api}/health`, env: serverEnv, reuseExistingServer: false, timeout: 180_000,
    },
    { command: `pnpm --filter @rentsathi/userapp exec next dev -p ${webPort}`, url: E2E.userapp, env: nextEnv, reuseExistingServer: false, timeout: 180_000 },
  ],
});
