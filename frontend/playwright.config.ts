import { defineConfig, devices } from "@playwright/test";

import { E2E_API_PORT, E2E_WEB_PORT } from "./e2e/ports";

/**
 * E2E flows against the fixture backend (spec: Testing Decisions). `webServer` starts
 * backend/e2e/serve.py (fixture providers, clock at the recorded time) and the Vite dev
 * server proxying /api to it. Tests pin the browser clock to match (e2e/support/trip.ts).
 */

/**
 * Headless Chromium draws WebGL on the CPU (SwiftShader) unless told to use the GPU, and
 * every test here renders MapLibre. On an M4 the switch to Metal took the suite from
 * 153 s to 16 s and the summed test time from 692 s to 66 s. Linux runners have no GPU,
 * so they keep SwiftShader. e2e/gpu.spec.ts fails if Metal is lost. E2E_GPU=0 opts out.
 */
const GPU_ARGS =
  process.platform === "darwin" && process.env.E2E_GPU !== "0"
    ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"]
    : ["--enable-unsafe-swiftshader"];

export default defineConfig({
  testDir: "./e2e",
  // Measured on the full chromium suite (125 tests, GPU, load ~11), wall / CPU:
  // 4 workers 80 s / 391 s, 3 workers 87 s / 329 s, 2 workers 109 s / 288 s.
  // 3 costs 9% more wall time for 16% less CPU; 2 is too slow. More than 4 only
  // fights over the GPU and the cores.
  workers: process.env.CI ? 2 : 3,
  // The slowest test takes ~7 s on the GPU. Software WebGL on CI needs far more.
  timeout: process.env.CI ? 90_000 : 30_000,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${E2E_WEB_PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Every project runs with reduced motion (spec: Testing motion). Specs that assert motion
    // opt out with test.use({ reducedMotion: "no-preference" }).
    reducedMotion: "reduce",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        launchOptions: { args: GPU_ARGS },
      },
    },
    // Firefox and WebKit only prove the app opens there: they run the @cross-browser tests.
    {
      name: "firefox",
      grep: /@cross-browser/,
      use: { ...devices["Desktop Firefox"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "webkit",
      grep: /@cross-browser/,
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } },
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
