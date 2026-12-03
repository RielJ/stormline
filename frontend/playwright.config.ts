import { defineConfig, devices } from "@playwright/test";

import { E2E_API_PORT, E2E_WEB_PORT } from "./e2e/ports";

/**
 * E2E flows against the fixture backend (spec: Testing Decisions). `webServer` starts
 * backend/e2e/serve.py (fixture providers, clock at the recorded time) and the Vite dev
 * server proxying /api to it. Tests pin the browser clock to match (e2e/support/trip.ts).
 */
export default defineConfig({
  testDir: "./e2e",
  // The map flows draw with software WebGL: they take 20–30 s even on a quiet machine.
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${E2E_WEB_PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: [
    {
      // Never reuse a server: the backend must be the frozen-clock fixture one. The ports
      // are free ones picked per run (e2e/ports.ts), so parallel runs never collide.
      command: `uv run --directory ../backend python -m e2e.serve ${E2E_API_PORT}`,
      port: E2E_API_PORT,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command:
        "pnpm exec vite build --config e2e/vite.config.ts --logLevel warn && pnpm exec vite preview --config e2e/vite.config.ts",
      url: `http://127.0.0.1:${E2E_WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
