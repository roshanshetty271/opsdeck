import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// A throwaway server on spare ports with its own database, in mock mode: no key, no cost, and
// nothing touches a developer's running app or data.
const port = Number(process.env.E2E_PORT ?? 3900);
const dataDir = mkdtempSync(join(tmpdir(), "opsdeck-e2e-"));

export default defineConfig({
  testDir: "tests",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "bun ../api/src/index.ts",
    url: `http://localhost:${port}/health`,
    timeout: 90_000,
    reuseExistingServer: false,
    stdout: "pipe",
    env: {
      PORT: String(port),
      PORTAL_PORT: String(port + 1000),
      OPSDECK_DATA_DIR: dataDir,
      OPSDECK_LLM_API_KEY: "",
      DATABASE_URL: "",
      SMTP_HOST: "",
    },
  },
});
