import { defineConfig } from "vitest/config";

// Integration tests run against an isolated database (TEST_DATABASE_URL), reset by global setup.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    setupFiles: ["test/env.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
