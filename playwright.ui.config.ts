import { defineConfig } from "@playwright/test";

const origin = "http://localhost:3190";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "ui-foundation.spec.ts",
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  outputDir: "test-results/ui-foundation",
  use: { baseURL: origin, browserName: "chromium", trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: {
    command: "pnpm --filter @rentsathi/userapp exec next dev -p 3190",
    url: `${origin}/ui-preview`,
    env: { NEXT_DIST_DIR: ".next/ui-verification", NEXT_TELEMETRY_DISABLED: "1" },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
